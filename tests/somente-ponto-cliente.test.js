// =========================================================================
// Empresa "Somente ponto" (js/60-somente-ponto.js e os ganchos no menu, nas rotas, no painel, na entrada e no Super Admin).
// Roda o código real do sistema num contexto simulado.
// =========================================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { criarContextoBase } = require('./helpers/carregar-arquivos.js');

const raiz = path.join(__dirname, '..');
const ler = (f) => fs.readFileSync(path.join(raiz, f), 'utf8');

const ARQUIVOS = [
  'js/02-core-helpers.js',
  'js/61-jornada-dia.js',
  'js/05-navigation.js',
  'js/06-page-usuarios.js',
  'js/24-page-auditoria.js',
  'js/13-page-colaboradores.js',
  'js/31-page-pagamento.js',
  'js/60-somente-ponto.js',
];
const ESTADO = () => ({
  route: 'dashboard_role',
  role: 'admin',
  empresa: { estado: 'Ativa', faturamento: { plano: 'Essencial' } },
  estrutura: [],
  cultura: {},
  cargos: [],
  colaboradores: [],
  ciclos: [],
  configuracoes: {},
});

// Monta o sistema com os arquivos de verdade. campos: valores dos campos do formulário (id -> valor).
function montar({ somente = true, ponto = true, papel = 'owner', role = 'admin', campos = {}, sbFalso = null } = {}) {
  const ctx = criarContextoBase({});
  const reg = { toasts: [], renders: 0, confirmar: true };
  ctx.document.getElementById = (id) =>
    id in campos ? (typeof campos[id] === 'boolean' ? { checked: campos[id] } : { value: campos[id] }) : null;
  if (sbFalso) ctx.sb = sbFalso;
  vm.runInContext(
    `var somentePonto = ${somente}; var pontoHabilitado = ${ponto}; var souSuperAdmin = false; var meuPapelReal = '${papel}';
     var meuPerfilId = 'perfil-dono'; var empresaIdAtual = 'empresa-1'; var meuEscopoEstendido = false;`,
    ctx
  );
  for (const f of ARQUIVOS) vm.runInContext(ler(f), ctx, { filename: f });
  // simulações DEPOIS de carregar os arquivos reais (eles definem as próprias versões dessas funções)
  Object.assign(ctx, {
    showToast: (m) => reg.toasts.push(m),
    render: () => reg.renders++,
    confirm: () => reg.confirmar,
    registrarAuditoria: () => {},
    pagePonto: () => '<!--tela de bater ponto-->',
    renderCardPontoDashboard: () => '<!--cartao do ponto-->',
    carregarDadosSuperAdmin: async () => {},
  });
  vm.runInContext(
    `Object.assign(state, ${JSON.stringify({ ...ESTADO(), role })});
     _perfisEmpresa = [{ id: 'perfil-ana', nome: 'Ana' }, { id: 'perfil-beto', nome: 'Beto' }];`,
    ctx
  );
  return { ctx, reg, run: (c) => vm.runInContext(c, ctx) };
}
const ids = (m) => JSON.parse(m.run('JSON.stringify(stepsVisiveis().map((s) => s.id))'));

test('o menu da empresa somente ponto mostra só o que serve para o ponto (e o resto volta a aparecer com a chave desligada)', () => {
  assert.deepEqual(ids(montar({ papel: 'owner' })), [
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
    'dashboard_role',
  ]);
  assert.deepEqual(ids(montar({ papel: 'rh' })), [
    'usuarios',
    'colaboradores',
    'ponto',
    'conferencia_ponto',
    'folgas_ponto',
    'filiais',
    'espelho_ponto',
    'justificativas_ponto',
    'em_rota',
    'tablet_ponto',
    'folha_papel',
    'auditoria',
    'central_ajuda',
    'dashboard_role',
  ]);
  assert.deepEqual(ids(montar({ papel: 'colaborador' })), ['ponto', 'central_ajuda', 'dashboard_role']);
  const completo = ids(montar({ somente: false, papel: 'owner' }));
  for (const id of ['cargos', 'desenho', 'ciclos', 'nr1', 'rs', 'clima', 'ponto'])
    assert.ok(completo.includes(id), `sistema completo sem ${id}`);
});

test('sem o ponto ligado, a chave "somente ponto" sozinha não mostra nada de ponto (o banco nem deixa essa combinação)', () => {
  const m = montar({ somente: true, ponto: false });
  assert.ok(!ids(m).some((id) => /ponto/.test(id)));
});

test('no modo somente ponto o cadastro de colaboradores abre sem estrutura, cultura nem cargo; no completo, continua exigindo cargo aprovado', () => {
  assert.equal(montar().run("stepUnlocked('colaboradores')"), true);
  assert.equal(montar({ somente: false }).run("stepUnlocked('colaboradores')"), false);
});

test('as rotas fora do pacote voltam para o painel (link antigo, atalho, botão de outra tela)', () => {
  const m = montar();
  for (const rota of ['cargos', 'ciclos', 'nr1', 'rs', 'meu_desenvolvimento', 'acompanhamento', 'relatorios'])
    assert.equal(m.run(`rotaPermitidaSomentePonto('${rota}')`), false, rota);
  for (const rota of ['ponto', 'colaboradores', 'pagamento', 'dashboard_role', 'super_admin'])
    assert.equal(m.run(`rotaPermitidaSomentePonto('${rota}')`), true, rota);
  const nav = ler('js/07-router-dashboard.js');
  assert.match(
    nav,
    /function renderRoute\(\) \{[\s\S]{0,400}?\n\s*if \(somentePonto && !rotaPermitidaSomentePonto\(state\.route\)\) state\.route = 'dashboard_role';\n\s*switch \(state\.route\)/
  );
  assert.match(
    nav,
    /case 'colaboradores':\s*return somentePonto \? pageColaboradoresPonto\(\) : pageColaboradores\(\);/
  );
  assert.match(nav, /function pageDashboard\(\) \{\s*if \(somentePonto\) return pageDashboardPonto\(\);/);
});

const CAMPOS = (extra = {}) => ({
  pp_nome: 'Maria Souza',
  pp_funcao: 'Auxiliar de produção',
  pp_admissao: '2026-12-01',
  pp_perfil: 'perfil-ana',
  pp_entrada: '07:30',
  pp_saida: '16:30',
  pp_almoco_inicio: '11:30',
  pp_almoco_fim: '12:30',
  pp_tolerancia: '10',
  pp_folga_0: true, // folgas da semana: domingo e sábado (o padrão do formulário)
  pp_folga_6: true,
  ...extra,
});
test('cadastrar pessoa: sem cargo, estrutura nem gestor; com a função escrita, o usuário e a jornada', () => {
  const m = montar({ campos: CAMPOS() });
  m.run('addColaboradorPonto()');
  const [c] = JSON.parse(m.run('JSON.stringify(state.colaboradores)'));
  assert.deepEqual(
    [c.nome, c.funcao, c.cargoId, c.unidadeId, c.setorId, c.gestorPerfilId, c.perfilId, c.admissao],
    ['Maria Souza', 'Auxiliar de produção', null, null, null, null, 'perfil-ana', '2026-12-01']
  );
  assert.deepEqual(c.jornada, {
    entrada: '07:30',
    saida: '16:30',
    almocoInicio: '11:30',
    almocoFim: '12:30',
    toleranciaMin: 10,
    // segunda a sexta no horário informado; sábado em branco = descanso; domingo descanso
    semana: {
      0: null,
      1: { entrada: '07:30', saida: '16:30', almocoInicio: '11:30', almocoFim: '12:30' },
      2: { entrada: '07:30', saida: '16:30', almocoInicio: '11:30', almocoFim: '12:30' },
      3: { entrada: '07:30', saida: '16:30', almocoInicio: '11:30', almocoFim: '12:30' },
      4: { entrada: '07:30', saida: '16:30', almocoInicio: '11:30', almocoFim: '12:30' },
      5: { entrada: '07:30', saida: '16:30', almocoInicio: '11:30', almocoFim: '12:30' },
      6: null,
    },
  });
  assert.equal(c.movimentacoes[0].tipo, 'Cadastro inicial');
  assert.ok(c.criadoEm || c.criadoPor || Object.keys(c).some((k) => /carimbo|criad/i.test(k)), 'carimbo de quem criou');
  assert.match(m.reg.toasts.at(-1), /Ela já pode bater o ponto/);
});

test('cadastrar pessoa sem usuário: o acesso é criado na hora (login automático) e o login aparece uma vez', async () => {
  const pedidos = [];
  const sbFalso = {
    functions: {
      invoke: async (nome, { body }) => {
        pedidos.push([nome, body]);
        return {
          data: { perfilId: 'perfil-novo', login: `${body.login}.x@acesso.norte.interno`, senhaProvisoria: 'Senha123' },
        };
      },
    },
  };
  const m = montar({
    sbFalso,
    campos: CAMPOS({
      pp_perfil: '',
      pp_funcao: '',
      pp_entrada: '',
      pp_saida: '',
      pp_almoco_inicio: '',
      pp_almoco_fim: '',
      pp_tolerancia: '500',
    }),
  });
  let salvou = 0;
  m.ctx.salvarEstado = async () => salvou++;
  await m.run('addColaboradorPonto()');
  const [c] = JSON.parse(m.run('JSON.stringify(state.colaboradores)'));
  assert.deepEqual([c.funcao, c.jornada.entrada, c.jornada.saida, c.jornada.toleranciaMin], ['', '08:00', '17:00', 60]);
  assert.equal(pedidos.length, 1);
  assert.equal(pedidos[0][0], 'acesso-sem-email');
  assert.match(pedidos[0][1].login, /^mariasouza\d{4}$/);
  assert.equal(pedidos[0][1].papel, 'colaborador');
  assert.equal(c.perfilId, 'perfil-novo');
  assert.equal(salvou, 2, 'grava a pessoa antes de criar a conta e de novo com o vínculo');
  assert.equal(m.run('_criarAcessoColabId'), c.id);
  assert.equal(m.run('_resultadoAcessoSemEmail.senhaProvisoria'), 'Senha123');
  assert.equal(
    m.run('_resultadoAcessoSemEmail.colabId'),
    c.id,
    'o cartão com login e senha aparece na linha da pessoa'
  );
  assert.match(m.run('pageColaboradoresPonto()'), /Senha123/);
  assert.match(m.reg.toasts.at(-1), /acesso criado/);
});

test('se o acesso automático falhar, a pessoa fica cadastrada e o motivo aparece', async () => {
  const sbFalso = { functions: { invoke: async () => ({ data: { error: 'Seu plano não permite mais usuários.' } }) } };
  const m = montar({ sbFalso, campos: CAMPOS({ pp_perfil: '' }) });
  m.ctx.salvarEstado = async () => {};
  await m.run('addColaboradorPonto()');
  assert.equal(m.run('state.colaboradores.length'), 1);
  assert.equal(m.run('state.colaboradores[0].perfilId'), null);
  assert.match(m.reg.toasts.at(-1), /acesso não foi criado: Seu plano/);
});

test('dias de folga do cadastro: os marcados viram folga; sábado pode ter horário próprio; pelo menos um dia de trabalho', () => {
  const m = montar({
    campos: CAMPOS({ pp_folga_6: false, pp_folga_3: true, pp_sab_entrada: '08:00', pp_sab_saida: '12:00' }),
  });
  m.run('addColaboradorPonto()');
  const s = JSON.parse(m.run('JSON.stringify(state.colaboradores[0].jornada.semana)'));
  assert.equal(s[0], null);
  assert.equal(s[3], null, 'quarta marcada como folga');
  assert.deepEqual(s[6], { entrada: '08:00', saida: '12:00', almocoInicio: '', almocoFim: '' });
  assert.equal(s[1].saida, '16:30');
  assert.match(m.run('resumoSemana(state.colaboradores[0].jornada)'), /folga Qua, Dom/);
  const sabMesmo = montar({ campos: CAMPOS({ pp_folga_6: false }) });
  sabMesmo.run('addColaboradorPonto()');
  assert.equal(
    JSON.parse(sabMesmo.run('JSON.stringify(state.colaboradores[0].jornada.semana)'))[6].saida,
    '16:30',
    'sábado sem horário próprio usa o mesmo'
  );
  const todos = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [`pp_folga_${d}`, true]));
  const nada = montar({ campos: CAMPOS(todos) });
  nada.run('addColaboradorPonto()');
  assert.equal(nada.run('state.colaboradores.length'), 0);
  assert.match(nada.reg.toasts.at(-1), /pelo menos um dia/);
});

test('o cadastro recusa: sem nome, saída antes da entrada, almoço pela metade ou invertido, usuário já ligado a outra pessoa', () => {
  const casos = [
    [{ pp_nome: '  ' }, /Informe o nome/],
    [{ pp_entrada: '17:00', pp_saida: '08:00' }, /saída tem de ser depois/],
    [{ pp_almoco_fim: '' }, /almoço/],
    [{ pp_almoco_inicio: '13:00', pp_almoco_fim: '12:00' }, /almoço/],
  ];
  for (const [extra, msg] of casos) {
    const m = montar({ campos: CAMPOS(extra) });
    m.run('addColaboradorPonto()');
    assert.equal(m.run('state.colaboradores.length'), 0, JSON.stringify(extra));
    assert.match(m.reg.toasts.at(-1), msg);
  }
  const m = montar({ campos: CAMPOS() });
  m.run("state.colaboradores.push({ id: 'x', nome: 'Outra', perfilId: 'perfil-ana' })");
  m.run('addColaboradorPonto()');
  assert.equal(m.run('state.colaboradores.length'), 1);
  assert.match(m.reg.toasts.at(-1), /já está ligado a outra pessoa/);
});

test('o limite do plano vale também no modo somente ponto (conta só quem está ativo)', () => {
  const m = montar({ campos: CAMPOS() });
  m.run("for (let i = 0; i < 10; i++) state.colaboradores.push({ id: 'c' + i, nome: 'P' + i, inativo: i === 0 })");
  m.run('addColaboradorPonto()');
  assert.equal(m.run('state.colaboradores.length'), 11, 'com um desligado ainda cabe mais um');
  m.run('addColaboradorPonto()');
  assert.equal(m.run('state.colaboradores.length'), 11);
  assert.match(m.reg.toasts.at(-1), /Limite do plano Essencial/);
});

test('a tela de colaboradores do ponto: função, jornada e acesso; sem cargo, unidade ou gestor; nomes escapados', () => {
  const m = montar();
  m.run(`state.colaboradores.push(
    { id: 'a', nome: '<b>Ana</b>', funcao: 'Caixa', perfilId: 'perfil-ana', jornada: { entrada: '08:00', saida: '17:00', almocoInicio: '12:00', almocoFim: '13:00' }, movimentacoes: [] },
    { id: 'b', nome: 'Beto', funcao: '', perfilId: null, jornada: null, inativo: true, movimentacoes: [] })`);
  const h = m.run('pageColaboradoresPonto()');
  assert.ok(h.includes('&lt;b&gt;Ana&lt;/b&gt;') && !h.includes('<b>Ana</b>'));
  for (const t of [
    '<th>Função</th>',
    '<th>Jornada</th>',
    '<th>Acesso</th>',
    'Caixa',
    '08:00–17:00 · almoço 12:00–13:00',
    'Sem jornada',
    'Sem acesso',
    'Desligado',
    '1 de 10 colaboradores ativos no plano Essencial',
  ])
    assert.ok(h.includes(t), t);
  assert.ok(!/<th>(Cargo|Unidade|Gestor)/.test(h), 'sem colunas do ciclo de avaliação');
  assert.ok(h.includes('addColaboradorPonto()') && h.includes('Criar acesso sem e-mail'));
  assert.ok(!h.includes('<option value="perfil-ana">'), 'o usuário já ligado não aparece para outra pessoa');
  assert.ok(h.includes('<option value="perfil-beto">Beto</option>'));
});

test('editar a função registra no histórico', () => {
  const m = montar({ campos: { pf_funcao_a: 'Líder de turno' } });
  m.run("state.colaboradores.push({ id: 'a', nome: 'Ana', funcao: 'Caixa', movimentacoes: [] })");
  m.run("salvarFuncaoPonto('a')");
  const [c] = JSON.parse(m.run('JSON.stringify(state.colaboradores)'));
  assert.equal(c.funcao, 'Líder de turno');
  assert.equal(c.movimentacoes.at(-1).detalhes, 'Função: "Caixa" para "Líder de turno"');
});

test('o painel: Administrador vê os primeiros passos do ponto (com o próximo em dourado) e o resumo; colaborador e líder já abrem no bater ponto', () => {
  const m = montar();
  const vazio = m.run('pageDashboardPonto()');
  assert.ok(vazio.includes('Ponto da empresa') && vazio.includes('Primeiros passos') && vazio.includes('0 de 3'));
  assert.equal((vazio.match(/class="passo-proximo"/g) || []).length, 1);
  assert.ok(
    vazio.includes('Cadastre as pessoas que batem ponto') &&
      vazio.includes('<!--cartao do ponto-->') &&
      vazio.includes('Abrir o totem')
  );
  m.run(
    "state.colaboradores.push({ id: 'a', nome: 'Ana', perfilId: 'p', jornada: { entrada: '08:00', saida: '17:00' } })"
  );
  assert.ok(!m.run('pageDashboardPonto()').includes('Primeiros passos'), 'tudo feito: os passos somem');
  assert.ok(
    !montar({ papel: 'rh', role: 'rh' }).run('pageDashboardPonto()').includes('Abrir o totem'),
    'o totem é só do Administrador'
  );
  for (const [papel, role] of [
    ['colaborador', 'colaborador'],
    ['lider', 'gestor'],
  ])
    assert.equal(montar({ papel, role }).run('pageDashboardPonto()'), '<!--tela de bater ponto-->', papel);
});

test('na entrada, a chave é lida num pedido À PARTE e tolerante: coluna ainda inexistente ou erro não travam ninguém', async () => {
  const sbCom = (resp) => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => resp }) }) }) });
  const caso = async (resp, ponto = true) => {
    const m = montar({ somente: false, ponto, sbFalso: typeof resp === 'function' ? { from: resp } : sbCom(resp) });
    await m.run("carregarSomentePonto('empresa-1')");
    return m.run('somentePonto');
  };
  assert.equal(await caso({ data: { somente_ponto: true }, error: null }), true);
  assert.equal(await caso({ data: { somente_ponto: false }, error: null }), false);
  assert.equal(await caso({ data: null, error: { message: 'column empresas.somente_ponto does not exist' } }), false);
  assert.equal(
    await caso(() => {
      throw new Error('rede');
    }),
    false
  );
  assert.equal(
    await caso({ data: { somente_ponto: true }, error: null }, false),
    false,
    'sem o ponto ligado, nem consulta'
  );
  const auth = ler('js/19-auth.js');
  assert.ok(
    /\.select\('acesso_suspenso, ponto_habilitado, trial_ate, is_pagante'\)/.test(auth),
    'o pedido principal da entrada não mudou'
  );
  assert.match(
    auth,
    /pontoHabilitado = !!empresaCheck\?\.ponto_habilitado;\s*\/\/[^\n]*\n\s*await carregarSomentePonto\(empresaIdAtual\);/
  );
});

test('Super Admin: liga (junto com o ponto) e desliga; cancelar não muda nada; sem o SQL 48 o botão nem aparece', async () => {
  const updates = [];
  const sbFalso = {
    from: () => ({
      update: (mudanca) => ({ eq: async (_c, id) => (updates.push([id, mudanca]), { error: null }) }),
      select: async () => ({
        data: [
          { id: 'e1', somente_ponto: true, ponto_habilitado: true },
          { id: 'e2', somente_ponto: false, ponto_habilitado: false },
        ],
        error: null,
      }),
    }),
  };
  const m = montar({ sbFalso });
  await m.run("alternarSomentePonto('e2', 'Padaria', true)");
  await m.run("alternarSomentePonto('e1', 'Loja', false)");
  assert.deepEqual(JSON.parse(JSON.stringify(updates)), [
    ['e2', { somente_ponto: true, ponto_habilitado: true }],
    ['e1', { somente_ponto: false }],
  ]);
  m.reg.confirmar = false;
  await m.run("alternarSomentePonto('e1', 'Loja', true)");
  assert.equal(updates.length, 2, 'cancelou: nada mudou');
  await m.run('carregarSomentePontoSuperAdmin()');
  assert.ok(m.run("seloSomentePonto('e1')").includes('Somente ponto') && m.run("seloSomentePonto('e2')") === '');
  assert.ok(m.run("botaoSomentePonto('e1', 'Loja')").includes('Liberar sistema completo'));
  assert.ok(
    m.run("botaoSomentePonto('e2', 'Pa\\'daria')").includes("alternarSomentePonto('e2','Pa\\&#39;daria', true)"),
    'nome escapado no clique, como no resto do Super Admin'
  );
  const semSql = montar({
    sbFalso: { from: () => ({ select: async () => ({ data: null, error: { message: 'column does not exist' } }) }) },
  });
  await semSql.run('carregarSomentePontoSuperAdmin()');
  assert.equal(semSql.run("botaoSomentePonto('e1', 'Loja')"), '');
  const sa = ler('js/23-page-super-admin.js');
  assert.ok(
    sa.includes(".select('id, nome_fantasia, cnpj, acesso_suspenso, suspensa_em, created_at, trial_ate, is_pagante')"),
    'a lista principal não depende da coluna nova'
  );
});

test('o módulo é carregado pelo app e os textos não falam a língua do sistema', () => {
  assert.ok(ler('app.html').includes('<script src="js/60-somente-ponto.js'));
  const src = ler('js/60-somente-ponto.js');
  assert.ok(!/\(s\)|PRD|Etapa \d/.test(src));
});

// ---------------- v0.142.2: a pessoa ficava "Sem acesso" ----------------
test('BUG: se a lista é recarregada enquanto a conta é criada, o vínculo vai para a pessoa da lista nova', async () => {
  let m;
  const sbFalso = {
    functions: {
      invoke: async () => {
        // enquanto a conta é criada, a lista é trocada por cópias (recarga / combinação com o servidor)
        m.run('state.colaboradores = JSON.parse(JSON.stringify(state.colaboradores))');
        return { data: { perfilId: 'perfil-novo', login: 'x', senhaProvisoria: 'S' } };
      },
    },
  };
  m = montar({ sbFalso, campos: CAMPOS({ pp_perfil: '' }) });
  m.ctx.salvarEstado = async () => {};
  await m.run('addColaboradorPonto()');
  assert.equal(m.run('state.colaboradores[0].perfilId'), 'perfil-novo');
  assert.doesNotMatch(m.run('pageColaboradoresPonto()'), /Sem acesso/);
});

test('login repetido (resposta 409 da função): lê o motivo no corpo e tenta outro login', async () => {
  const logins = [];
  const sbFalso = {
    functions: {
      invoke: async (_n, { body }) => {
        logins.push(body.login);
        if (logins.length === 1)
          return {
            data: null,
            error: { context: { json: async () => ({ error: 'Esse login já está em uso. Escolha outro.' }) } },
          };
        return { data: { perfilId: 'perfil-2', login: 'y', senhaProvisoria: 'S2' } };
      },
    },
  };
  const m = montar({ sbFalso, campos: CAMPOS({ pp_perfil: '' }) });
  m.ctx.salvarEstado = async () => {};
  await m.run('addColaboradorPonto()');
  assert.equal(logins.length, 2);
  assert.equal(m.run('state.colaboradores[0].perfilId'), 'perfil-2');
});

test('outro erro da função: o motivo verdadeiro aparece (não "non-2xx")', async () => {
  const sbFalso = {
    functions: {
      invoke: async () => ({
        data: null,
        error: {
          message: 'Edge Function returned a non-2xx status code',
          context: { json: async () => ({ error: 'Apenas Administrador ou RH podem criar acesso sem e-mail.' }) },
        },
      }),
    },
  };
  const m = montar({ sbFalso, campos: CAMPOS({ pp_perfil: '' }) });
  m.ctx.salvarEstado = async () => {};
  await m.run('addColaboradorPonto()');
  assert.match(m.reg.toasts.at(-1), /Apenas Administrador ou RH/);
  assert.match(m.reg.toasts.at(-1), /Criar acesso/);
});

test('quem está "Sem acesso" ganha o botão Criar acesso; um clique cria e mostra login e senha', async () => {
  const sbFalso = {
    functions: {
      invoke: async () => ({
        data: { perfilId: 'perfil-z', login: 'zeca1234.x@acesso.norte.interno', senhaProvisoria: 'Zz123' },
      }),
    },
  };
  const m = montar({ sbFalso });
  m.ctx.salvarEstado = async () => {};
  m.run("state.colaboradores.push({ id: 'c1', nome: 'Zeca Lima', jornada: {} })");
  const antes = m.run('pageColaboradoresPonto()');
  assert.match(antes, /criarAcessoAutomaticoDaPessoa\('c1'\)/);
  assert.match(antes, /1 pessoa está sem acesso/);
  await m.run("criarAcessoAutomaticoDaPessoa('c1')");
  assert.equal(m.run('state.colaboradores[0].perfilId'), 'perfil-z');
  const depois = m.run('pageColaboradoresPonto()');
  assert.match(depois, /Zz123/);
  assert.doesNotMatch(depois, /está sem acesso/);
});

test('"Criar o acesso de todas": cria para cada ativo sem acesso, pula desligados e lista login e senha (e os erros)', async () => {
  let n = 0;
  const sbFalso = {
    functions: {
      invoke: async (_f, { body }) =>
        body.nome === 'Caio Erro'
          ? { data: { error: 'Seu plano não permite mais usuários.' } }
          : {
              data: {
                perfilId: `perfil-${++n}`,
                login: `${body.login}.x@acesso.norte.interno`,
                senhaProvisoria: `Senha${n}`,
              },
            },
    },
  };
  const m = montar({ sbFalso });
  m.ctx.salvarEstado = async () => {};
  m.run(`state.colaboradores.push(
    { id: 'a', nome: 'Ana Souza', jornada: {} },
    { id: 'b', nome: 'Bia Reis', jornada: {}, perfilId: 'ja-tem' },
    { id: 'c', nome: 'Caio Erro', jornada: {} },
    { id: 'd', nome: 'Davi Fora', jornada: {}, inativo: true },
    { id: 'e', nome: 'Edu Melo', jornada: {} })`);
  await m.run('criarAcessoDeTodosSemAcesso()');
  const p = JSON.parse(m.run('JSON.stringify(state.colaboradores.map((c) => [c.id, c.perfilId || null]))'));
  assert.deepEqual(p, [
    ['a', 'perfil-1'],
    ['b', 'ja-tem'],
    ['c', null],
    ['d', null],
    ['e', 'perfil-2'],
  ]);
  const html = m.run('pageColaboradoresPonto()');
  assert.match(html, /Acessos criados/);
  assert.match(html, /Senha1/);
  assert.match(html, /Senha2/);
  assert.match(html, /Não criado: Seu plano/);
  m.reg.confirmar = false;
  m.run("state.colaboradores.find((c) => c.id === 'c').perfilId = null");
  await m.run('criarAcessoDeTodosSemAcesso()');
  assert.equal(n, 2, 'sem confirmar, não cria nada');
});

test('v0.142.3: Filiais, Espelho, Justificativas e Motoristas em rota saem do menu e ficam só no tablet', () => {
  const m = montar({ papel: 'owner' });
  const doMenu = JSON.parse(m.run('JSON.stringify(stepsVisiveis().filter((s) => !s.oculto).map((s) => s.id))'));
  for (const id of ['filiais', 'espelho_ponto', 'justificativas_ponto', 'em_rota']) assert.ok(!doMenu.includes(id), id);
  for (const id of ['colaboradores', 'ponto', 'tablet_ponto', 'conferencia_ponto', 'folgas_ponto'])
    assert.ok(doMenu.includes(id), id);
  const menu = m.run(
    "var STEPS = stepsVisiveis(); var LOGO_INETRIS_B64 = ''; var renderSinoNotificacoes = () => ''; _gruposExpandidos.add('Pessoas'); _gruposExpandidos.add('Fundação'); renderSidebar()"
  );
  for (const r of ['Filiais', 'Espelho de ponto', 'Motoristas em rota', '>Justificativas<'])
    assert.ok(!menu.includes(r), r);
  assert.match(menu, /Tablet de ponto/);
});
