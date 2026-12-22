// =========================================================================
// JUSTIFICATIVAS LANÇADAS PELO RH (v0.141.0)
// -------------------------------------------------------------------------
// Tela Pessoas → Justificativas (Administrador e RH). Ex.: a pessoa avisou que foi ao médico. O RH pesquisa o nome,
// toca em "Adicionar justificativa", escolhe o tipo e o dia, escreve o motivo (e, se tiver, anexa a foto do atestado)
// e já diz se ACEITA (abona o dia: não conta falta nem atraso), NÃO ACEITA, ou deixa para DECIDIR DEPOIS.
// Embaixo, a mesma lista de justificativas da Conferência de Ponto (js/38), com busca por nome.
// O servidor (ação justificativa_lancar_rh) confere tudo de novo: só Administrador/RH, pessoa da empresa, mês aberto.
// =========================================================================

let _justifRh = novoFormJustifRh();
let _justifBuscaNome = ''; // filtra a lista de justificativas por nome (js/38)
function novoFormJustifRh() {
  return {
    aberto: false,
    busca: '',
    pessoa: null, // { perfilId, colabId, nome }
    tipo: 'atestado',
    dataRef: '',
    qtdDias: 1,
    horaAjuste: '',
    motivo: '',
    decisao: 'aceitar',
    motivoDecisao: '',
    foto: null,
    enviando: false,
  };
}

function pessoasParaJustificativa(busca) {
  const b = String(busca || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
  return (state.colaboradores || [])
    .filter((c) => !c.inativo && !c.anonimizado && c.perfilId)
    .filter((c) => typeof noMeuEscopoDoPonto !== 'function' || noMeuEscopoDoPonto(c)) // responsável de filial: só a filial
    .filter(
      (c) =>
        !b ||
        String(c.nome || '')
          .normalize('NFD')
          .replace(/[̀-ͯ]/g, '')
          .toLowerCase()
          .includes(b)
    )
    .sort((a, b2) => (a.nome || '').localeCompare(b2.nome || '', 'pt-BR'));
}

function pageJustificativasRh() {
  return `
    ${cabecalhoTela({ grupo: 'Ponto', titulo: 'Justificativas', frase: 'Lance a justificativa de quem avisou (médico, falta, atraso, esquecimento) e diga se é aceita. Aceita, o dia não conta falta nem atraso.' })}
    ${_justifRh.aberto ? renderFormJustifRh() : `<div style="margin-bottom:16px;"><button class="btn btn-primary" onclick="abrirFormJustifRh()">+ Adicionar justificativa</button></div>`}
    <div class="field" style="max-width:360px;"><label for="just_busca_lista">Pesquisar na lista pelo nome</label>
      <input id="just_busca_lista" type="search" value="${escaparHtml(_justifBuscaNome)}" placeholder="Nome do colaborador" oninput="_justifBuscaNome=this.value;atualizarListaJustificativasRh()" /></div>
    <div id="just_lista_rh">${renderSecaoAprovacaoJustificativas()}</div>`;
}
function atualizarListaJustificativasRh() {
  const alvo = document.getElementById('just_lista_rh');
  if (alvo) alvo.innerHTML = renderSecaoAprovacaoJustificativas(); // só a lista: a busca não perde o foco
}

function abrirFormJustifRh() {
  _justifRh = { ...novoFormJustifRh(), aberto: true, dataRef: hojeLocalISO() };
  render();
}
function fecharFormJustifRh() {
  _justifRh = novoFormJustifRh();
  render();
}
function buscarPessoaJustifRh(valor) {
  _justifRh.busca = valor;
  const alvo = document.getElementById('just_resultados');
  if (alvo) alvo.innerHTML = renderResultadosPessoaJustifRh();
}
function renderResultadosPessoaJustifRh() {
  if (!_justifRh.busca.trim()) return '';
  const lista = pessoasParaJustificativa(_justifRh.busca).slice(0, 8);
  if (!lista.length) return '<div class="small-muted" style="padding:8px 0;">Ninguém com esse nome.</div>';
  return lista
    .map(
      (c) =>
        `<button class="btn btn-ghost btn-sm just-pessoa" onclick="escolherPessoaJustifRh('${c.id}')">${escaparHtml(c.nome)}</button>`
    )
    .join('');
}
function escolherPessoaJustifRh(colabId) {
  const c = (state.colaboradores || []).find((x) => x.id === colabId && x.perfilId);
  if (!c) return;
  _justifRh.pessoa = { perfilId: c.perfilId, colabId: c.id, nome: c.nome };
  render();
}
// Guarda o que já foi digitado antes de redesenhar (trocar o tipo, a decisão etc.)
function lerCamposJustifRh() {
  const v = (id) => document.getElementById(id);
  if (v('just_tipo')) _justifRh.tipo = v('just_tipo').value;
  if (v('just_data')) _justifRh.dataRef = v('just_data').value;
  if (v('just_qtd')) _justifRh.qtdDias = parseInt(v('just_qtd').value, 10) || 1;
  if (v('just_hora')) _justifRh.horaAjuste = v('just_hora').value;
  if (v('just_motivo')) _justifRh.motivo = v('just_motivo').value;
  if (v('just_motivo_decisao')) _justifRh.motivoDecisao = v('just_motivo_decisao').value;
}
function mudarCampoJustifRh(campo, valor) {
  lerCamposJustifRh();
  _justifRh[campo] = valor;
  render();
}
function fotoJustifRhDeArquivo(input) {
  const arquivo = input.files && input.files[0];
  if (!arquivo) return;
  lerCamposJustifRh();
  comprimirImagem(arquivo, 1600, 0.82)
    .then((dataUrl) => {
      _justifRh.foto = dataUrl;
      render();
    })
    .catch(() => showToast('Não consegui abrir essa imagem. Tente uma foto em JPG.'));
}

function renderFormJustifRh() {
  const f = _justifRh;
  const comDias = ['falta', 'atestado'].includes(f.tipo);
  return `
    <div class="card">
      <h3>Adicionar justificativa</h3>
      ${
        f.pessoa
          ? `<div class="field"><label>Colaborador</label><div style="display:flex;gap:10px;align-items:center;"><b>${escaparHtml(f.pessoa.nome)}</b>
              <button class="btn btn-ghost btn-sm" onclick="lerCamposJustifRh();_justifRh.pessoa=null;_justifRh.busca='';render();">Trocar</button></div></div>`
          : `<div class="field"><label for="just_busca">Pesquisar o colaborador</label>
              <input id="just_busca" type="search" placeholder="Digite o nome" value="${escaparHtml(f.busca)}" oninput="buscarPessoaJustifRh(this.value)" autocomplete="off" />
              <div id="just_resultados" class="just-resultados">${renderResultadosPessoaJustifRh()}</div></div>`
      }
      <div class="grid2">
        <div class="field"><label for="just_tipo">Tipo</label><select id="just_tipo" onchange="mudarCampoJustifRh('tipo', this.value)">${Object.entries(
          JUSTIF_TIPOS
        )
          .map(([k, r]) => `<option value="${k}" ${f.tipo === k ? 'selected' : ''}>${r}</option>`)
          .join('')}</select></div>
        <div class="field"><label for="just_data">Dia${comDias ? ' (primeiro dia)' : ''}</label><input id="just_data" type="date" value="${escaparHtml(f.dataRef)}" /></div>
      </div>
      ${comDias ? `<div class="field" style="max-width:200px;"><label for="just_qtd">Quantos dias</label><input id="just_qtd" type="number" min="1" max="31" value="${Number(f.qtdDias) || 1}" /></div>` : ''}
      ${f.tipo === 'ajuste_ponto' ? `<div class="field" style="max-width:200px;"><label for="just_hora">Horário correto <small>(opcional)</small></label><input id="just_hora" type="text" inputmode="numeric" placeholder="08:00" value="${escaparHtml(f.horaAjuste)}" /></div>` : ''}
      <div class="field"><label for="just_motivo">Motivo</label><textarea id="just_motivo" rows="3" maxlength="500" placeholder="Ex.: Avisou que foi ao médico pela manhã">${escaparHtml(f.motivo)}</textarea></div>
      <div class="field"><label for="just_foto">Foto do atestado ou documento <small>(opcional)</small></label>
        ${f.foto ? `<div style="display:flex;gap:10px;align-items:center;"><img src="${f.foto}" alt="documento anexado" style="width:80px;height:80px;object-fit:cover;border-radius:8px;" /><button class="btn btn-ghost btn-sm" onclick="lerCamposJustifRh();_justifRh.foto=null;render();">Tirar foto</button></div>` : `<input id="just_foto" type="file" accept="image/*" onchange="fotoJustifRhDeArquivo(this)" />`}
      </div>
      <div class="field"><label>É aceitável?</label>
        <div class="just-decisao">${[
          ['aceitar', 'Sim, aceitar', 'abona o dia: não conta falta nem atraso'],
          ['recusar', 'Não aceitar', 'o dia conta normalmente'],
          ['depois', 'Decidir depois', 'fica pendente na lista'],
        ]
          .map(
            ([k, r, d]) =>
              `<label class="just-opcao ${f.decisao === k ? 'ativa' : ''}"><input type="radio" name="just_decisao" value="${k}" ${f.decisao === k ? 'checked' : ''} onchange="mudarCampoJustifRh('decisao', '${k}')" /> <b>${r}</b><small>${d}</small></label>`
          )
          .join('')}</div></div>
      ${f.decisao !== 'depois' ? `<div class="field"><label for="just_motivo_decisao">Observação da decisão <small>(opcional)</small></label><input id="just_motivo_decisao" type="text" maxlength="300" value="${escaparHtml(f.motivoDecisao)}" /></div>` : ''}
      <div style="display:flex;gap:10px;flex-wrap:wrap;">
        <button class="btn btn-primary" onclick="salvarJustifRh()" ${f.enviando ? 'disabled' : ''}>${f.enviando ? 'Salvando…' : 'Salvar justificativa'}</button>
        <button class="btn btn-ghost" onclick="fecharFormJustifRh()">Cancelar</button>
      </div>
    </div>`;
}

async function salvarJustifRh() {
  lerCamposJustifRh();
  const f = _justifRh;
  if (!f.pessoa) return showToast('Pesquise e escolha o colaborador.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.dataRef)) return showToast('Escolha o dia.');
  if (!f.motivo.trim()) return showToast('Escreva o motivo.');
  const qtd = ['falta', 'atestado'].includes(f.tipo) ? Number(f.qtdDias) || 1 : 1;
  if (qtd < 1 || qtd > 31) return showToast('A quantidade de dias vai de 1 a 31.');
  if (f.enviando) return;
  f.enviando = true;
  render();
  const { data, error } = await sb.functions.invoke('ponto', {
    body: {
      action: 'justificativa_lancar_rh',
      perfilId: f.pessoa.perfilId,
      colaboradorId: f.pessoa.colabId,
      tipo: f.tipo,
      dataRef: f.dataRef,
      qtdDias: qtd,
      horaAjuste: f.tipo === 'ajuste_ponto' ? f.horaAjuste.trim() : '',
      motivo: f.motivo.trim(),
      decisao: f.decisao,
      motivoDecisao: f.decisao === 'depois' ? '' : f.motivoDecisao.trim(),
      atestadoBase64: f.foto || null,
    },
  });
  f.enviando = false;
  if (error || !data || data.error) {
    showToast((await mensagemDeErroFuncao(error, data, '')) || 'Não foi possível salvar a justificativa.');
    return render();
  }
  registrarAuditoria('ponto.justificativa_lancada_rh', {
    perfilId: f.pessoa.perfilId,
    tipo: f.tipo,
    dataRef: f.dataRef,
    decisao: f.decisao,
  });
  showToast(
    f.decisao === 'aceitar'
      ? `Justificativa de ${f.pessoa.nome} aceita: o dia foi abonado.`
      : f.decisao === 'recusar'
        ? `Justificativa de ${f.pessoa.nome} registrada como não aceita.`
        : `Justificativa de ${f.pessoa.nome} registrada para decidir depois.`
  );
  _justifRh = novoFormJustifRh();
  if (typeof carregarJustificativasPendentes === 'function') {
    _justifFiltroStatus = 'todas';
    await carregarJustificativasPendentes();
  } else render();
}
