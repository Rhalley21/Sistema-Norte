// =========================================================================
// EMPRESA "SOMENTE PONTO" (v0.136.0)
// -------------------------------------------------------------------------
// Para a empresa que contratou só o controle de ponto. O Super Admin liga a chave (empresas.somente_ponto, sql/48) e:
//   - o menu mostra só o que serve para o ponto (ROTAS_SOMENTE_PONTO); qualquer outra tela volta para o painel;
//   - o cadastro de colaborador fica simples: nome, função escrita à mão, usuário e jornada (sem estrutura, cargo nem
//     desenho de cargo, que só existem para o ciclo de avaliação);
//   - o painel mostra os primeiros passos do ponto e o resumo das batidas; quem não é Administrador nem RH já abre na
//     tela de bater ponto.
// A empresa não consegue desligar a chave: o gatilho de proteção de empresas (sql/45) recusa a mudança.
// =========================================================================

const ROTAS_SOMENTE_PONTO = new Set([
  'dashboard',
  'dashboard_role',
  'empresa',
  'usuarios',
  'colaboradores',
  'ponto',
  'totem_ponto',
  'conferencia_ponto',
  'folgas_ponto',
  'filiais',
  'espelho_ponto',
  'justificativas_ponto',
  'em_rota',
  'tablet_ponto',
  'folha_papel',
  'configuracoes',
  'pagamento',
  'auditoria',
  'central_ajuda',
  'super_admin',
]);

function rotaPermitidaSomentePonto(rota) {
  return ROTAS_SOMENTE_PONTO.has(rota);
}

// Lê a chave da empresa num pedido À PARTE e tolerante a erro: se o SQL 48 ainda não foi rodado (coluna inexistente),
// a empresa segue com o sistema completo em vez de travar a entrada de todo mundo.
async function carregarSomentePonto(empresaId) {
  somentePonto = false;
  if (!empresaId || !pontoHabilitado) return false;
  try {
    const { data, error } = await sb.from('empresas').select('somente_ponto').eq('id', empresaId).maybeSingle();
    somentePonto = !error && !!data?.somente_ponto;
  } catch (_) {
    somentePonto = false;
  }
  return somentePonto;
}

// ---------- Colaboradores (cadastro simples) ----------
let _pontoEditarFuncaoId = null;

function jornadaResumo(j) {
  return resumoSemana(j); // ver js/61-jornada-dia.js
}

function pageColaboradoresPonto() {
  const ativos = state.colaboradores.filter((c) => !c.inativo).length;
  const { plano, limite } = limiteColaboradoresDaEmpresa();
  const termo = (_termoBuscaGlobal || '').toLowerCase();
  const lista = termo
    ? state.colaboradores.filter((p) => (p.nome || '').toLowerCase().includes(termo))
    : state.colaboradores;
  const linhas = lista
    .map((p) => {
      const editandoFuncao = _pontoEditarFuncaoId === p.id;
      return `
          <tr style="${p.inativo ? 'opacity:.6;' : ''}">
            <td class="col-principal celula-pessoa"><b>${escaparHtml(p.nome)}</b></td>
            <td class="small-muted" data-rotulo="Função">${escaparHtml(p.funcao || '—')}</td>
            <td class="small-muted" data-rotulo="Jornada">${escaparHtml(jornadaResumo(p.jornada))}</td>
            <td data-rotulo="Acesso">${p.perfilId ? `<span class="small-muted">${escaparHtml(nomePorPerfilId(p.perfilId))}</span>` : p.inativo || p.anonimizado ? '<span class="pill pill-desenvolver">Sem acesso</span>' : _criandoAcessoIds.has(p.id) ? '<span class="small-muted">Criando o acesso…</span>' : `<span class="pill pill-desenvolver">Sem acesso</span> <button class="btn btn-sm btn-primary" onclick="criarAcessoAutomaticoDaPessoa('${p.id}')">Criar acesso</button>`}</td>
            <td data-rotulo="Situação">${p.anonimizado ? '<span class="pill pill-neutral">Anonimizado</span>' : p.inativo ? '<span class="pill pill-iniciar">Desligado</span>' : '<span class="pill pill-alavancar">Ativo</span>'}</td>
            <td class="col-acoes">${
              p.anonimizado
                ? '<span class="small-muted">Dados pessoais removidos</span>'
                : `<div class="acoes-linha">${menuAcoes(
                    [
                      {
                        rotulo: 'Função',
                        onclick: `_pontoEditarFuncaoId = _pontoEditarFuncaoId==='${p.id}'?null:'${p.id}'; render();`,
                      },
                      {
                        rotulo: 'Jornada de trabalho',
                        onclick: `_editarJornadaColabId = _editarJornadaColabId==='${p.id}'?null:'${p.id}'; render();`,
                      },
                      !p.perfilId && {
                        rotulo: 'Criar acesso sem e-mail',
                        onclick: `_criarAcessoColabId = _criarAcessoColabId==='${p.id}'?null:'${p.id}'; render();`,
                      },
                      p.movimentacoes?.length && {
                        rotulo: `Histórico (${p.movimentacoes.length})`,
                        onclick: `_verHistoricoColabId = _verHistoricoColabId==='${p.id}'?null:'${p.id}'; render();`,
                      },
                      !p.inativo && { rotulo: 'Desligar', onclick: `desligarColaborador('${p.id}')`, perigo: true },
                      p.inativo && { rotulo: 'Religar', onclick: `religarColaborador('${p.id}')`, sucesso: true },
                      p.inativo && {
                        rotulo: 'Anonimizar (LGPD)',
                        onclick: `confirmarAnonimizacao('${p.id}')`,
                        perigo: true,
                      },
                    ],
                    `Ações para ${p.nome}`
                  )}</div>`
            }</td>
          </tr>
          ${editandoFuncao ? renderFormFuncaoPonto(p) : ''}
          ${_editarJornadaColabId === p.id ? renderFormJornada(p) : ''}
          ${_criarAcessoColabId === p.id ? renderFormAcessoSemEmail(p) : ''}
          ${_verHistoricoColabId === p.id ? renderHistoricoMovimentacao(p) : ''}`;
    })
    .join('');
  const perfisLivres = (_perfisEmpresa || []).filter((pf) => !state.colaboradores.some((c) => c.perfilId === pf.id));
  const semAcesso = pessoasSemAcesso();
  return `
    ${cabecalhoTela({ grupo: 'Ponto', titulo: 'Colaboradores', frase: 'Quem bate ponto na empresa, com a função e a jornada de cada pessoa.' })}
    <p class="small-muted" style="margin:-6px 0 18px;">${ativos} de ${limite} colaboradores ativos no plano ${escaparHtml(plano)}.</p>
    <div class="card">
      <h3>Cadastrar pessoa</h3>
      <div class="grid2">
        <div class="field"><label for="pp_nome">Nome completo</label><input id="pp_nome" type="text" autocomplete="off" /></div>
        <div class="field"><label for="pp_funcao">Função <small>(opcional, como a empresa chama)</small></label><input id="pp_funcao" type="text" maxlength="80" placeholder="Ex.: Auxiliar de produção" /></div>
        <div class="field"><label for="pp_admissao">Admissão <small>(opcional)</small></label><input id="pp_admissao" type="date" /></div>
        <div class="field"><label for="pp_perfil">Acesso ao ponto <small>(se a pessoa já tiver um usuário, escolha aqui)</small></label>
          <select id="pp_perfil"><option value="">Criar o acesso automaticamente</option>${perfisLivres.map((pf) => `<option value="${pf.id}">${escaparHtml(pf.nome || pf.email || 'Usuário')}</option>`).join('')}</select></div>
      </div>
      <div class="grid2 jornada-ponto">
        <div class="field"><label for="pp_entrada">Entrada</label><input id="pp_entrada" type="text" inputmode="numeric" placeholder="08:00" /></div>
        <div class="field"><label for="pp_saida">Saída</label><input id="pp_saida" type="text" inputmode="numeric" placeholder="17:00" /></div>
        <div class="field"><label for="pp_almoco_inicio">Almoço, início</label><input id="pp_almoco_inicio" type="text" inputmode="numeric" placeholder="Sem almoço" /></div>
        <div class="field"><label for="pp_almoco_fim">Almoço, fim</label><input id="pp_almoco_fim" type="text" inputmode="numeric" placeholder="Sem almoço" /></div>
        <div class="field"><label for="pp_tolerancia">Tolerância (min)</label><input id="pp_tolerancia" type="number" min="0" max="60" placeholder="0" /></div>
      </div>
      <div class="field" style="margin-top:6px;"><label>Dias de folga na semana <small>(o horário acima vale nos outros dias)</small></label>
        <div class="dias-folga">${[1, 2, 3, 4, 5, 6, 0]
          .map(
            (d) =>
              `<label><input type="checkbox" id="pp_folga_${d}" ${d === 0 || d === 6 ? 'checked' : ''} /> ${DIAS_SEMANA[d]}</label>`
          )
          .join('')}</div></div>
      <p class="small-muted" style="margin:4px 0 8px;">Se a pessoa trabalha no sábado com outro horário (ex.: só de manhã), desmarque a folga do sábado e preencha:</p>
      <div class="grid2 jornada-ponto">
        <div class="field"><label for="pp_sab_entrada">Sábado, entrada</label><input id="pp_sab_entrada" type="text" inputmode="numeric" placeholder="Mesmo horário" /></div>
        <div class="field"><label for="pp_sab_saida">Sábado, saída</label><input id="pp_sab_saida" type="text" inputmode="numeric" placeholder="Mesmo horário" /></div>
      </div>
      <p class="small-muted" style="margin:0 0 10px;">Ao cadastrar, o sistema já cria o acesso da pessoa ao ponto. Folgas avulsas (um dia específico) ficam na jornada dela, em Colaboradores.</p>
      <button class="btn btn-primary" onclick="addColaboradorPonto()">Cadastrar</button>
    </div>
    ${renderAcessosCriadosEmLote()}
    ${
      semAcesso.length
        ? `<div class="notice" style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:12px;">
            <span><b>${semAcesso.length === 1 ? '1 pessoa está sem acesso.' : `${semAcesso.length} pessoas estão sem acesso.`}</b> Elas não aparecem no tablet de ponto até ter o acesso criado.</span>
            <button class="btn btn-primary btn-sm" onclick="criarAcessoDeTodosSemAcesso()">Criar o acesso de todas</button>
          </div>`
        : ''
    }
    <div class="card">
      ${
        lista.length
          ? `<table class="tabela-responsiva"><thead><tr><th>Nome</th><th>Função</th><th>Jornada</th><th>Acesso</th><th>Situação</th><th><span class="sr-only">Ações</span></th></tr></thead><tbody>${linhas}</tbody></table>`
          : `<div class="empty">${termo ? 'Nenhum colaborador encontrado com esse nome.' : 'Nenhuma pessoa cadastrada ainda.'}</div>`
      }
    </div>`;
}

function renderFormFuncaoPonto(p) {
  return `<tr><td colspan="6"><div class="card" style="margin:8px 0;">
      <div class="field"><label for="pf_funcao_${p.id}">Função de ${escaparHtml(p.nome)}</label>
        <input id="pf_funcao_${p.id}" type="text" maxlength="80" value="${escaparHtml(p.funcao || '')}" /></div>
      <button class="btn btn-primary btn-sm" onclick="salvarFuncaoPonto('${p.id}')">Salvar</button>
      <button class="btn btn-ghost btn-sm" onclick="_pontoEditarFuncaoId=null; render();">Cancelar</button>
    </div></td></tr>`;
}

function salvarFuncaoPonto(colabId) {
  const p = state.colaboradores.find((c) => c.id === colabId);
  if (!p) return;
  const nova = (document.getElementById(`pf_funcao_${colabId}`)?.value || '').trim().slice(0, 80);
  if (nova !== (p.funcao || '')) {
    p.movimentacoes = p.movimentacoes || [];
    p.movimentacoes.push({
      id: uid(),
      data: hojeLocalISO(),
      tipo: 'Função',
      detalhes: `Função: "${p.funcao || '—'}" para "${nova || '—'}"`,
    });
    p.funcao = nova;
    Object.assign(p, novoCarimbo());
  }
  _pontoEditarFuncaoId = null;
  showToast('Função salva.');
  render();
}

async function addColaboradorPonto() {
  const { plano, limite } = limiteColaboradoresDaEmpresa();
  const ativos = state.colaboradores.filter((c) => !c.inativo).length;
  if (ativos >= limite) {
    showToast(
      `Limite do plano ${plano} atingido (${limite} colaboradores). Fale com o Instituto INETRIS para ampliar.`
    );
    return;
  }
  const valor = (id) => (document.getElementById(id)?.value || '').trim();
  const nome = valor('pp_nome');
  if (!nome) {
    showToast('Informe o nome da pessoa.');
    return;
  }
  const perfilId = valor('pp_perfil') || null;
  if (perfilId && state.colaboradores.some((c) => c.perfilId === perfilId)) {
    showToast('Esse usuário já está ligado a outra pessoa.');
    return;
  }
  const entrada = normalizarHora(valor('pp_entrada')) || '08:00';
  const saida = normalizarHora(valor('pp_saida')) || '17:00';
  if (saida <= entrada) {
    showToast('A saída tem de ser depois da entrada.');
    return;
  }
  const almocoInicio = normalizarHora(valor('pp_almoco_inicio'));
  const almocoFim = normalizarHora(valor('pp_almoco_fim'));
  if ((almocoInicio && !almocoFim) || (!almocoInicio && almocoFim) || (almocoInicio && almocoFim <= almocoInicio)) {
    showToast('Preencha o início e o fim do almoço, com o fim depois do início (ou deixe os dois em branco).');
    return;
  }
  const sabEntrada = normalizarHora(valor('pp_sab_entrada'));
  const sabSaida = normalizarHora(valor('pp_sab_saida'));
  if ((sabEntrada && !sabSaida) || (!sabEntrada && sabSaida) || (sabEntrada && sabSaida <= sabEntrada)) {
    showToast('Sábado: preencha a entrada e a saída, com a saída depois da entrada (ou deixe os dois em branco).');
    return;
  }
  // dias de folga da semana (marcados) -> semana com null nesses dias
  const folga = (d) => !!document.getElementById(`pp_folga_${d}`)?.checked;
  const base = { entrada, saida, almocoInicio, almocoFim };
  const semana = {};
  for (const d of [0, 1, 2, 3, 4, 5, 6]) {
    if (folga(d)) semana[d] = null;
    else if (d === 6 && sabEntrada)
      semana[d] = { entrada: sabEntrada, saida: sabSaida, almocoInicio: '', almocoFim: '' };
    else semana[d] = { ...base };
  }
  if (!Object.values(semana).some(Boolean)) {
    showToast('A pessoa precisa trabalhar pelo menos um dia: desmarque algum dia de folga.');
    return;
  }
  const funcao = valor('pp_funcao').slice(0, 80);
  const novo = {
    id: uid(),
    nome,
    funcao,
    cargoId: null,
    unidadeId: null,
    setorId: null,
    gestorPerfilId: null,
    perfilId,
    admissao: valor('pp_admissao'),
    jornada: {
      entrada,
      saida,
      almocoInicio,
      almocoFim,
      toleranciaMin: Math.min(60, Math.max(0, parseInt(valor('pp_tolerancia'), 10) || 0)),
      semana,
    },
    movimentacoes: [
      {
        id: uid(),
        data: hojeLocalISO(),
        tipo: 'Cadastro inicial',
        detalhes: funcao ? `Cadastrado como "${funcao}"` : 'Cadastrado para o controle de ponto',
      },
    ],
    historicoVinculos: [],
    ...novoCarimbo(),
  };
  state.colaboradores.push(novo);
  if (perfilId) {
    showToast('Pessoa cadastrada. Ela já pode bater o ponto.');
    return render();
  }
  // Somente ponto: cadastrar a pessoa JÁ cria o acesso dela (login automático). Mostra login e senha uma vez.
  _criandoAcessoIds.add(novo.id);
  render();
  await salvarEstado(); // a pessoa fica gravada antes de criar a conta
  const r = await criarAcessoAutomatico(novo);
  _criandoAcessoIds.delete(novo.id);
  if (r.erro) {
    showToast(
      `Pessoa cadastrada, mas o acesso não foi criado: ${r.erro} Clique em "Criar acesso" na linha dela para tentar de novo.`
    );
    return render();
  }
  _criarAcessoColabId = novo.id;
  _resultadoAcessoSemEmail = { colabId: novo.id, login: r.login, senhaProvisoria: r.senhaProvisoria };
  showToast('Pessoa cadastrada e acesso criado.');
  render();
}

// Cria o acesso (sem e-mail) de uma pessoa com um login automático "nome+sobrenome" e 4 números. Usado no cadastro
// do modo Somente ponto e no cadastro de rostos do tablet. Devolve { perfilId, login, senhaProvisoria } ou { erro }.
function loginAutomatico(nome) {
  const partes = String(nome || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, '')
    .split(/\s+/)
    .filter(Boolean);
  const base = (partes[0] || 'pessoa') + (partes.length > 1 ? partes[partes.length - 1] : '');
  return `${base.slice(0, 20)}${Math.floor(1000 + Math.random() * 9000)}`;
}
async function criarAcessoAutomatico(colab) {
  if (!colab) return { erro: 'Pessoa não encontrada.' };
  if (colab.perfilId) return { perfilId: colab.perfilId };
  const colabId = colab.id;
  let ultimoErro = 'Não foi possível criar o acesso.';
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    const { data, error } = await sb.functions.invoke('acesso-sem-email', {
      body: { login: loginAutomatico(colab.nome), nome: colab.nome, papel: 'colaborador' },
    });
    if (!error && data && data.perfilId) {
      // BUG CORRIGIDO (v0.142.2): a conta era criada, mas o vínculo ia para uma cópia antiga da pessoa quando a
      // lista era recarregada ou combinada com o servidor durante a espera; a pessoa ficava "Sem acesso".
      // Agora o vínculo vai sempre para a pessoa que está na lista AGORA.
      const atual = (state.colaboradores || []).find((c) => c.id === colabId) || colab;
      atual.perfilId = data.perfilId;
      if (atual !== colab) colab.perfilId = data.perfilId;
      Object.assign(atual, novoCarimbo());
      registrarAuditoria('colaborador.acesso_automatico', { colaboradorId: colabId, perfilId: data.perfilId });
      await salvarEstado();
      return { perfilId: data.perfilId, login: data.login, senhaProvisoria: data.senhaProvisoria };
    }
    // quando a função responde com erro, o motivo vem no corpo da resposta (antes ele se perdia)
    ultimoErro = await mensagemDeErroFuncao(error, data, ultimoErro);
    if (!/já está em uso/i.test(ultimoErro)) break; // só tenta outro login se o problema foi login repetido
  }
  return { erro: ultimoErro };
}

// Cria o acesso de UMA pessoa com um clique (sem digitar login) e mostra o login e a senha na linha dela.
let _criandoAcessoIds = new Set();
async function criarAcessoAutomaticoDaPessoa(colabId) {
  const p = state.colaboradores.find((c) => c.id === colabId);
  if (!p || p.perfilId || _criandoAcessoIds.has(colabId)) return;
  _criandoAcessoIds.add(colabId);
  render();
  const r = await criarAcessoAutomatico(p);
  _criandoAcessoIds.delete(colabId);
  if (r.erro) {
    showToast(`O acesso de ${p.nome} não foi criado: ${r.erro}`);
    return render();
  }
  _criarAcessoColabId = colabId;
  _resultadoAcessoSemEmail = { colabId, login: r.login, senhaProvisoria: r.senhaProvisoria };
  showToast(`Acesso de ${p.nome} criado.`);
  render();
}

// Cria o acesso de TODAS as pessoas ativas que estão sem acesso, uma de cada vez, e mostra a lista de logins e senhas.
let _acessosCriadosEmLote = null; // [{ nome, login, senhaProvisoria }] ou [{ nome, erro }]
function pessoasSemAcesso() {
  return state.colaboradores.filter((c) => !c.perfilId && !c.inativo && !c.anonimizado);
}
async function criarAcessoDeTodosSemAcesso() {
  const faltam = pessoasSemAcesso();
  if (!faltam.length) return showToast('Todas as pessoas já têm acesso.');
  if (
    !confirm(
      faltam.length === 1
        ? `Criar o acesso de ${faltam[0].nome}?`
        : `Criar o acesso das ${faltam.length} pessoas que estão sem acesso?`
    )
  )
    return;
  const resultado = [];
  for (const p of faltam) {
    _criandoAcessoIds.add(p.id);
    render();
    const r = await criarAcessoAutomatico(p);
    _criandoAcessoIds.delete(p.id);
    resultado.push(
      r.erro ? { nome: p.nome, erro: r.erro } : { nome: p.nome, login: r.login, senhaProvisoria: r.senhaProvisoria }
    );
  }
  _acessosCriadosEmLote = resultado;
  const ok = resultado.filter((x) => !x.erro).length;
  showToast(
    ok === resultado.length
      ? 'Acessos criados. Anote os logins e as senhas.'
      : `Criados ${ok} de ${resultado.length}. Veja abaixo quem ficou sem.`
  );
  render();
}
function renderAcessosCriadosEmLote() {
  if (!_acessosCriadosEmLote) return '';
  const linhas = _acessosCriadosEmLote
    .map((x) =>
      x.erro
        ? `<tr><td>${escaparHtml(x.nome)}</td><td colspan="2" class="small-muted">Não criado: ${escaparHtml(x.erro)}</td></tr>`
        : `<tr><td>${escaparHtml(x.nome)}</td><td style="font-family:var(--mono);font-weight:600;">${escaparHtml(x.login)}</td><td style="font-family:var(--mono);font-weight:600;">${escaparHtml(x.senhaProvisoria)}</td></tr>`
    )
    .join('');
  return `<div class="card" style="border:2px solid var(--gold);">
      <h3>Acessos criados</h3>
      <div class="notice info">Anote ou imprima agora: as senhas não serão mostradas de novo. No primeiro login, cada pessoa cria a própria senha.</div>
      <table style="margin-top:10px;"><thead><tr><th>Nome</th><th>Login</th><th>Senha provisória</th></tr></thead><tbody>${linhas}</tbody></table>
      <button class="btn btn-ghost" style="margin-top:8px;" onclick="window.print()">Imprimir</button>
      <button class="btn btn-primary" style="margin-top:8px;" onclick="_acessosCriadosEmLote=null; render();">Concluído</button>
    </div>`;
}

// ---------- Painel ----------
function passosSomentePonto() {
  const ativos = state.colaboradores.filter((c) => !c.inativo && !c.anonimizado);
  return [
    { feito: ativos.length > 0, texto: 'Cadastre as pessoas que batem ponto', rota: 'colaboradores' },
    {
      feito: ativos.length > 0 && ativos.every((c) => c.perfilId),
      texto: 'Crie o acesso de cada pessoa',
      rota: 'colaboradores',
    },
    {
      feito: ativos.length > 0 && ativos.every((c) => c.jornada?.entrada && c.jornada?.saida),
      texto: 'Confira a jornada de cada pessoa',
      rota: 'colaboradores',
    },
  ];
}

function pageDashboardPonto() {
  if (state.role === 'colaborador' || state.role === 'gestor') return pagePonto(); // quem não administra já abre batendo o ponto
  const passos = passosSomentePonto();
  const faltam = passos.filter((p) => !p.feito);
  const proximo = faltam[0];
  const hojeExtenso = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
  const atalhos = [
    meuPapelReal === 'owner' && { rota: 'totem_ponto', rotulo: 'Abrir o totem' },
    { rota: 'conferencia_ponto', rotulo: 'Conferir as batidas' },
    { rota: 'folha_papel', rotulo: 'Lançar folha de papel' },
  ].filter(Boolean);
  return `
    ${cabecalhoTela({ grupo: 'Ponto', titulo: 'Ponto da empresa', frase: hojeExtenso.charAt(0).toUpperCase() + hojeExtenso.slice(1) })}
    ${
      faltam.length
        ? `<div class="card"><h3>Primeiros passos <small>${passos.length - faltam.length} de ${passos.length}</small></h3>
            <ul style="list-style:none;margin:0;padding:0;">${passos
              .map(
                (p) =>
                  `<li${p === proximo ? ' class="passo-proximo"' : ''} style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:10px 0;">
                    <span style="${p.feito ? 'text-decoration:line-through;color:var(--ink-faint);' : ''}">${escaparHtml(p.texto)}${p === proximo ? ' <span class="pill pill-estrela">próximo passo</span>' : ''}</span>
                    ${p.feito ? '' : `<button class="btn btn-sm ${p === proximo ? 'btn-primary' : 'btn-ghost'}" onclick="state.route='${p.rota}'; render();">Fazer agora</button>`}
                  </li>`
              )
              .join('')}</ul></div>`
        : ''
    }
    <div class="card" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
      ${atalhos.map((a) => `<button class="btn btn-ghost" onclick="state.route='${a.rota}'; render();">${a.rotulo}</button>`).join('')}
    </div>
    ${renderCardPontoDashboard()}`;
}

// ---------- Super Admin ----------
let _superAdminSomentePonto = {}; // empresa_id -> true/false (vazio se o SQL 48 ainda não foi rodado)
let _superAdminSomentePontoPronto = false;

async function carregarSomentePontoSuperAdmin() {
  try {
    const { data, error } = await sb.from('empresas').select('id, somente_ponto, ponto_habilitado');
    _superAdminSomentePontoPronto = !error;
    _superAdminSomentePonto = {};
    for (const e of (!error && data) || [])
      _superAdminSomentePonto[e.id] = { somente: !!e.somente_ponto, ponto: !!e.ponto_habilitado };
  } catch (_) {
    _superAdminSomentePontoPronto = false;
    _superAdminSomentePonto = {};
  }
}

function seloSomentePonto(empresaId) {
  return _superAdminSomentePonto[empresaId]?.somente ? ' <span class="pill pill-estrela">Somente ponto</span>' : '';
}

function botaoSomentePonto(empresaId, nomeEmpresa) {
  if (!_superAdminSomentePontoPronto) return '';
  const ligado = !!_superAdminSomentePonto[empresaId]?.somente;
  return `<button class="btn btn-sm btn-ghost" onclick="alternarSomentePonto('${empresaId}','${escaparParaOnclick(nomeEmpresa)}', ${!ligado})">${ligado ? 'Liberar sistema completo' : 'Somente ponto'}</button>`;
}

async function alternarSomentePonto(empresaId, nomeEmpresa, ligar) {
  const pergunta = ligar
    ? `Deixar "${nomeEmpresa}" só com o controle de ponto? O menu dela passa a mostrar só o ponto, colaboradores, usuários, pagamento e ajuda. Nada é apagado.`
    : `Liberar o sistema completo para "${nomeEmpresa}"? Ela volta a ver cargos, avaliação, NR1 e recrutamento.`;
  if (!confirm(pergunta)) return;
  const mudanca = ligar ? { somente_ponto: true, ponto_habilitado: true } : { somente_ponto: false };
  const { error } = await sb.from('empresas').update(mudanca).eq('id', empresaId);
  if (error) {
    showToast('Não foi possível alterar: ' + error.message);
    return;
  }
  showToast(
    ligar
      ? `"${nomeEmpresa}" agora vê só o ponto (vale no próximo login de cada pessoa).`
      : `"${nomeEmpresa}" voltou a ter o sistema completo (vale no próximo login).`
  );
  await carregarDadosSuperAdmin();
}
