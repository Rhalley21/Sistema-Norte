/* ============================================================
   v0.144.5 — O RH lança a batida de quem não conseguiu bater
   (ex.: o tablet não leu o rosto e a pessoa chegou às 8h).
   Fica na Conferência de Ponto. Dá para marcar várias pessoas
   de uma vez com o mesmo horário. A batida entra como
   "Lançada pelo RH", com quem lançou; nenhuma batida que já
   existe é mudada ou apagada.
   ============================================================ */

const MARCACOES_LANCAR = [
  { id: 'entrada', rotulo: 'Entrada' },
  { id: 'saida_almoco', rotulo: 'Saída para o almoço' },
  { id: 'volta_almoco', rotulo: 'Volta do almoço' },
  { id: 'saida', rotulo: 'Saída' },
];

let _lancar = novoLancamentoRh();

function novoLancamentoRh() {
  return {
    aberto: false,
    busca: '',
    ids: [],
    dataRef: '',
    hora: '',
    marcacao: 'entrada',
    motivo: '',
    salvando: false,
    resultado: [],
  };
}

function abrirLancarBatidaRh() {
  _lancar = { ...novoLancamentoRh(), aberto: true, dataRef: hojeLocalISO(), motivo: 'O tablet não registrou a batida' };
  render();
}

function fecharLancarBatidaRh() {
  _lancar = novoLancamentoRh();
  render();
}

function pessoasParaLancar() {
  const b = String(_lancar.busca || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
  return (state.colaboradores || [])
    .filter((c) => !c.inativo && !c.anonimizado && c.perfilId)
    .filter((c) => typeof noMeuEscopoDoPonto !== 'function' || noMeuEscopoDoPonto(c))
    .filter(
      (c) =>
        !b ||
        String(c.nome || '')
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .includes(b)
    )
    .sort((a, z) => String(a.nome || '').localeCompare(String(z.nome || '')));
}

// Filtra a lista a cada letra e devolve o cursor para o fim da busca (a tela é redesenhada).
function buscarPessoaLancar(texto) {
  _lancar.busca = texto;
  render();
  const campo = typeof document !== 'undefined' ? document.getElementById('lancar-busca') : null;
  if (campo) {
    campo.focus();
    const fim = campo.value.length;
    try {
      campo.setSelectionRange(fim, fim);
    } catch (e) {
      /* tipo de campo sem cursor */
    }
  }
}

function marcarPessoaLancar(perfilId, marcado) {
  const set = new Set(_lancar.ids);
  if (marcado) set.add(perfilId);
  else set.delete(perfilId);
  _lancar.ids = [...set];
  const n = document.getElementById('lancar-qtd');
  if (n) n.textContent = textoQtdLancar();
}

function textoQtdLancar() {
  const n = _lancar.ids.length;
  return n === 0 ? 'Ninguém marcado' : n === 1 ? '1 pessoa marcada' : `${n} pessoas marcadas`;
}

// Confere no aparelho antes de enviar (o servidor confere tudo de novo).
function problemaNoLancamento(l, agora = new Date()) {
  if (!l.ids.length) return 'Marque pelo menos uma pessoa.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(l.dataRef || '')) return 'Escolha o dia.';
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(l.hora || '')) return 'Escolha o horário (ex.: 08:00).';
  if (!MARCACOES_LANCAR.some((m) => m.id === l.marcacao)) return 'Escolha a marcação.';
  if (String(l.motivo || '').trim().length < 3) return 'Escreva o motivo.';
  const quando = new Date(`${l.dataRef}T${l.hora}:00`);
  if (quando.getTime() > agora.getTime() + 60000) return 'Não dá para lançar uma batida no futuro.';
  return '';
}

async function salvarLancamentoRh() {
  if (_lancar.salvando) return;
  const v = (id) => document.getElementById(id);
  if (v('lancar-dia')) _lancar.dataRef = v('lancar-dia').value;
  if (v('lancar-hora')) _lancar.hora = v('lancar-hora').value;
  if (v('lancar-marcacao')) _lancar.marcacao = v('lancar-marcacao').value;
  if (v('lancar-motivo')) _lancar.motivo = v('lancar-motivo').value;
  const problema = problemaNoLancamento(_lancar);
  if (problema) return showToast(problema, 'error');
  _lancar.salvando = true;
  _lancar.resultado = [];
  render();
  const nomeDe = (pid) => ((state.colaboradores || []).find((c) => c.perfilId === pid) || {}).nome || 'Pessoa';
  for (const perfilId of _lancar.ids) {
    let ok = false;
    let msg = '';
    try {
      const { data, error } = await sb.functions.invoke('ponto', {
        body: {
          action: 'batida_lancar_rh',
          perfilId,
          dataRef: _lancar.dataRef,
          hora: _lancar.hora,
          marcacao: _lancar.marcacao,
          motivo: _lancar.motivo.trim(),
        },
      });
      if (error) msg = typeof mensagemDeErroFuncao === 'function' ? await mensagemDeErroFuncao(error) : error.message;
      else if (data && data.registrado) ok = true;
      else msg = (data && data.error) || 'Não foi possível lançar.';
    } catch (e) {
      msg = 'Sem conexão com o servidor. Tente de novo.';
    }
    _lancar.resultado.push({ perfilId, nome: nomeDe(perfilId), ok, msg });
    if (ok)
      registrarAuditoria('ponto.batida_lancada_rh', {
        perfilId,
        dia: _lancar.dataRef,
        hora: _lancar.hora,
        marcacao: _lancar.marcacao,
        motivo: _lancar.motivo.trim(),
      });
  }
  _lancar.salvando = false;
  // quem deu certo sai da lista marcada; quem falhou continua, para tentar de novo
  _lancar.ids = _lancar.resultado.filter((r) => !r.ok).map((r) => r.perfilId);
  const certos = _lancar.resultado.filter((r) => r.ok).length;
  if (certos) {
    showToast(certos === 1 ? 'Batida lançada.' : `${certos} batidas lançadas.`, 'success');
    if (typeof carregarConferencia === 'function') carregarConferencia();
  }
  render();
}

function renderLancarBatidaRh() {
  if (!_lancar.aberto)
    return `<div class="card lancar-chamada">
      <div><b>Alguém não conseguiu bater o ponto?</b>
        <div class="small-muted">Lance a batida com o horário certo. Fica marcada como "Lançada pelo RH".</div></div>
      <button class="btn btn-primary" onclick="abrirLancarBatidaRh()">Lançar batida</button>
    </div>`;
  const pessoas = pessoasParaLancar();
  const marcadas = new Set(_lancar.ids);
  const resultado = _lancar.resultado.length
    ? `<div class="lancar-resultado">${_lancar.resultado
        .map(
          (r) =>
            `<div class="${r.ok ? 'lancar-ok' : 'lancar-erro'}">${r.ok ? '✓' : '✕'} <b>${escaparHtml(r.nome)}</b>: ${r.ok ? 'lançada' : escaparHtml(r.msg)}</div>`
        )
        .join('')}</div>`
    : '';
  return `<div class="card lancar-card">
    <h3 style="margin-top:0;">Lançar batida</h3>
    <p class="small-muted" style="margin-top:0;">Marque quem não conseguiu bater, escolha o dia, o horário e a marcação. Todas as marcadas recebem a mesma batida.</p>
    ${resultado}
    <div class="lancar-grade">
      <div>
        <div class="field"><label for="lancar-busca">Pessoas</label>
          <input id="lancar-busca" type="search" placeholder="Buscar pelo nome" value="${escaparHtml(_lancar.busca)}" oninput="buscarPessoaLancar(this.value)"></div>
        <div class="lancar-pessoas">${
          pessoas.length
            ? pessoas
                .map(
                  (c) =>
                    `<label class="lancar-pessoa"><input type="checkbox" ${marcadas.has(c.perfilId) ? 'checked' : ''} onchange="marcarPessoaLancar('${c.perfilId}', this.checked)"> ${escaparHtml(c.nome || '')}</label>`
                )
                .join('')
            : '<div class="small-muted">Ninguém com acesso ao ponto encontrado.</div>'
        }</div>
        <div id="lancar-qtd" class="small-muted">${textoQtdLancar()}</div>
      </div>
      <div>
        <div class="field"><label for="lancar-dia">Dia</label><input id="lancar-dia" type="date" max="${hojeLocalISO()}" value="${_lancar.dataRef}" onchange="_lancar.dataRef=this.value"></div>
        <div class="field"><label for="lancar-hora">Horário</label><input id="lancar-hora" type="time" value="${_lancar.hora}" onchange="_lancar.hora=this.value"></div>
        <div class="field"><label for="lancar-marcacao">Marcação</label><select id="lancar-marcacao" onchange="_lancar.marcacao=this.value">${MARCACOES_LANCAR.map(
          (m) => `<option value="${m.id}" ${m.id === _lancar.marcacao ? 'selected' : ''}>${m.rotulo}</option>`
        ).join('')}</select></div>
        <div class="field"><label for="lancar-motivo">Motivo</label><input id="lancar-motivo" type="text" maxlength="300" value="${escaparHtml(_lancar.motivo)}" onchange="_lancar.motivo=this.value"></div>
      </div>
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;">
      <button class="btn btn-primary" ${_lancar.salvando ? 'disabled' : ''} onclick="salvarLancamentoRh()">${_lancar.salvando ? 'Lançando…' : 'Lançar batida'}</button>
      <button class="btn btn-ghost" onclick="fecharLancarBatidaRh()">Fechar</button>
    </div>
  </div>`;
}
