const STEPS_BASE = [
  { id: 'empresa', label: 'Cadastro da Empresa', group: 'Fundação', papeis: ['owner'] },
  { id: 'estrutura', label: 'Estrutura Organizacional', group: 'Fundação', papeis: ['owner', 'rh'] },
  { id: 'cultura', label: 'Cultura Organizacional', group: 'Fundação', papeis: ['owner', 'rh'] },
  { id: 'usuarios', label: 'Usuários & Acesso', group: 'Fundação', papeis: ['owner', 'rh'] },
  { id: 'cargos', label: 'Base de Cargos (CBO)', group: 'Cargos', papeis: ['owner', 'rh'] },
  { id: 'desenho', label: 'Desenho de Cargo', group: 'Cargos', papeis: ['owner', 'rh'] },
  { id: 'meu_cargo', label: 'Meu Cargo', group: 'Cargos', papeis: ['owner', 'rh', 'lider', 'colaborador'] }, // todos os papéis veem o descritivo do próprio cargo (se tiverem cargo vinculado)
  {
    id: 'meu_desenvolvimento',
    label: 'Meu Desenvolvimento',
    group: 'Cargos',
    papeis: ['owner', 'rh', 'lider', 'colaborador'],
  }, // PDI + autoavaliação + resultado (após feedback)
  { id: 'colaboradores', label: 'Colaboradores', group: 'Pessoas', papeis: ['owner', 'rh', 'lider'] },
  { id: 'acompanhamento', label: 'Acompanhamento', group: 'Pessoas', papeis: ['owner', 'rh', 'lider'], oculto: true }, // acessada pelos botões do dashboard, não aparece no menu
  { id: 'ponto', label: 'Ponto', group: 'Pessoas', apenasSePontoHabilitado: true }, // liga/desliga por Empresa (Super Admin decide ao gerar a licença). Sem `papeis`: quando ligado, todo mundo bate o próprio ponto.
  {
    id: 'totem_ponto',
    label: 'Totem de ponto',
    group: 'Pessoas',
    papeis: ['owner'],
    apenasSePontoHabilitado: true,
  }, // tela do QR pra deixar na entrada — só o Administrador (owner)
  {
    id: 'conferencia_ponto',
    label: 'Conferência de Ponto',
    group: 'Pessoas',
    papeis: ['owner', 'rh'],
    apenasSePontoHabilitado: true,
    tambemResponsavelFilial: true, // v0.143.5: o responsável da filial confere as batidas da filial dele
  }, // RH/Admin conferem as batidas com as fotos
  {
    id: 'folgas_ponto',
    label: 'Folgas e feriados',
    group: 'Pessoas',
    papeis: ['owner', 'rh'],
    apenasSePontoHabilitado: true,
  }, // feriados da empresa e folga por pessoa: nesses dias não conta atraso (js/62)
  {
    id: 'filiais',
    label: 'Filiais',
    group: 'Pessoas',
    papeis: ['owner', 'rh'],
    apenasSePontoHabilitado: true,
    oculto: true, // v0.142.3: fica só no "Mais opções" do tablet de ponto, para o menu não ficar poluído
  }, // filiais com responsável e PIN do tablet (js/67)
  {
    id: 'espelho_ponto',
    label: 'Espelho de ponto',
    group: 'Pessoas',
    papeis: ['owner', 'rh'],
    apenasSePontoHabilitado: true,
    tambemResponsavelFilial: true,
    oculto: true, // v0.142.3: fica só no "Mais opções" do tablet de ponto, para o menu não ficar poluído
  }, // espelho do mês para imprimir (js/64); o responsável vê só a filial
  {
    id: 'justificativas_ponto',
    label: 'Justificativas',
    group: 'Pessoas',
    papeis: ['owner', 'rh'],
    apenasSePontoHabilitado: true,
    tambemResponsavelFilial: true,
    oculto: true, // v0.142.3: fica só no "Mais opções" do tablet de ponto, para o menu não ficar poluído
  }, // o RH lança a justificativa de quem avisou e decide se aceita (js/66)
  {
    id: 'em_rota',
    label: 'Motoristas em rota',
    group: 'Pessoas',
    papeis: ['owner', 'rh'],
    apenasSePontoHabilitado: true,
    tambemResponsavelFilial: true,
    oculto: true, // v0.142.3: fica só no "Mais opções" do tablet de ponto, para o menu não ficar poluído
  }, // o RH marca o motorista em rota: sem falta, vale a jornada do dia (js/65)
  {
    id: 'tablet_ponto',
    label: 'Tablet de ponto',
    group: 'Pessoas',
    papeis: ['owner', 'rh'],
    apenasSePontoHabilitado: true,
    tambemResponsavelFilial: true,
  }, // tablet na entrada: toca no nome e o rosto é conferido (js/63)
  { id: 'rs', label: 'R&S — Recrutamento', group: 'Pessoas', papeis: ['owner', 'rh'] }, // cadastro de pessoas: guarda os dados e leva a pessoa para um processo seletivo
  { id: 'rs_processo', label: 'R&S — Processo seletivo', group: 'Pessoas', papeis: ['owner', 'rh', 'lider'] }, // as vagas, as etapas e o funil de cada vaga
  { id: 'rs_agenda', label: 'R&S — Agenda', group: 'Pessoas', papeis: ['owner', 'rh'] }, // as entrevistas marcadas, o que já passou e quem está sem data
  { id: 'rs_relatorios', label: 'R&S — Relatórios', group: 'Pessoas', papeis: ['owner', 'rh'] }, // funil, tempo por etapa, origem e reprovações do recrutamento
  { id: 'rs_talentos', label: 'R&S — Banco de talentos', group: 'Pessoas', papeis: ['owner', 'rh'] }, // candidatos que autorizaram ficar no banco
  {
    id: 'folha_papel',
    label: 'Folha de Ponto (papel)',
    group: 'Pessoas',
    papeis: ['owner', 'rh'],
    apenasSePontoHabilitado: true,
  }, // RH fotografa a folha de ponto escrita à mão; o sistema lê, o RH confere e confirma
  { id: 'clima', label: 'Pesquisa de Clima / eNPS', group: 'Pessoas' },
  { id: 'nr1', label: 'NR1 — Riscos Psicossociais', group: 'Pessoas' }, // todo mundo responde a própria pesquisa; owner/rh veem a gestão dentro da página
  { id: 'sucessao', label: 'Mapa de Sucessão', group: 'Pessoas', papeis: ['owner', 'rh'] },
  { id: 'ciclos', label: 'Ciclos de Avaliação', group: 'Ciclo NORTE' },
  { id: 'diagnostico', label: 'Diagnóstico & PDI', group: 'Ciclo NORTE' },
  { id: 'inteligencia', label: 'Banco de Inteligência', group: 'Base', papeis: ['owner', 'rh'] },
  { id: 'relatorios', label: 'Relatórios', group: 'Base', papeis: ['owner', 'rh'] },
  { id: 'webhooks', label: 'Webhooks (integrações)', group: 'Base', papeis: ['owner', 'rh'] },
  { id: 'configuracoes', label: 'Configurações', group: 'Base', papeis: ['owner'] },
  { id: 'pagamento', label: 'Pagamento', group: 'Base', papeis: ['owner'] }, // assinatura/mensalidade — só o Administrador da empresa
  { id: 'auditoria', label: 'Auditoria', group: 'Base', papeis: ['owner', 'rh'] },
  { id: 'central_ajuda', label: 'Central de Ajuda', group: 'Base' }, // sem `papeis`: todo mundo pode abrir um chamado
  { id: 'dashboard_role', label: 'Dashboards', group: 'Base' },
  // Só visível pra quem é Super Admin da PLATAFORMA (dono do NORTE) — não
  // tem relação com o papel dentro de uma Empresa (owner/rh/lider/colaborador).
  { id: 'super_admin', label: 'Super Admin — Empresas', group: 'Plataforma', apenasSuperAdmin: true },
];
function stepsVisiveis() {
  const perm = state.configuracoes?.permissoesExtras || {};
  return STEPS_BASE.filter((s) => {
    if (s.apenasSuperAdmin) return souSuperAdmin;
    if (s.apenasSePontoHabilitado && !pontoHabilitado) return false;
    if (somentePonto && !rotaPermitidaSomentePonto(s.id)) return false; // empresa só com o ponto (js/60)
    if (!s.papeis) return true;
    if (s.papeis.includes(meuPapelReal)) return true;
    // Responsável de filial (js/67): as telas do ponto da filial dele
    if (s.tambemResponsavelFilial && typeof souResponsavelFilial === 'function' && souResponsavelFilial()) return true;
    // RNF002 — exceções configuráveis pelo Administrador
    if (s.id === 'desenho' && meuPapelReal === 'lider' && perm.gestorPublicaDesenho) return true;
    if (s.id === 'cargos' && meuPapelReal === 'lider' && perm.gestorPublicaDesenho) return true;
    if (s.id === 'empresa' && meuPapelReal === 'rh' && perm.rhCadastraEmpresa) return true;
    return false;
  });
}
Object.defineProperty(window, 'STEPS', { get: stepsVisiveis });

function stepUnlocked(id) {
  switch (id) {
    case 'empresa':
      return true;
    case 'estrutura':
      return state.empresa?.estado === 'Ativa';
    case 'cultura':
      return state.estrutura.length > 0;
    case 'usuarios':
      return true;
    case 'cargos':
      return !!state.cultura.missao;
    case 'desenho':
      return state.cargos.length > 0;
    case 'meu_cargo':
      return true;
    case 'meu_desenvolvimento':
      return true;
    case 'colaboradores':
      if (somentePonto) return true; // no modo somente ponto o cadastro não depende de cargo
      return state.cargos.some((c) => c.desenho.aprovado && !c.descontinuado);
    case 'acompanhamento':
      return true;
    case 'ponto':
      return true;
    case 'totem_ponto':
      return true;
    case 'conferencia_ponto':
      return true;
    case 'folgas_ponto':
      return true;
    case 'filiais':
      return true;
    case 'espelho_ponto':
      return true;
    case 'justificativas_ponto':
      return true;
    case 'em_rota':
      return true;
    case 'tablet_ponto':
      return true;
    case 'folha_papel':
      return true;
    case 'rs_talentos':
      return true;
    case 'rs_processo':
      return true;
    case 'rs_agenda':
      return true;
    case 'rs_relatorios':
      return true;
    case 'ciclos':
      return state.colaboradores.length > 0;
    case 'diagnostico':
      return state.ciclos.length > 0;
    case 'inteligencia':
      return true;
    case 'relatorios':
      return true;
    case 'configuracoes':
      return true;
    case 'pagamento':
      return true;
    case 'dashboard_role':
      return true;
    case 'super_admin':
      return true;
    case 'auditoria':
      return true;
    default:
      return true;
  }
}

/* ---------- Render root ---------- */
let _ultimaRotaRenderizada = null;
let _ultimoCicloAtivoRenderizado = undefined;
// BUG CORRIGIDO: o leitor de QR e as câmeras (selfie do ponto, foto do atestado) só eram
// desligados pelos botões da própria tela. Quem abria a câmera e trocava de tela pelo
// menu deixava a câmera LIGADA em segundo plano (luz de "câmera em uso" acesa) até
// recarregar a página. Agora tudo é liberado sempre que a tela muda ou a pessoa sai.
function liberarRecursosDeTela() {
  [
    pararLeitorQr,
    pararCameraSelfie,
    pararCameraAtestado,
    typeof pararCameraTablet === 'function' ? pararCameraTablet : () => {},
  ].forEach((parar) => {
    try {
      parar();
    } catch (e) {
      /* já estava parado */
    }
  });
  _justifCameraAberta = false;
}

function render() {
  const app = document.getElementById('app');
  const mudouDeTela = state.route !== _ultimaRotaRenderizada || state.cicloAtivo !== _ultimoCicloAtivoRenderizado;
  if (mudouDeTela) liberarRecursosDeTela();

  const desenhar = () => {
    // Botão de voltar automático: aparece em todas as telas menos o painel
    // (que é a tela inicial). Volta pra tela anterior, como o do navegador.
    const mostrarVoltar = state.route && state.route !== 'dashboard_role' && state.route !== 'dashboard'; // na tela inicial não há para onde voltar
    const botaoVoltar = mostrarVoltar
      ? `<button class="btn-voltar-global" onclick="voltarTela()" title="Voltar para a tela anterior">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>
          Voltar
        </button>`
      : '';
    // Modo tablet (js/63): sem menu e sem voltar, só a tela do ponto.
    const tablet = typeof modoTabletAtivo === 'function' && modoTabletAtivo();
    app.innerHTML = tablet
      ? `<main class="tablet-main">${renderRoute()}</main>`
      : `
      ${renderSidebar()}
      <main>${botaoVoltar}${renderRoute()}</main>
    `;
    // BUG CORRIGIDO: antes, TODA chamada de render() forçava a rolagem pro
    // topo da página — inclusive ações simples dentro da mesma tela (ex.:
    // marcar uma nota Iniciar/Desenvolver/Alavancar numa avaliação longa),
    // fazendo a pessoa perder a posição e ter que rolar de novo a cada clique.
    // Agora só rola pro topo quando a pessoa realmente muda de tela (rota) ou
    // abre/fecha um ciclo — nunca por causa de uma interação dentro da mesma tela.
    if (mudouDeTela) window.scrollTo(0, 0);
    _ultimaRotaRenderizada = state.route;
    _ultimoCicloAtivoRenderizado = state.cicloAtivo;
    agendarSalvamento();
    aplicarMarcaDagua();
    // Gráficos (Chart.js) precisam ser montados depois do HTML já estar na
    // tela — inicializarGraficosDashboard() sozinha detecta se os canvas
    // existem (só quando estamos no dashboard do Administrador) e não faz
    // nada nas outras telas.
    inicializarGraficosDashboard();
  };

  if (mudouDeTela) {
    // BUG CORRIGIDO: ao trocar de tela para uma página pesada (o Dashboard,
    // com vários cards e gráficos), o navegador podia continuar mostrando
    // pixels da tela antiga por uma fração de segundo enquanto montava a
    // nova — dando um efeito visível de sobreposição/"fantasma" (relatado
    // com vídeo). Limpando a tela primeiro e só desenhando o conteúdo novo
    // no próximo quadro de pintura do navegador, garante que a tela antiga
    // já sumiu antes do conteúdo pesado começar a aparecer.
    app.innerHTML = '';
    requestAnimationFrame(desenhar);
  } else {
    desenhar();
  }
}

function logoEmpresaAtual() {
  return state.configuracoes?.identidadeVisual?.logoUrl || state.empresa?.logotipo || '';
}
// Atualiza o logo/nome do menu lateral na hora, sem precisar de um render()
// completo da página (que apagaria campos ainda não salvos em outros
// formulários abertos ao mesmo tempo). Chamada sempre que o logotipo muda
// (definido ou removido), em qualquer uma das duas telas que o editam.
function atualizarLogoSidebarAoVivo() {
  const img = document.getElementById('sidebar-logo-img');
  const nome = document.getElementById('sidebar-brand-name');
  const sub = document.getElementById('sidebar-brand-sub');
  const logo = logoEmpresaAtual();
  if (img) img.src = logo || `data:image/png;base64,${LOGO_INETRIS_B64}`;
  if (nome) nome.textContent = logo && state.empresa?.nomeFantasia ? state.empresa.nomeFantasia : 'INETRIS';
  if (sub) sub.textContent = logo ? 'Metodologia NORTE' : 'Sistema de Gestão de Pessoas';
}
function compassSVG() {
  const stageIdx = STEPS.findIndex((s) => s.id === state.route);
  const total = STEPS.length || 1;
  const progresso = stageIdx >= 0 ? Math.round(((stageIdx + 1) / total) * 100) : 0;
  const logoEmpresa = logoEmpresaAtual();
  if (logoEmpresa) {
    return `
    <div class="compass-wrap" title="Ciclo NORTE — ${progresso}% navegado">
      <img id="sidebar-logo-img" src="${logoEmpresa}" alt="Logotipo da empresa" style="width:100%;height:100%;object-fit:contain;background:#fff;border-radius:6px;" />
    </div>`;
  }
  return `
  <div class="compass-wrap" title="Ciclo NORTE — ${progresso}% navegado">
    <img id="sidebar-logo-img" src="data:image/png;base64,${LOGO_INETRIS_B64}" alt="Instituto INETRIS" style="width:100%;height:100%;object-fit:contain;" />
  </div>`;
}

let _menuMobileAberto = false;
// Grupos do menu que estão expandidos — por padrão, nenhum (só os nomes
// principais aparecem); o grupo que contém a rota atual abre automático,
// pra pessoa não perder onde está ao navegar.
let _gruposExpandidos = new Set();
let _gruposFechadosManualmente = new Set(); // grupos que o usuário fechou de propósito
function toggleGrupoMenu(nome) {
  // Um grupo aparece aberto quando está em _gruposExpandidos OU contém a rota
  // ativa. Por isso, pra FECHAR um grupo que contém a rota ativa, não basta
  // tirar de _gruposExpandidos — precisamos marcar que foi fechado de
  // propósito. Este toggle decide com base no estado VISÍVEL atual.
  const itensDoGrupo = STEPS.filter((s) => s.group === nome);
  const temRotaAtiva = itensDoGrupo.some((s) => s.id === state.route);
  const estaVisivelmenteAberto = (_gruposExpandidos.has(nome) || temRotaAtiva) && !_gruposFechadosManualmente.has(nome);

  if (estaVisivelmenteAberto) {
    _gruposExpandidos.delete(nome);
    _gruposFechadosManualmente.add(nome);
  } else {
    _gruposExpandidos.add(nome);
    _gruposFechadosManualmente.delete(nome);
  }
  render();
}

function renderSidebar() {
  const roles = [
    { id: 'admin', label: 'Administrador' },
    { id: 'rh', label: 'RH' },
    { id: 'gestor', label: 'Gestor' },
    { id: 'colaborador', label: 'Colaborador' },
  ];
  const podeAlternarPapel = meuPapelReal === 'owner';
  const groups = [...new Set(STEPS.map((s) => s.group))];
  return `
  <aside class="sidebar">
    <div class="brand">
      ${compassSVG()}
      <div>
        <div class="brand-name" id="sidebar-brand-name">${logoEmpresaAtual() && state.empresa?.nomeFantasia ? escaparHtml(state.empresa.nomeFantasia) : 'INETRIS'}</div>
        <div class="brand-sub" id="sidebar-brand-sub">${logoEmpresaAtual() ? 'Metodologia NORTE' : 'Sistema de Gestão de Pessoas'}</div>
      </div>
      ${renderSinoNotificacoes()}
      <button class="menu-hamburguer" onclick="_menuMobileAberto=!_menuMobileAberto; render();" aria-label="Abrir menu">
        ${_menuMobileAberto ? '✕' : '☰'}
      </button>
    </div>

    <div class="sidebar-nav-content ${_menuMobileAberto ? 'aberto' : ''}">
      <div class="role-switcher">
        <div class="role-label">${podeAlternarPapel ? 'Ver como (pré-visualização)' : 'Seu papel'}</div>
        ${
          podeAlternarPapel
            ? `<select class="role-select" onchange="setRole(this.value)">
              ${roles.map((r) => `<option value="${r.id}" ${state.role === r.id ? 'selected' : ''}>${r.label}</option>`).join('')}
            </select>`
            : `<div class="role-btn active" style="cursor:default;"><span class="dot"></span>${roles.find((r) => r.id === state.role)?.label || state.role}</div>`
        }
      </div>

      <nav class="steps">
        ${groups
          .map((g) => {
            const itensDoGrupo = STEPS.filter((s) => s.group === g && !s.oculto);
            const grupoTemRotaAtiva = itensDoGrupo.some((s) => s.id === state.route);
            const expandido = (_gruposExpandidos.has(g) || grupoTemRotaAtiva) && !_gruposFechadosManualmente.has(g);
            return `
          <button class="step-group-label step-group-toggle" onclick="toggleGrupoMenu('${g}')">
            <span class="step-group-chevron ${expandido ? 'aberto' : ''}">▸</span>${g}
          </button>
          ${
            expandido
              ? itensDoGrupo
                  .map((s) => {
                    const unlocked = stepUnlocked(s.id);
                    const idx = STEPS.indexOf(s) + 1;
                    const clickAction = unlocked
                      ? "goto('" + s.id + "')"
                      : "showToast('Complete a etapa anterior primeiro — o NORTE não permite pular passos.')";
                    return `<button class="step-btn ${state.route === s.id ? 'active' : ''} ${unlocked ? '' : 'locked'}"
              onclick="${clickAction}">
              <span class="num">${String(idx).padStart(2, '0')}</span>${s.label}
            </button>`;
                  })
                  .join('')
              : ''
          }
        `;
          })
          .join('')}
      </nav>

      ${typeof renderBotaoInstalarMenu === 'function' ? renderBotaoInstalarMenu() : ''}
      <button class="step-btn" style="margin-top:8px;opacity:.75;" onclick="sair()">
        <span class="num">⏻</span>Sair
      </button>

      <div class="footer-note">
        “Desempenho se mede.<br>Nível se constrói.”<br>
        <span style="opacity:.7">— Metodologia NORTE, Leilane Mendes</span>
      </div>
    </div>
  </aside>`;
}

function setRole(r) {
  state.role = r;
  _menuMobileAberto = false;
  // BUG CORRIGIDO: trocar o "Ver como" só mudava o papel guardado, sem
  // levar pro Dashboard — se a pessoa estivesse em qualquer outra tela
  // (que não depende de state.role pra mudar de aparência), parecia que
  // nada tinha acontecido, mesmo a troca tendo funcionado por baixo dos
  // panos. Agora troca de papel e já mostra o Dashboard desse papel, sem
  // precisar clicar em mais nada.
  state.route = 'dashboard_role';
  render();
}
async function atualizarDadosAoVivo(silencioso) {
  // BUG CORRIGIDO: o sistema carregava os dados uma única vez, no login, e
  // nunca mais buscava atualização — sem sincronização em tempo real entre
  // usuários diferentes. Se o Líder enviasse a avaliação enquanto o RH já
  // estava com a tela aberta, o RH continuava vendo a versão antiga do
  // ciclo (ainda na etapa do Líder) até dar um F5 na página inteira.
  if (!silencioso) showToast('Atualizando dados…');
  try {
    await carregarEstado();
  } catch (erro) {
    console.error('Falha ao atualizar dados', erro);
    if (!silencioso) showToast('Não foi possível atualizar agora. Tente de novo em alguns instantes.');
    return; // não renderiza nem prossegue com dados possivelmente incompletos
  }
  esconderAvisoAtualizacao();
  render();
}
function goto(id) {
  if (!STEPS.find((s) => s.id === id)) {
    showToast('Você não tem acesso a essa área.');
    return;
  }
  // Histórico de navegação: guarda a rota atual antes de sair, pra o botão
  // "voltar" poder retornar pra ela. Ignora se for a mesma rota.
  if (state.route && state.route !== id) {
    _historicoNavegacao.push(state.route);
    if (_historicoNavegacao.length > 50) _historicoNavegacao.shift(); // não cresce infinito
  }
  state.route = id;
  _menuMobileAberto = false;
  // Se a pessoa navegou pra um item, o grupo dele deve aparecer aberto —
  // desfaz um eventual "fechado manualmente" desse grupo.
  const item = STEPS.find((s) => s.id === id);
  if (item) _gruposFechadosManualmente.delete(item.group);
  if (id === 'usuarios') carregarUsuarios();
  if (id === 'colaboradores') carregarUsuarios(); // usado pra detectar inconsistências (ver banner de "desligado mas com login ativo")
  if (id === 'auditoria') carregarUsuarios(); // usado pra resolver nome de quem fez cada evento
  if (id === 'ciclos') atualizarDadosAoVivo(true); // busca o estado mais recente sempre que entra na tela de Ciclos
  render();
}

// Pilha de rotas visitadas, pro botão "voltar" (como o do navegador).
let _historicoNavegacao = [];
function voltarTela() {
  const anterior = _historicoNavegacao.pop();
  if (!anterior) {
    // Sem histórico (ex: entrou direto numa tela): volta pro painel.
    state.route = 'dashboard_role';
  } else {
    state.route = anterior;
  }
  _menuMobileAberto = false;
  render();
}

/* ---------- Usuários & Acesso ---------- */
