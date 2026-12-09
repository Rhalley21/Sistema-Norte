// =========================================================================
// Jornada do dia (v0.137.0): sábado com horário próprio, folga por pessoa e feriados da empresa.
// Testa a regra (js/61), a MESMA regra no servidor (supabase/functions/ponto: banco de horas), a análise do dia
// (js/29), a folha em papel (js/42), o formulário da jornada (js/13), o cadastro do modo somente ponto (js/60) e a
// tela de folgas e feriados (js/62).
// =========================================================================
process.env.TZ = 'America/Sao_Paulo';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const nodeModule = require('node:module');
const { carregarArquivos, criarContextoBase } = require('./helpers/carregar-arquivos.js');

const raiz = path.join(__dirname, '..');
const ler = (f) => fs.readFileSync(path.join(raiz, f), 'utf8');
const plano = (x) => JSON.parse(JSON.stringify(x));
const semTs =
  typeof nodeModule.stripTypeScriptTypes === 'function' ? {} : { skip: 'Node sem stripTypeScriptTypes (Node 22.13+)' };

const cli = carregarArquivos(['js/02-core-helpers.js', 'js/61-jornada-dia.js']);
const run = (c, code) => plano(vm.runInContext(code, c));
const jd = (j, dia, escala = null, perfil = null) =>
  run(cli, `jornadaDoDia(${JSON.stringify(j)}, '${dia}', ${JSON.stringify(escala)}, ${JSON.stringify(perfil)})`);

const U = { entrada: '08:00', saida: '17:00', almocoInicio: '12:00', almocoFim: '13:00' };
const SAB = { entrada: '08:00', saida: '12:00', almocoInicio: '', almocoFim: '' };
const SEMANA = { 0: null, 1: U, 2: U, 3: U, 4: U, 5: U, 6: SAB };
const J_SEMANA = { ...U, toleranciaMin: 10, semana: SEMANA };
const J_ANTIGA = { ...U, toleranciaMin: 5 }; // cadastro de antes da v0.137.0: horário único
const ESCALA = {
  feriados: [{ id: 'f1', data: '2026-12-25', nome: 'Natal' }],
  folgas: [{ id: 'g1', perfilId: 'ana', data: '2026-12-07', motivo: 'Compensação' }],
};
// dezembro/2026: 05 = sábado, 06 = domingo, 07 = segunda, 25 = sexta

// ---------------- a regra ----------------
test('cadastro antigo (sem semana): vale o horário único em TODOS os dias, como sempre foi', () => {
  for (const dia of ['2026-12-05', '2026-12-06', '2026-12-07'])
    assert.deepEqual(jd(J_ANTIGA, dia), { trabalha: true, motivo: 'normal', ...U, toleranciaMin: 5 }, dia);
  assert.equal(jd(null, '2026-12-07'), null, 'sem jornada continua sem jornada');
});

test('semana: o sábado tem horário próprio e o domingo é descanso', () => {
  assert.deepEqual(jd(J_SEMANA, '2026-12-05'), { trabalha: true, motivo: 'normal', ...SAB, toleranciaMin: 10 });
  assert.deepEqual(jd(J_SEMANA, '2026-12-06'), { trabalha: false, motivo: 'descanso', toleranciaMin: 10 });
  assert.equal(jd(J_SEMANA, '2026-12-07').saida, '17:00');
  const semSabado = { ...J_SEMANA, semana: { ...SEMANA, 6: null } };
  assert.equal(jd(semSabado, '2026-12-05').trabalha, false);
  const sabIncompleto = { ...J_SEMANA, semana: { ...SEMANA, 6: { entrada: '08:00', saida: '' } } };
  assert.equal(jd(sabIncompleto, '2026-12-05').trabalha, false, 'dia sem saída não conta como dia de trabalho');
});

test('feriado vale para todo mundo e passa na frente de tudo; folga vale só para a pessoa', () => {
  assert.deepEqual(jd(J_SEMANA, '2026-12-25', ESCALA, 'beto'), {
    trabalha: false,
    motivo: 'feriado',
    toleranciaMin: 10,
    nomeFeriado: 'Natal',
  });
  assert.equal(jd(J_ANTIGA, '2026-12-25', ESCALA, null).motivo, 'feriado', 'feriado vale até para o cadastro antigo');
  assert.deepEqual(jd(J_SEMANA, '2026-12-07', ESCALA, 'ana'), {
    trabalha: false,
    motivo: 'folga',
    toleranciaMin: 10,
    motivoFolga: 'Compensação',
  });
  assert.equal(jd(J_SEMANA, '2026-12-07', ESCALA, 'beto').trabalha, true, 'a folga da Ana não é folga do Beto');
  assert.equal(jd(J_SEMANA, '2026-12-07', ESCALA, null).trabalha, true, 'sem pessoa, nenhuma folga se aplica');
  assert.equal(run(cli, `textoFolga(${JSON.stringify(jd(J_SEMANA, '2026-12-25', ESCALA))})`), 'Feriado: Natal');
});

test('feriados nacionais: datas fixas, 20 de novembro e a Sexta-feira Santa calculada pela Páscoa', () => {
  const f = run(cli, 'feriadosNacionais(2026)');
  assert.equal(f.length, 10);
  const datas = f.map((x) => x.data);
  for (const d of [
    '2026-01-01',
    '2026-04-21',
    '2026-05-01',
    '2026-09-07',
    '2026-10-12',
    '2026-11-02',
    '2026-11-15',
    '2026-11-20',
    '2026-12-25',
  ])
    assert.ok(datas.includes(d), d);
  assert.ok(datas.includes('2026-04-03'), 'Sexta-feira Santa de 2026');
  assert.ok(run(cli, 'feriadosNacionais(2025)').some((x) => x.data === '2025-04-18'));
  assert.ok(run(cli, 'feriadosNacionais(2027)').some((x) => x.data === '2027-03-26'));
  assert.ok(run(cli, 'feriadosNacionais(2028)').some((x) => x.data === '2028-04-14'));
  assert.deepEqual(datas, [...datas].sort(), 'em ordem de data');
  assert.ok(!f.some((x) => /carnaval|corpus/i.test(x.nome)), 'ponto facultativo fica de fora');
});

test('resumo da semana para as listas', () => {
  assert.equal(
    run(cli, `resumoSemana(${JSON.stringify(J_SEMANA)})`),
    'Seg–Sex 08:00–17:00 · Sáb 08:00–12:00 · folga Dom'
  );
  assert.equal(run(cli, `resumoSemana(${JSON.stringify(J_ANTIGA)})`), '08:00–17:00 · almoço 12:00–13:00');
  const alternada = { ...U, semana: { 0: null, 1: U, 2: null, 3: U, 4: null, 5: null, 6: null } };
  assert.equal(
    run(cli, `resumoSemana(${JSON.stringify(alternada)})`),
    'Seg 08:00–17:00 · Qua 08:00–17:00 · folga Ter, Qui, Sex, Sáb, Dom'
  );
  assert.deepEqual(run(cli, `semanaPadrao(${JSON.stringify(U)}, null)`)[6], null);
  assert.deepEqual(run(cli, `semanaPadrao(${JSON.stringify(U)}, { entrada: '08:00', saida: '12:00' })`)[6], SAB);
});

// ---------------- o servidor: a mesma regra e o banco de horas ----------------
function carregarServidor() {
  const origem = ler('supabase/functions/ponto/index.ts');
  const trecho = (a, b) => {
    const i = origem.indexOf(a);
    const f = origem.indexOf(b, i);
    assert.ok(i > 0 && f > i, `não achei o bloco "${a}" na função ponto`);
    return origem.slice(i, f);
  };
  const ctx = vm.createContext({ Date, Math, Number, String, Array, Set, Object });
  vm.runInContext(
    nodeModule.stripTypeScriptTypes(
      trecho('// ---- Fuso horário (Brasil)', '// ---- fim: fuso horário') +
        trecho('// ---- Jornada do dia', '// Texto digitado por usuários')
    ),
    ctx
  );
  return ctx;
}

test(
  'servidor e navegador decidem IGUAL a jornada de cada dia (o banco de horas não pode discordar da tela)',
  semTs,
  () => {
    const srv = carregarServidor();
    const casos = [];
    for (const j of [J_SEMANA, J_ANTIGA, { ...J_SEMANA, semana: { ...SEMANA, 6: null } }, null])
      for (let d = 1; d <= 31; d++)
        for (const perfil of ['ana', 'beto', null]) casos.push([j, `2026-12-${String(d).padStart(2, '0')}`, perfil]);
    for (const [j, dia, perfil] of casos)
      assert.deepEqual(
        plano(srv.jornadaDoDia(j, dia, ESCALA, perfil)),
        jd(j, dia, ESCALA, perfil),
        `${dia} ${perfil} ${j ? 'com jornada' : 'sem'}`
      );
  }
);

const bat = (c, dia, hhmm, tipo) => {
  const [h, m] = hhmm.split(':').map(Number);
  return { tipo, registrado_em: c.localParaUtc(dia, h, m).toISOString() };
};

test(
  'banco de horas: sábado contra o horário do sábado; domingo, folga e feriado trabalhados viram hora extra',
  semTs,
  () => {
    const s = carregarServidor();
    const saldo = (regs, perfil = 'ana', escala = ESCALA, j = J_SEMANA) =>
      s.calcularSaldoBancoHoras(regs, j, new Set(), escala, perfil);
    // sábado 08:25–12:00: 15 min de atraso depois da tolerância de 10 (antes da v0.137.0 o sábado nem tinha horário: a
    // saída 12:00 contra 17:00 não descontava, mas o "horário único" fazia o sábado parecer um dia de 08–17)
    assert.equal(saldo([bat(s, '2026-12-05', '08:25', 'entrada'), bat(s, '2026-12-05', '12:00', 'saida')]), -15);
    // sábado 08:00–13:30: 90 min de extra depois do horário do sábado (12:00) e da tolerância
    assert.equal(saldo([bat(s, '2026-12-05', '08:00', 'entrada'), bat(s, '2026-12-05', '13:30', 'saida')]), 80);
    // domingo trabalhado 09:00–11:00: 120 min de extra e nada de atraso
    assert.equal(saldo([bat(s, '2026-12-06', '09:00', 'entrada'), bat(s, '2026-12-06', '11:00', 'saida')]), 120);
    // feriado trabalhado 08:00–12:00: 240 min de extra
    assert.equal(
      saldo([bat(s, '2026-12-25', '08:00', 'entrada'), bat(s, '2026-12-25', '12:00', 'saida')], 'beto'),
      240
    );
    // folga da Ana trabalhada 10:00–11:00: 60 de extra; o mesmo dia para o Beto é dia normal (2h de atraso, saída cedo não conta)
    const seg = [bat(s, '2026-12-07', '10:00', 'entrada'), bat(s, '2026-12-07', '11:00', 'saida')];
    assert.equal(saldo(seg, 'ana'), 60);
    assert.equal(saldo(seg, 'beto'), -110);
    // dia abonado continua fora
    assert.equal(s.calcularSaldoBancoHoras(seg, J_SEMANA, new Set(['2026-12-07']), ESCALA, 'beto'), 0);
    // cadastro antigo e sem escala: exatamente como antes
    assert.equal(
      s.calcularSaldoBancoHoras(
        [bat(s, '2026-12-07', '08:20', 'entrada'), bat(s, '2026-12-07', '17:00', 'saida')],
        J_ANTIGA,
        new Set()
      ),
      -15
    );
  }
);

test('servidor: o banco de horas recebe as folgas e feriados da empresa (payload.pontoEscala) e a pessoa', () => {
  const origem = ler('supabase/functions/ponto/index.ts');
  assert.match(
    origem,
    /calcularSaldoBancoHoras\(\s*registros \|\| \[\],\s*jornada,\s*diasAbonados,\s*dadosRow\?\.payload\?\.pontoEscala \|\| null,\s*alvoPerfil\s*\)/
  );
});

// ---------------- a análise do dia (js/29) ----------------
const p29 = carregarArquivos(['js/02-core-helpers.js', 'js/61-jornada-dia.js', 'js/29-page-ponto.js']);
const local = (dia, hhmm, tipo) => ({ tipo, registrado_em: new Date(`${dia}T${hhmm}:00-03:00`).toISOString() });

test('análise do dia: em folga/feriado/descanso não há atraso nem saída antecipada, e tudo vira extra', () => {
  const regs = [local('2026-12-25', '09:00', 'entrada'), local('2026-12-25', '11:30', 'saida')];
  const a = run(
    p29,
    `analisarDiaVsJornada(${JSON.stringify(regs)}, jornadaDoDia(${JSON.stringify(J_SEMANA)}, '2026-12-25', ${JSON.stringify(ESCALA)}, 'ana'), false)`
  );
  assert.deepEqual([a.atrasoMin, a.saidaAntecipadaMin, a.extraMin, a.folga], [0, 0, 150, 'feriado']);
  // sábado normal: atraso contra 08:00 e saída antecipada contra 12:00
  const sab = [local('2026-12-05', '08:30', 'entrada'), local('2026-12-05', '11:00', 'saida')];
  const b = run(
    p29,
    `analisarDiaVsJornada(${JSON.stringify(sab)}, jornadaDoDia(${JSON.stringify(J_SEMANA)}, '2026-12-05', null, 'ana'), false)`
  );
  assert.equal(b.atrasoMin, 20);
  assert.ok(b.saidaAntecipadaMin >= 50, 'saiu antes do horário do sábado');
});

test('os cálculos da tela usam a jornada DAQUELE dia (bater ponto, painel, relatório, folha)', () => {
  assert.match(ler('js/29-page-ponto.js'), /const jornada = minhaJornadaDoDia\(hojeChave\)/);
  assert.match(
    ler('js/29-page-ponto.js'),
    /minutosLiquidosDia\(doDia, jornadaDoDia\(jornada, chave, state\.pontoEscala, meuPerfilId\)\)/
  );
  assert.match(
    ler('js/33-dashboard-ponto.js'),
    /analisarDiaVsJornada\(porDia\[dia\], jornadaDoDia\(jornada, dia, state\.pontoEscala, perfilId\)\)/
  );
  assert.match(
    ler('js/20-page-relatorios.js'),
    /const jornadaDia = jornadaDoDia\(jornada, ch, state\.pontoEscala, perfilId\)/
  );
  assert.equal(
    (ler('js/42-page-folha-papel.js').match(/state\.pontoEscala,\s*folhaPerfilDe\(f\.colaborador_id\)\s*\)/g) || [])
      .length,
    5
  );
});

// ---------------- folha em papel (js/42) ----------------
test('folha em papel: sábado com horário cobra o sábado; domingo e feriado não são "sem marcação"; feriado trabalhado é extra', () => {
  const c = carregarArquivos(['js/61-jornada-dia.js', 'js/42-page-folha-papel.js']);
  const dias = [
    { dia: 5, marcacoes: ['08:20', '12:00'] }, // sábado: 10 min de atraso depois da tolerância
    { dia: 25, marcacoes: ['08:00', '12:00'] }, // Natal trabalhado
  ];
  const r = run(
    c,
    `folhaResumo(${JSON.stringify(dias)}, ${JSON.stringify(J_SEMANA)}, '2026-12', ${JSON.stringify(ESCALA)}, 'ana')`
  );
  assert.equal(r.atrasoMin, 10);
  assert.equal(r.extraMin, 240);
  assert.ok(r.semRegistro.includes(12), 'sábado 12 tem horário e ficou sem marcação');
  assert.ok(!r.semRegistro.includes(6) && !r.semRegistro.includes(13), 'domingo é descanso');
  assert.ok(!r.semRegistro.includes(7), 'segunda 07 é folga da Ana');
  // cadastro antigo, sem escala: segunda a sexta, como antes
  const antigo = run(c, `folhaResumo([], ${JSON.stringify(J_ANTIGA)}, '2026-12')`);
  assert.ok(!antigo.semRegistro.includes(5) && antigo.semRegistro.includes(7) && antigo.semRegistro.includes(25));
});

// ---------------- formulário da jornada (js/13) ----------------
function montarForm(campos) {
  const ctx = criarContextoBase({});
  for (const f of ['js/02-core-helpers.js', 'js/61-jornada-dia.js', 'js/13-page-colaboradores.js'])
    vm.runInContext(ler(f), ctx, { filename: f });
  const toasts = [];
  Object.assign(ctx, { showToast: (m) => toasts.push(m), render: () => {}, registrarAuditoria: () => {} });
  ctx.document.getElementById = (id) =>
    id in campos ? (typeof campos[id] === 'boolean' ? { checked: campos[id] } : { value: campos[id] }) : null;
  vm.runInContext(
    `Object.assign(state, { colaboradores: [{ id: 'c1', nome: 'Ana', jornada: ${JSON.stringify(J_ANTIGA)} }] })`,
    ctx
  );
  return { ctx, toasts };
}
const camposSemana = (mudar = {}) => {
  const c = { jor_tol_c1: '10' };
  for (const d of [1, 2, 3, 4, 5])
    Object.assign(c, {
      [`jor_trab_${d}_c1`]: true,
      [`jor_ent_${d}_c1`]: '08:00',
      [`jor_sai_${d}_c1`]: '17:00',
      [`jor_ai_${d}_c1`]: '12:00',
      [`jor_af_${d}_c1`]: '13:00',
    });
  Object.assign(c, {
    jor_trab_6_c1: true,
    jor_ent_6_c1: '08:00',
    jor_sai_6_c1: '12:00',
    jor_ai_6_c1: '',
    jor_af_6_c1: '',
    jor_trab_0_c1: false,
  });
  return { ...c, ...mudar };
};

test('formulário: salva a semana com sábado, e os campos "de cima" ficam com o primeiro dia (quem lê o horário único segue certo)', () => {
  const { ctx, toasts } = montarForm(camposSemana());
  vm.runInContext("salvarJornada('c1')", ctx);
  const j = run(ctx, 'state.colaboradores[0].jornada');
  assert.deepEqual(j.semana, SEMANA);
  assert.deepEqual(
    [j.entrada, j.saida, j.almocoInicio, j.almocoFim, j.toleranciaMin],
    ['08:00', '17:00', '12:00', '13:00', 10]
  );
  assert.match(toasts.at(-1), /Jornada atualizada/);
});

test('formulário: recusa saída antes da entrada, almoço pela metade ou fora do horário, e semana sem nenhum dia', () => {
  const casos = [
    [{ jor_sai_6_c1: '07:00' }, /Sábado: a saída tem de ser depois/],
    [{ jor_ent_3_c1: '' }, /Quarta: informe a entrada e a saída/],
    [{ jor_af_2_c1: '' }, /Terça: preencha o início e o fim do almoço/],
    [{ jor_ai_1_c1: '18:00', jor_af_1_c1: '19:00' }, /Segunda: o almoço tem de ficar dentro/],
    [Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [`jor_trab_${d}_c1`, false])), /pelo menos um dia/],
  ];
  for (const [mudar, erro] of casos) {
    const { ctx, toasts } = montarForm(camposSemana(mudar));
    vm.runInContext("salvarJornada('c1')", ctx);
    assert.match(toasts.at(-1), erro);
    assert.deepEqual(run(ctx, 'state.colaboradores[0].jornada'), J_ANTIGA, 'nada muda quando o formulário está errado');
  }
});

test('formulário: quem tinha horário único aparece com segunda a sexta marcados e o fim de semana desmarcado', () => {
  const { ctx } = montarForm({});
  const html = vm.runInContext('renderFormJornada(state.colaboradores[0])', ctx);
  assert.match(html, /id="jor_trab_1_c1" checked/);
  assert.match(html, /id="jor_trab_5_c1" checked/);
  assert.match(html, /id="jor_trab_6_c1" >/);
  assert.match(html, /id="jor_trab_0_c1" >/);
  assert.match(html, /Copiar segunda para terça a sexta/);
});

// ---------------- cadastro do modo somente ponto (js/60) ----------------
test('somente ponto: o cadastro aceita o sábado e recusa sábado pela metade', () => {
  const montar = (campos) => {
    const ctx = criarContextoBase({});
    vm.runInContext(
      "var somentePonto = true; var pontoHabilitado = true; var meuPapelReal = 'owner'; var meuPerfilId = 'p'; var empresaIdAtual = 'e';",
      ctx
    );
    for (const f of [
      'js/02-core-helpers.js',
      'js/61-jornada-dia.js',
      'js/05-navigation.js',
      'js/06-page-usuarios.js',
      'js/24-page-auditoria.js',
      'js/13-page-colaboradores.js',
      'js/31-page-pagamento.js',
      'js/60-somente-ponto.js',
    ])
      vm.runInContext(ler(f), ctx, { filename: f });
    const toasts = [];
    Object.assign(ctx, { showToast: (m) => toasts.push(m), render: () => {}, registrarAuditoria: () => {} });
    ctx.document.getElementById = (id) =>
      id in campos ? (typeof campos[id] === 'boolean' ? { checked: campos[id] } : { value: campos[id] }) : null;
    vm.runInContext(
      "Object.assign(state, { empresa: { estado: 'Ativa', faturamento: { plano: 'Essencial' } }, colaboradores: [], configuracoes: {} }); _perfisEmpresa = [];",
      ctx
    );
    return { ctx, toasts };
  };
  const base = {
    pp_nome: 'Carla',
    pp_funcao: 'Caixa',
    pp_admissao: '2026-12-01',
    pp_entrada: '09:00',
    pp_saida: '18:00',
    pp_almoco_inicio: '',
    pp_almoco_fim: '',
    pp_tolerancia: '5',
    pp_perfil: 'p-carla',
    pp_folga_0: true,
  };
  const ok = montar({ ...base, pp_sab_entrada: '9', pp_sab_saida: '13:00' });
  vm.runInContext('addColaboradorPonto()', ok.ctx);
  const j = run(ok.ctx, 'state.colaboradores[0].jornada');
  assert.deepEqual(j.semana[6], { entrada: '09:00', saida: '13:00', almocoInicio: '', almocoFim: '' });
  assert.equal(j.semana[0], null);
  assert.equal(j.semana[3].saida, '18:00');
  const ruim = montar({ ...base, pp_sab_entrada: '09:00', pp_sab_saida: '' });
  vm.runInContext('addColaboradorPonto()', ruim.ctx);
  assert.equal(run(ruim.ctx, 'state.colaboradores.length'), 0);
  assert.match(ruim.toasts.at(-1), /Sábado/);
  assert.match(
    vm.runInContext('pageColaboradoresPonto()', ok.ctx),
    /Seg–Sex 09:00–18:00 · Sáb 09:00–13:00 · folga Dom/
  );
});

// ---------------- tela de folgas e feriados (js/62) ----------------
function montarFolgas(campos = {}) {
  const ctx = criarContextoBase({});
  vm.runInContext("var empresaIdAtual = 'e1'; var meuPerfilId = 'dono';", ctx);
  for (const f of ['js/02-core-helpers.js', 'js/61-jornada-dia.js', 'js/62-folgas-feriados.js'])
    vm.runInContext(ler(f), ctx, { filename: f });
  const reg = { toasts: [], auditoria: [], confirmar: true };
  Object.assign(ctx, {
    showToast: (m) => reg.toasts.push(m),
    render: () => {},
    confirm: () => reg.confirmar,
    registrarAuditoria: (e, d) => reg.auditoria.push([e, d]),
  });
  ctx.document.getElementById = (id) =>
    id in campos ? (typeof campos[id] === 'boolean' ? { checked: campos[id] } : { value: campos[id] }) : null;
  vm.runInContext(
    `Object.assign(state, { colaboradores: [
      { id: 'c1', nome: 'Ana <b>', perfilId: 'ana' }, { id: 'c2', nome: 'Beto', perfilId: 'beto', inativo: true }, { id: 'c3', nome: 'Sem acesso' } ] });
     delete state.pontoEscala;`,
    ctx
  );
  return { ctx, reg, campos };
}

test('folgas e feriados: adiciona, não duplica, e os nacionais do ano entram de uma vez só', () => {
  const m = montarFolgas({ fer_data: '2026-12-08', fer_nome: 'Aniversário da cidade' });
  vm.runInContext('adicionarFeriado(); adicionarFeriado();', m.ctx);
  assert.equal(run(m.ctx, 'state.pontoEscala.feriados.length'), 1);
  assert.match(m.reg.toasts.at(-1), /Já existe um feriado em 08\/12\/2026/);
  vm.runInContext('adicionarFeriadosNacionais(2026)', m.ctx);
  assert.equal(run(m.ctx, 'state.pontoEscala.feriados.length'), 11);
  vm.runInContext('adicionarFeriadosNacionais(2026)', m.ctx);
  assert.equal(run(m.ctx, 'state.pontoEscala.feriados.length'), 11, 'segunda vez não duplica');
  assert.match(m.reg.toasts.at(-1), /já estavam cadastrados/);
  const id = run(m.ctx, "state.pontoEscala.feriados.find((f) => f.data === '2026-12-08').id");
  vm.runInContext(`removerFeriado('${id}')`, m.ctx);
  assert.equal(run(m.ctx, 'state.pontoEscala.feriados.length'), 10);
  assert.ok(m.reg.auditoria.some(([e]) => e === 'ponto.feriado_removido'));
});

test('folgas e feriados: data e nome obrigatórios', () => {
  const m = montarFolgas({ fer_data: '', fer_nome: 'X' });
  vm.runInContext('adicionarFeriado()', m.ctx);
  assert.match(m.reg.toasts.at(-1), /Escolha a data/);
  const n = montarFolgas({ fer_data: '2026-12-08', fer_nome: '  ' });
  vm.runInContext('adicionarFeriado()', n.ctx);
  assert.match(n.reg.toasts.at(-1), /Dê um nome/);
  assert.equal(run(n.ctx, 'escalaPonto().feriados.length'), 0);
});

test('folga: só para pessoa ativa com acesso, uma por dia, e removível', () => {
  const m = montarFolgas({ fol_pessoa: 'ana', fol_data: '2026-12-09', fol_motivo: 'Banco de horas' });
  vm.runInContext('adicionarFolga(); adicionarFolga();', m.ctx);
  assert.equal(run(m.ctx, 'state.pontoEscala.folgas.length'), 1);
  assert.match(m.reg.toasts.at(-1), /já tem folga em 09\/12\/2026/);
  const f = run(m.ctx, 'state.pontoEscala.folgas[0]');
  assert.deepEqual([f.perfilId, f.data, f.motivo], ['ana', '2026-12-09', 'Banco de horas']);
  const inativo = montarFolgas({ fol_pessoa: 'beto', fol_data: '2026-12-09' });
  vm.runInContext('adicionarFolga()', inativo.ctx);
  assert.match(inativo.reg.toasts.at(-1), /Escolha a pessoa/);
  m.reg.confirmar = false;
  vm.runInContext(`removerFolga('${f.id}')`, m.ctx);
  assert.equal(run(m.ctx, 'state.pontoEscala.folgas.length'), 1, 'cancelou a confirmação: continua');
  m.reg.confirmar = true;
  vm.runInContext(`removerFolga('${f.id}')`, m.ctx);
  assert.equal(run(m.ctx, 'state.pontoEscala.folgas.length'), 0);
});

test('a tela: lista só pessoas ativas com acesso, escapa nomes e oferece os nacionais que faltam', () => {
  const m = montarFolgas();
  Object.assign(m.ctx, { cabecalhoTela: ({ titulo }) => `<h1>${titulo}</h1>` });
  const html = vm.runInContext('pageFolgasFeriados()', m.ctx);
  assert.match(html, /Ana &lt;b&gt;/);
  assert.ok(!html.includes('Ana <b>'));
  assert.ok(!/value="beto"/.test(html) && !/Sem acesso<\/option>/.test(html));
  assert.match(html, /Adicionar os feriados nacionais de \d{4} \(10\)/);
});

test('rota e permissões: a tela é do Administrador e do RH, só com o ponto ligado, e existe no modo somente ponto', () => {
  const nav = ler('js/05-navigation.js');
  assert.match(
    nav,
    /id: 'folgas_ponto',\s*label: 'Folgas e feriados',\s*group: 'Pessoas',\s*papeis: \['owner', 'rh'\],\s*apenasSePontoHabilitado: true/
  );
  assert.match(
    ler('js/07-router-dashboard.js'),
    /case 'folgas_ponto':\s*return pontoHabilitado\s*\? pageFolgasFeriados\(\)/
  );
  assert.match(ler('js/60-somente-ponto.js'), /'folgas_ponto'/);
  assert.match(ler('app.html'), /js\/61-jornada-dia\.js[\s\S]*js\/62-folgas-feriados\.js/);
  const pers = carregarArquivos(['js/53-merge-estado.js', 'js/18-persistence.js']);
  const m = run(pers, 'AREAS_GRAVAVEIS_POR_PAPEL');
  assert.ok(m.owner.includes('pontoEscala') && m.rh.includes('pontoEscala'));
  assert.ok(
    !m.lider.includes('pontoEscala') && !m.colaborador.includes('pontoEscala'),
    'líder e colaborador não se dão folga'
  );
});

test('empresa antiga (documento sem a área) não "muda" a área só por abrir, e uma recusa por falta do SQL 49 avisa claro', () => {
  const pers = carregarArquivos(['js/53-merge-estado.js', 'js/18-persistence.js']);
  assert.deepEqual(run(pers, 'completarAreasNovas({ rs: 1 })'), { rs: 1, pontoEscala: { feriados: [], folgas: [] } });
  const comDados = { feriados: [{ id: 'x' }], folgas: [] };
  assert.deepEqual(
    run(pers, `completarAreasNovas({ pontoEscala: ${JSON.stringify(comDados)} })`).pontoEscala,
    comDados
  );
  assert.match(ler('js/18-persistence.js'), /falta rodar o SQL 49/);
});

test('folgas avulsas no cadastro da pessoa: lança, não repete, lista só as dela; colaborador não vê o quadro', () => {
  const m = montarFolgas({ folp_data_c1: '2026-12-21', folp_motivo_c1: 'Banco de horas' });
  vm.runInContext("var pontoHabilitado = true; var meuPapelReal = 'rh'; hojeLocalISO = () => '2026-12-09';", m.ctx);
  vm.runInContext("adicionarFolgaDaPessoa('c1'); adicionarFolgaDaPessoa('c1');", m.ctx);
  assert.equal(run(m.ctx, 'state.pontoEscala.folgas.length'), 1);
  assert.match(m.reg.toasts.at(-1), /já tem folga em 21\/12\/2026/);
  vm.runInContext("state.pontoEscala.folgas.push({ id: 'z', perfilId: 'beto', data: '2026-12-22' })", m.ctx);
  const html = vm.runInContext('renderFolgasDaPessoa(state.colaboradores[0])', m.ctx);
  assert.match(html, /21\/12\/2026/);
  assert.match(html, /Banco de horas/);
  assert.ok(!/22\/12\/2026/.test(html), 'a folga do Beto não aparece na da Ana');
  assert.match(html, /Folgas avulsas de Ana &lt;b&gt;/);
  assert.match(vm.runInContext('renderFolgasDaPessoa(state.colaboradores[2])', m.ctx), /crie o acesso/);
  vm.runInContext("meuPapelReal = 'colaborador'", m.ctx);
  assert.equal(vm.runInContext('renderFolgasDaPessoa(state.colaboradores[0])', m.ctx), '');
  assert.match(ler('js/13-page-colaboradores.js'), /renderFolgasDaPessoa\(p\)/);
  assert.match(ler('js/13-page-colaboradores.js'), /desmarcado = folga/);
});
