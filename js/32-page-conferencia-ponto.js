/* =========================================================
   CONFERÊNCIA DE PONTO (RH/Admin)
   -----------------------------------------------------------
   Tabela pra o RH conferir as batidas com a foto (selfie) de cada
   uma: nome da conta de login, data/hora, tipo e a imagem. As fotos
   vêm por URL assinada temporária (bucket é privado) da Edge Function
   "ponto" (action conferencia). Agrupável por colaborador.
   ========================================================= */

let _confRegistros = [];
let _confCarregando = false;
let _confJaCarregou = false;
let _confInicio = null; // AAAA-MM-DD
let _confFim = null;
let _confAgruparPorPessoa = true;
let _confFotoAmpliada = null; // URL da foto aberta em tela cheia
let _confOnde = ''; // v0.143.5 (Administrador/RH): '' = todas, 'matriz', ou o id de uma filial

// Administrador/RH veem a empresa toda (e escolhem matriz ou filial); o responsável da filial vê só a filial dele
// (o servidor já devolve só as batidas das pessoas dele).
function confSouRh() {
  return ['owner', 'rh'].includes(meuPapelReal);
}
function confFiliaisAtivas() {
  return typeof _filiais !== 'undefined' ? (_filiais || []).filter((f) => f.ativa) : [];
}
function confOndeDaPessoa(perfilId) {
  const c = (state.colaboradores || []).find((x) => x.perfilId === perfilId);
  return (typeof filialAtivaDaPessoa === 'function' ? filialAtivaDaPessoa(c) : null) || 'matriz';
}
function confRegistrosVisiveis() {
  if (!confSouRh() || !_confOnde) return _confRegistros;
  return _confRegistros.filter((r) => confOndeDaPessoa(r.perfil_id) === _confOnde);
}
function renderConfOnde() {
  const filiais = confFiliaisAtivas();
  if (!confSouRh() || !filiais.length) return '';
  return `<div class="field" style="margin:0;"><label for="conf_onde">Onde</label>
      <select id="conf_onde" onchange="_confOnde=this.value;render();">
        <option value="" ${_confOnde === '' ? 'selected' : ''}>Matriz e filiais</option>
        <option value="matriz" ${_confOnde === 'matriz' ? 'selected' : ''}>Só a matriz</option>
        ${filiais.map((f) => `<option value="${escaparHtml(f.id)}" ${_confOnde === f.id ? 'selected' : ''}>${escaparHtml(f.nome)}</option>`).join('')}
      </select></div>`;
}

function _confDatasPadrao() {
  // Padrão: últimos 7 dias.
  const hoje = new Date();
  const seteAtras = new Date(hoje);
  seteAtras.setDate(seteAtras.getDate() - 6);
  if (!_confInicio) _confInicio = dataLocalISO(seteAtras);
  if (!_confFim) _confFim = dataLocalISO(hoje);
}

async function carregarConferencia() {
  _confCarregando = true;
  render();
  const inicio = new Date(`${_confInicio}T00:00:00`);
  const fim = new Date(`${_confFim}T00:00:00`);
  fim.setDate(fim.getDate() + 1); // inclui o dia final inteiro
  const { data, error } = await sb.functions.invoke('ponto', {
    body: { action: 'conferencia', inicioISO: inicio.toISOString(), fimISO: fim.toISOString() },
  });
  _confCarregando = false;
  if (error || data?.error) {
    console.error('Falha ao carregar conferência', error || data?.error);
    showToast((await mensagemDeErroFuncao(error, data, '')) || 'Não foi possível carregar a conferência.');
    render();
    return;
  }
  _confRegistros = data.registros || [];
  render();
}

function _confFmtDataHora(iso) {
  const d = new Date(iso);
  return (
    d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' }) +
    ' ' +
    d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  );
}

function _confLinhaHTML(r) {
  const tipoPill = r.tipo === 'entrada' ? 'pill-alavancar' : 'pill-iniciar';
  const foto = r.selfieUrl
    ? `<img src="${r.selfieUrl}" alt="selfie" class="conf-foto" onclick="_confFotoAmpliada='${r.selfieUrl}';render();">`
    : '<span class="small-muted">sem foto</span>';
  return `
    <tr>
      <td><b>${escaparHtml(r.nome)}</b></td>
      <td style="font-family:var(--mono);">${_confFmtDataHora(r.registrado_em)}</td>
      <td><span class="pill ${tipoPill}">${r.tipo === 'entrada' ? 'Entrada' : 'Saída'}</span></td>
      <td>${confComoFoiConferida(r)}</td>
      <td>${foto}</td>
    </tr>`;
}

// v0.144.0: de onde veio a batida e se o rosto foi conferido. A batida pelo celular (tela Ponto) só tem uma selfie,
// sem comparação com o rosto cadastrado: aparece em destaque para o RH olhar a foto.
function confComoFoiConferida(r) {
  const qr = r.validado_qr ? ' <span class="pill pill-neutral">QR</span>' : '';
  if (r.origem === 'rh')
    return '<span class="pill pill-neutral" title="O RH lançou esta batida com o horário certo">Lançada pelo RH</span>';
  if (r.origem === 'tablet') {
    const off = r.semInternet ? ' <span class="small-muted">(sem internet)</span>' : '';
    if (r.conferencia === 'aprovada') return `<span class="pill pill-neutral">Tablet · confirmada</span>${off}`;
    if (r.conferencia === 'pendente') return `<span class="pill pill-desenvolver">Tablet · a conferir</span>${off}`;
    if (r.conferencia === 'recusada') return `<span class="pill pill-iniciar">Tablet · recusada</span>${off}`;
    if (r.rostoStatus === 'conferido') return `<span class="pill pill-alavancar">Tablet · rosto conferido</span>${off}`;
    return `<span class="pill pill-neutral">Tablet</span>${off}`;
  }
  if (r.origem)
    return `<span class="pill pill-desenvolver" title="Bateu pelo celular: a selfie não é comparada com o rosto cadastrado">Celular · rosto não conferido</span>${qr}`;
  return r.validado_qr ? '<span class="pill pill-neutral">QR</span>' : '<span class="small-muted">—</span>';
}
// Aviso: com "Bater ponto só no tablet" desligado, dá para bater pelo celular com qualquer selfie.
async function ligarSoTabletPelaConferencia() {
  if (
    !confirm(
      'Ligar "Bater ponto só no tablet"? Daqui em diante o ponto só vale no tablet, com o rosto conferido; pelo celular a pessoa vê só as horas.'
    )
  )
    return;
  const atual = typeof _segurancaPontoUI !== 'undefined' ? _segurancaPontoUI : {};
  const { data, error } = await sb.functions.invoke('ponto', {
    body: { action: 'seguranca_salvar', exigeQr: !!atual.exigeQr, exigeSelfie: !!atual.exigeSelfie, soTablet: true },
  });
  if (error || data?.error)
    return showToast(
      (await mensagemDeErroFuncao(error, data, '')) || 'Não foi possível ligar. Tente em Configurações.'
    );
  if (typeof _segurancaPontoUI !== 'undefined') _segurancaPontoUI = { ...atual, soTablet: true };
  showToast('Pronto: o ponto agora só vale no tablet.');
  render();
}
function renderAvisoSoTablet() {
  if (!confSouRh() || typeof _segurancaPontoUI === 'undefined') return '';
  if (!_segurancaPontoCarregada) {
    _segurancaPontoCarregada = true;
    carregarSegurancaPonto();
    return '';
  }
  if (_segurancaPontoUI.soTablet) return '';
  return `<div class="notice" style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
      <span><b>Hoje também dá para bater o ponto pelo celular</b>, só com uma selfie, sem comparar com o rosto cadastrado. Para o ponto valer só no tablet (com o rosto conferido e a prova de que não é foto), ligue "Bater ponto só no tablet".</span>
      <button class="btn btn-primary btn-sm" onclick="ligarSoTabletPelaConferencia()">Ligar agora</button>
    </div>`;
}

function pageConferenciaPonto() {
  _confDatasPadrao();
  if (!_confJaCarregou) {
    _confJaCarregou = true;
    carregarConferencia();
  }

  const rh = confSouRh();
  const lista = confRegistrosVisiveis();
  const minhaFil = !rh && typeof minhaFilial === 'function' ? minhaFilial() : null;
  let corpo;
  if (_confCarregando) {
    corpo = '<div class="empty">Carregando…</div>';
  } else if (!lista.length) {
    corpo = '<div class="empty">Nenhuma batida no período selecionado.</div>';
  } else if (_confAgruparPorPessoa) {
    // Agrupa por nome (conta de login).
    const grupos = {};
    lista.forEach((r) => {
      (grupos[r.nome] = grupos[r.nome] || []).push(r);
    });
    corpo = Object.keys(grupos)
      .sort((a, b) => a.localeCompare(b))
      .map(
        (nome) => `
        <div class="conf-grupo">
          <div class="conf-grupo-titulo">${escaparHtml(nome)} <span class="small-muted">· ${grupos[nome].length} batida${grupos[nome].length === 1 ? '' : 's'}</span></div>
          <table>
            <thead><tr><th>Conta</th><th>Data e hora</th><th>Tipo</th><th>Validação</th><th>Foto</th></tr></thead>
            <tbody>${grupos[nome].map(_confLinhaHTML).join('')}</tbody>
          </table>
        </div>`
      )
      .join('');
  } else {
    corpo = `
      <table>
        <thead><tr><th>Conta</th><th>Data e hora</th><th>Tipo</th><th>Validação</th><th>Foto</th></tr></thead>
        <tbody>${lista.map(_confLinhaHTML).join('')}</tbody>
      </table>`;
  }

  return `
    <div class="page-head">
      <div class="eyebrow">Pessoas · Ponto</div>
      <h1>Conferência de Ponto</h1>
      <p class="page-desc">${minhaFil ? `Batidas das pessoas da <b>${escaparHtml(minhaFil.nome)}</b>, com a foto de cada registro.` : 'Confira as batidas com a foto de cada registro. A identificação é pela conta de login; a foto serve para o RH validar visualmente quem bateu.'}</p>
    </div>

    ${renderAvisoSoTablet()}

    ${typeof renderRostoPendentes === 'function' ? renderRostoPendentes() : ''}

    ${typeof renderLancarBatidaRh === 'function' ? renderLancarBatidaRh() : ''}

    ${typeof renderCardEspelhoPonto === 'function' ? renderCardEspelhoPonto() : ''}

    <div class="card">
      <div class="${renderConfOnde() ? 'grid4' : 'grid3'}" style="align-items:end;">
        ${renderConfOnde()}
        <div class="field"><label>De</label><input type="date" value="${_confInicio}" onchange="_confInicio=this.value;"></div>
        <div class="field"><label>Até</label><input type="date" value="${_confFim}" onchange="_confFim=this.value;"></div>
        <div style="display:flex;gap:8px;">
          <button class="btn btn-primary" onclick="carregarConferencia()">Buscar</button>
          <button class="btn btn-ghost" onclick="_confAgruparPorPessoa=!_confAgruparPorPessoa;render();">${_confAgruparPorPessoa ? 'Ver em lista' : 'Agrupar por pessoa'}</button>
        </div>
      </div>
    </div>

    <div class="card">
      ${corpo}
    </div>

    ${renderSecaoAprovacaoJustificativas()}
    ${rh ? renderSecaoSubstituto() : ''}
    ${rh ? renderSecaoCompetencias() : '' /* fechar o mês é da empresa toda: só Administrador/RH */}

    ${
      _confFotoAmpliada
        ? `
      <div class="conf-lightbox" onclick="_confFotoAmpliada=null;render();">
        <img src="${_confFotoAmpliada}" alt="selfie ampliada">
        <div class="conf-lightbox-dica">Toque para fechar</div>
      </div>`
        : ''
    }
  `;
}
