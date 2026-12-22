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

// v0.144.8: marcar muita gente de uma vez. 'todos' = todos da lista (respeita a busca); 'nenhum' = desmarca;
// 'semBatida' = só quem não tem nenhuma batida no dia escolhido (usa as batidas da Conferência; busca o dia se precisar).
async function marcarVariosLancar(modo) {
  const lista = pessoasParaLancar();
  if (modo === 'nenhum') _lancar.ids = [];
  else if (modo === 'todos') _lancar.ids = [...new Set([..._lancar.ids, ...lista.map((c) => c.perfilId)])];
  else if (modo === 'semBatida') {
    const campoDia = typeof document !== 'undefined' ? document.getElementById('lancar-dia') : null;
    if (campoDia && campoDia.value) _lancar.dataRef = campoDia.value;
    const dia = _lancar.dataRef;
    if (!dia) return showToast('Escolha o dia primeiro.', 'error');
    // as batidas da Conferência têm de cobrir esse dia
    if (!(_confInicio <= dia && dia <= _confFim) || _confCarregando) {
      _confInicio = dia;
      _confFim = dia;
      await carregarConferencia();
    }
    const bateram = new Set(
      (_confRegistros || []).filter((r) => dataLocalISO(new Date(r.registrado_em)) === dia).map((r) => r.perfil_id)
    );
    _lancar.ids = lista.filter((c) => !bateram.has(c.perfilId)).map((c) => c.perfilId);
    showToast(
      _lancar.ids.length
        ? `${_lancar.ids.length === 1 ? '1 pessoa' : `${_lancar.ids.length} pessoas`} sem nenhuma batida nesse dia.`
        : 'Todo mundo tem batida nesse dia.',
      'success'
    );
  }
  render();
}

function marcarPessoaLancar(perfilId, marcado) {
  const set = new Set(_lancar.ids);
  if (marcado) set.add(perfilId);
  else set.delete(perfilId);
  _lancar.ids = [...set];
  const n = document.getElementById('lancar-qtd');
  if (n) n.textContent = textoQtdLancar();
  const b = document.getElementById('lancar-btn');
  if (b && !_lancar.salvando)
    b.textContent = _lancar.ids.length > 1 ? `Lançar para ${_lancar.ids.length} pessoas` : 'Lançar batida';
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
  // v0.144.8: 4 de cada vez (com muita gente, uma por uma demorava), mostrando o andamento
  const fila = [..._lancar.ids];
  const total = fila.length;
  const lancarUma = async (perfilId) => {
    let ok = false;
    let pulado = false;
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
      const corpo = error ? (typeof corpoDoErroPonto === 'function' ? await corpoDoErroPonto(error) : {}) : data || {};
      if (!error && data && data.registrado) ok = true;
      else {
        msg = corpo.error || (error && error.message) || 'Não foi possível lançar.';
        // já tem essa batida, ou ficaria fora de ordem: não é erro para tentar de novo, a pessoa é pulada
        pulado = corpo.codigo === 'ja_existe' || corpo.codigo === 'fora_de_ordem';
      }
    } catch (e) {
      msg = 'Sem conexão com o servidor. Tente de novo.';
    }
    _lancar.resultado.push({ perfilId, nome: nomeDe(perfilId), ok, pulado, msg });
    if (ok)
      registrarAuditoria('ponto.batida_lancada_rh', {
        perfilId,
        dia: _lancar.dataRef,
        hora: _lancar.hora,
        marcacao: _lancar.marcacao,
        motivo: _lancar.motivo.trim(),
      });
    const prog = typeof document !== 'undefined' ? document.getElementById('lancar-andamento') : null;
    if (prog) prog.textContent = `Lançando… ${_lancar.resultado.length} de ${total}`;
  };
  const trabalhador = async () => {
    while (fila.length) await lancarUma(fila.shift());
  };
  await Promise.all(Array.from({ length: Math.min(4, total) }, trabalhador));
  // mantém a ordem em que estavam marcadas
  const ordem = new Map(_lancar.ids.map((id, i) => [id, i]));
  _lancar.resultado.sort((a, b) => ordem.get(a.perfilId) - ordem.get(b.perfilId));
  _lancar.salvando = false;
  // quem deu certo ou foi pulado sai da lista marcada; quem falhou (internet, servidor) continua, para tentar de novo
  _lancar.ids = _lancar.resultado.filter((r) => !r.ok && !r.pulado).map((r) => r.perfilId);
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
  const qtd = (f) => _lancar.resultado.filter(f).length;
  const resumo = _lancar.resultado.length
    ? `<div class="lancar-resumo"><b>${qtd((r) => r.ok)}</b> lançadas · <b>${qtd((r) => r.pulado)}</b> puladas (já tinham a batida) · <b>${qtd((r) => !r.ok && !r.pulado)}</b> com erro</div>`
    : '';
  const resultado = _lancar.resultado.length
    ? `${resumo}<div class="lancar-resultado">${_lancar.resultado
        .map(
          (r) =>
            `<div class="${r.ok ? 'lancar-ok' : r.pulado ? 'lancar-pulado' : 'lancar-erro'}">${r.ok ? '✓' : r.pulado ? '–' : '✕'} <b>${escaparHtml(r.nome)}</b>: ${r.ok ? 'lançada' : escaparHtml(r.pulado ? 'pulada, ' + r.msg.replace(/^[^:]*:\s*/, '') : r.msg)}</div>`
        )
        .join('')}</div>`
    : '';
  return `<div class="card lancar-card">
    <h3 style="margin-top:0;">Lançar batida</h3>
    <p class="small-muted" style="margin-top:0;">Marque quem não conseguiu bater, escolha o dia, o horário e a marcação. Todas as marcadas recebem a mesma batida. Quem já tem essa batida no dia é pulado, sem duplicar.</p>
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
        <div class="lancar-marcar-varios">
          <button class="btn btn-ghost btn-sm" onclick="marcarVariosLancar('todos')">Marcar todos</button>
          <button class="btn btn-ghost btn-sm" onclick="marcarVariosLancar('semBatida')">Só quem não bateu nesse dia</button>
          <button class="btn btn-ghost btn-sm" onclick="marcarVariosLancar('nenhum')">Desmarcar</button>
        </div>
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
      <button id="lancar-btn" class="btn btn-primary" ${_lancar.salvando ? 'disabled' : ''} onclick="salvarLancamentoRh()">${_lancar.salvando ? 'Lançando…' : _lancar.ids.length > 1 ? `Lançar para ${_lancar.ids.length} pessoas` : 'Lançar batida'}</button>
      <span id="lancar-andamento" class="small-muted" style="align-self:center;"></span>
      <button class="btn btn-ghost" onclick="fecharLancarBatidaRh()">Fechar</button>
    </div>
  </div>`;
}
