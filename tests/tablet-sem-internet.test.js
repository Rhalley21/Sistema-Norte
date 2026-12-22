// =========================================================================
// Tablet de ponto sem internet e como aplicativo (v0.143.0)
// - Servidor: a hora da batida guardada é corrigida pelo relógio do servidor; batida muito antiga ou com hora
//   impossível não entra; o que não conferir (rosto, ordem, atraso, relógio) vai para a conferência do RH; sem duplicar.
// - Banco de ponto: sql-ponto-db/08 num Postgres de verdade (código único por empresa).
// - Tablet (js/63 + js/68): sem internet guarda a batida, envia sozinho na ordem, para quando a rede cai, separa as
//   recusadas, abre sem internet com a lista guardada (e sem dados sensíveis), e não salva nada nesse modo.
// - Service worker e manifesto: nunca guardam respostas do Supabase; o app abre no sistema.
// =========================================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const nodeModule = require('node:module');
const { criarContextoBase } = require('./helpers/carregar-arquivos.js');

const raiz = path.join(__dirname, '..');
const ler = (f) => fs.readFileSync(path.join(raiz, f), 'utf8');
const plano = (x) => JSON.parse(JSON.stringify(x));
const SERVIDOR = ler('supabase/functions/ponto/index.ts');
const semTs =
  typeof nodeModule.stripTypeScriptTypes === 'function' ? {} : { skip: 'Node sem stripTypeScriptTypes (Node 22.13+)' };
const acao = (nome) => {
  const i = SERVIDOR.indexOf(`if (action === '${nome}') {`);
  return SERVIDOR.slice(i, SERVIDOR.indexOf('\n    if (action === ', i + 10));
};

// ---------------- servidor: regras puras ----------------
function regras() {
  const ini = SERVIDOR.indexOf('// ---- Rosto (conferência 1:1 no tablet)');
  const fim = SERVIDOR.indexOf('// ---- fim: rosto');
  const ctx = vm.createContext({ Math, Number, Array, Infinity, Date, JSON });
  vm.runInContext(
    nodeModule.stripTypeScriptTypes(SERVIDOR.slice(ini, fim)) +
      '\n;globalThis.r = { conferirBatidaSemInternet, decidirBatidaSemInternet, ROSTO_LIMIAR, OFFLINE_MAX_DIAS };',
    ctx
  );
  return ctx.r;
}
const H = 3600000;
const AGORA = Date.parse('2026-12-14T15:00:00Z');
const off = (o) => ({ idLocal: 'abc12345-0000-4000-8000-000000000001', ...o });

test('servidor: a hora da batida guardada é corrigida pelo relógio do servidor', semTs, () => {
  const { conferirBatidaSemInternet: c } = regras();
  // relógio do tablet 2 horas ATRASADO: bateu às 08:00 do tablet (= 10:00 de verdade) e enviou às 13:00 do tablet
  const r = c(off({ horario: '2026-12-14T08:00:00Z', agoraDispositivo: '2026-12-14T13:00:00Z' }), AGORA);
  assert.equal(r.horarioIso, '2026-12-14T10:00:00.000Z');
  assert.equal(r.desvioSeg, 7200);
  assert.equal(r.atrasoHoras, 5);
  // relógio certo: a hora fica como está
  const certo = c(off({ horario: '2026-12-14T11:00:00Z', agoraDispositivo: '2026-12-14T15:00:00Z' }), AGORA);
  assert.equal(certo.horarioIso, '2026-12-14T11:00:00.000Z');
  assert.equal(certo.desvioSeg, 0);
});

test('servidor: batida guardada com dados impossíveis ou muito antiga não entra', semTs, () => {
  const { conferirBatidaSemInternet: c, OFFLINE_MAX_DIAS } = regras();
  const ok = { horario: '2026-12-14T11:00:00Z', agoraDispositivo: '2026-12-14T15:00:00Z' };
  assert.equal(c({ ...ok, idLocal: 'x' }, AGORA).codigo, 'offline_invalida', 'código curto');
  assert.equal(c({ ...ok, idLocal: "abc12345'; drop" }, AGORA).codigo, 'offline_invalida', 'código com caracteres');
  assert.equal(c(off({ ...ok, horario: 'ontem' }), AGORA).codigo, 'offline_invalida');
  assert.equal(c(off({ horario: ok.horario }), AGORA).codigo, 'offline_invalida', 'sem a hora do envio');
  assert.equal(
    c(off({ horario: '2026-12-14T16:00:00Z', agoraDispositivo: '2026-12-14T15:00:00Z' }), AGORA).codigo,
    'offline_invalida',
    'batida depois do envio'
  );
  assert.equal(c(null, AGORA).codigo, 'offline_invalida');
  const antiga = c(off({ horario: '2026-11-10T11:00:00Z', agoraDispositivo: '2026-12-14T15:00:00Z' }), AGORA);
  assert.equal(antiga.codigo, 'offline_antiga');
  assert.match(antiga.erro, new RegExp(`${OFFLINE_MAX_DIAS} dias`));
  assert.equal(
    c(off({ horario: '2026-11-15T11:00:00Z', agoraDispositivo: '2026-12-14T15:00:00Z' }), AGORA).codigo,
    undefined,
    '29 dias ainda entra'
  );
});

test('servidor: o que não conferir vai para o RH, em vez de se perder', semTs, () => {
  const { decidirBatidaSemInternet: d, ROSTO_LIMIAR } = regras();
  const normal = { desvioSeg: 0, atrasoHoras: 2 };
  assert.deepEqual(plano(d(true, ROSTO_LIMIAR - 0.1, false, normal)), { status: 'conferido', pendente: false });
  assert.deepEqual(plano(d(true, ROSTO_LIMIAR + 0.1, false, normal)), { status: 'nao_conferido', pendente: true });
  assert.deepEqual(plano(d(false, null, false, normal)), { status: 'sem_cadastro', pendente: true });
  assert.equal(d(true, 0.2, true, normal).pendente, true, 'fora da ordem');
  assert.equal(d(true, 0.2, false, { desvioSeg: 0, atrasoHoras: 49 }).pendente, true, 'guardada há mais de 48h');
  assert.equal(d(true, 0.2, false, { desvioSeg: -900, atrasoHoras: 1 }).pendente, true, 'relógio muito errado');
  assert.equal(d(true, 0.2, false, { desvioSeg: 300, atrasoHoras: 47 }).pendente, false);
});

test('servidor: a ação confere, não duplica e grava a hora corrigida', () => {
  const bater = acao('tablet_bater');
  // vem depois de conferir a conta do tablet, a pessoa, a filial; antes do PIN e do resto
  const iOff = bater.indexOf('body.offline !== undefined');
  assert.ok(iOff > bater.indexOf('podeCuidarDe(esc, pessoa.id)'));
  assert.ok(iOff > bater.indexOf("'filialId' in body"));
  assert.ok(iOff < bater.indexOf('conferirPinTablet'));
  assert.match(bater, /if \(confirmadoRh\) return jsonResponse\(\{ error: 'A confirmação do RH precisa de internet\./);
  const i = SERVIDOR.indexOf('async function baterSemInternet');
  const f = SERVIDOR.slice(i, SERVIDOR.indexOf("    if (action === 'tablet_bater')", i));
  assert.ok(f.includes(".eq('id_local', b.idLocal)"), 'procura a repetida pelo código');
  assert.ok(f.indexOf(".eq('id_local', b.idLocal)") < f.indexOf('.insert('), 'procura a repetida antes de gravar');
  assert.match(f, /if \(ja\) return jsonResponse\(\{ registrado: true, repetida: true/);
  assert.match(f, /competencias_fechadas[\s\S]*codigo: 'mes_fechado'/);
  assert.match(f, /\.lt\('registrado_em', b\.horarioIso\)/, 'a ordem é a do dia da batida, antes da hora dela');
  for (const campo of [
    'registrado_em: b.horarioIso',
    'sem_internet: true',
    'id_local: b.idLocal',
    "conferencia_rosto: decisao.pendente ? 'pendente' : null",
    'offline_desvio_segundos: b.desvioSeg',
  ])
    assert.ok(f.includes(campo), campo);
  assert.match(f, /duplicate\|unique[\s\S]*repetida: true/, 'duas chegando juntas: a segunda vira repetida');
  assert.match(f, /falta_sql_ponto_08/);
  // a conferência do RH mostra que foi sem internet (e não quebra sem o SQL 08)
  const pend = acao('rosto_pendentes');
  assert.match(pend, /\.select\('\*'\)/);
  assert.match(pend, /semInternet: r\.sem_internet === true/);
});

// ---------------- banco de ponto (sql-ponto-db/08) ----------------
test('banco de ponto: código único por empresa, formato conferido e o SQL 08 roda de novo', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  await db.exec('do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;');
  await db.exec('do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;');
  const pasta = path.join(raiz, 'sql-ponto-db');
  for (const f of fs.readdirSync(pasta).sort())
    await db.exec(fs.readFileSync(path.join(pasta, f), 'utf8').replace(/create extension[^;]*;/gi, ''));
  await db.exec(ler('sql-ponto-db/08-tablet-sem-internet.sql'));
  const e1 = 'aaaaaaaa-0000-4000-8000-000000000001';
  const e2 = 'aaaaaaaa-0000-4000-8000-000000000002';
  const p = 'aaaaaaaa-0000-4000-8000-0000000000a4';
  const ins = (e, id) =>
    db.exec(
      `insert into registros_ponto (empresa_id, perfil_id, tipo, registrado_em, sem_internet, id_local) values ('${e}', '${p}', 'entrada', '2026-12-14T10:00:00Z', true, ${id === null ? 'null' : `'${id}'`})`
    );
  await ins(e1, 'abc12345-0000-4000-8000-000000000001');
  await assert.rejects(ins(e1, 'abc12345-0000-4000-8000-000000000001'), 'a mesma batida não entra duas vezes');
  await ins(e2, 'abc12345-0000-4000-8000-000000000001'); // outra empresa, mesmo código: pode
  await assert.rejects(
    db.exec(
      `insert into registros_ponto (empresa_id, perfil_id, tipo, id_local) values ('${e1}', 'aaaaaaaa-0000-4000-8000-0000000000b5', 'saida', 'abc12345-0000-4000-8000-000000000001')`
    ),
    'o código é único na empresa, qualquer que seja a pessoa'
  );
  await ins(e1, null);
  await ins(e1, null); // batidas normais (sem código) continuam livres
  await assert.rejects(ins(e1, 'x'), 'código fora do formato');
  await assert.rejects(ins(e1, "abc12345'--"), 'código com caracteres');
  const { rows } = await db.query(
    `select count(*)::int as n, count(*) filter (where sem_internet)::int as s from registros_ponto where empresa_id = '${e1}'`
  );
  assert.deepEqual(rows[0], { n: 3, s: 3 });
  await db.exec(`insert into registros_ponto (empresa_id, perfil_id, tipo) values ('${e1}', '${p}', 'saida')`);
  const normal = await db.query(`select sem_internet from registros_ponto where tipo = 'saida'`);
  assert.equal(normal.rows[0].sem_internet, false, 'a batida com internet continua marcada como normal');
});

// ---------------- tablet (js/63 + js/68) ----------------
function montar({ online = true, respostas = {}, papel = 'owner' } = {}) {
  const ctx = criarContextoBase({});
  const loja = { norteTabletPonto: JSON.stringify({ empresaId: 'emp-1', ativo: true }) };
  const reg = { chamadas: [], toasts: [], renders: 0, confirmar: true, recarregou: 0 };
  ctx.localStorage = {
    getItem: (k) => (k in loja ? loja[k] : null),
    setItem: (k, v) => (loja[k] = String(v)),
    removeItem: (k) => delete loja[k],
  };
  ctx.navigator = { onLine: online, userAgent: 'Android', platform: 'Linux' };
  ctx.crypto = require('crypto').webcrypto;
  ctx.TextEncoder = TextEncoder;
  ctx.setTimeout = () => 0;
  ctx.setInterval = () => 0;
  ctx.clearInterval = () => {};
  ctx.clearTimeout = () => {};
  ctx.location = { reload: () => reg.recarregou++ };
  vm.runInContext(
    `var empresaIdAtual = 'emp-1'; var meuPerfilId = 'dono'; var meuPapelReal = '${papel}'; var pontoHabilitado = true; var somentePonto = false;`,
    ctx
  );
  for (const f of [
    'js/02-core-helpers.js',
    'js/60-somente-ponto.js',
    'js/63-tablet-ponto.js',
    'js/67-filiais.js',
    'js/68-tablet-sem-internet.js',
  ])
    vm.runInContext(ler(f), ctx, { filename: f });
  Object.assign(ctx, {
    showToast: (m) => reg.toasts.push(m),
    render: () => reg.renders++,
    confirm: () => reg.confirmar,
    registrarAuditoria: () => {},
    cabecalhoTela: ({ titulo }) => `<h1>${titulo}</h1>`,
  });
  ctx.sb = {
    functions: {
      invoke: async (_n, { body }) => {
        reg.chamadas.push(plano(body));
        const r = respostas[body.action];
        return typeof r === 'function' ? r(body, reg) : { data: r || {} };
      },
    },
  };
  vm.runInContext(
    `_filiais = [{ id: 'F1', nome: 'Filial Campinas', ativa: true, responsavel_perfil_id: 'resp' }];
    Object.assign(state, { empresa: { nomeFantasia: 'Loja Teste' }, colaboradores: [
      { id: 'c1', nome: 'João Álvares', perfilId: 'p-joao', cpf: '123', salario: 5000, email: 'j@x.com' },
      { id: 'c2', nome: 'Ana Lima', perfilId: 'p-ana' },
      { id: 'c3', nome: 'Zé da filial', perfilId: 'p-ze', filialId: 'F1' },
      { id: 'c4', nome: 'Desligada', perfilId: 'p-x', inativo: true } ] });`,
    ctx
  );
  return {
    ctx,
    reg,
    loja,
    run: (c) => vm.runInContext(c, ctx),
    runA: (c) => vm.runInContext(`(async () => { ${c} })()`, ctx),
    fila: () => JSON.parse(loja.norteTabletFila || '[]'),
  };
}
const bater = async (m, perfilId, marcacao) => {
  m.run(`escolherPessoaTablet('${perfilId}'); _tab.marcacao = '${marcacao}'; _tab.tela = 'camera';`);
  await m.runA("await enviarBatidaTablet({ descritor: [0.1, 0.2], foto: 'data:image/jpeg;base64,AAAA' })");
};

test('sem internet: a batida fica guardada no tablet (não chama o servidor) e a tela avisa', async () => {
  const m = montar({ online: false });
  await bater(m, 'p-joao', 'entrada');
  assert.equal(m.reg.chamadas.length, 0, 'nem tenta o servidor');
  const f = m.fila();
  assert.equal(f.length, 1);
  assert.equal(f[0].perfilId, 'p-joao');
  assert.equal(f[0].marcacao, 'entrada');
  assert.match(f[0].idLocal, /^[A-Za-z0-9-]{8,64}$/);
  assert.ok(Date.parse(f[0].horario));
  assert.equal(m.run('_tab.tela'), 'resultado');
  const html = m.run('pageTabletPonto()');
  assert.match(html, /Entrada: guardada às/);
  assert.match(html, /vai sozinha quando a internet voltar/);
  assert.match(html, /Sem internet\.<\/b> O ponto continua funcionando[\s\S]*1 guardada/);
});

test('a internet cai no meio do envio: a batida não se perde, fica guardada', async () => {
  const m = montar({
    respostas: {
      tablet_bater: () => ({ data: null, error: { name: 'FunctionsFetchError', message: 'Failed to send a request' } }),
    },
  });
  await bater(m, 'p-ana', 'saida');
  assert.equal(m.reg.chamadas.length, 1);
  assert.equal(m.fila().length, 1);
  assert.equal(m.fila()[0].perfilId, 'p-ana');
  assert.match(m.run('pageTabletPonto()'), /guardada às/);
});

test('com internet nada muda: registra na hora e não guarda nada', async () => {
  const m = montar({
    respostas: {
      tablet_bater: { registrado: true, registro: { tipo: 'entrada', registrado_em: '2026-12-14T11:00:00Z' } },
    },
  });
  await bater(m, 'p-joao', 'entrada');
  assert.equal(m.fila().length, 0);
  assert.equal(m.reg.chamadas[0].offline, undefined);
  assert.match(m.run('renderTelaTablet()'), /registrada às/);
});

test('volta a internet: envia na ordem em que foram feitas, com o código e a hora; tira da fila o que entrou', async () => {
  const m = montar({ online: false });
  await bater(m, 'p-ana', 'saida');
  await bater(m, 'p-joao', 'entrada');
  // a da Ana foi feita antes (hora menor), a do João depois
  const f = m.fila();
  f[0].horario = '2026-12-14T08:00:00.000Z';
  f[1].horario = '2026-12-14T09:00:00.000Z';
  m.loja.norteTabletFila = JSON.stringify([f[1], f[0]]);
  m.ctx.navigator.onLine = true;
  let n = 0;
  m.ctx.sb.functions.invoke = async (_x, { body }) => {
    m.reg.chamadas.push(plano(body));
    return { data: { registrado: true, repetida: ++n === 2 } };
  };
  await m.runA('await enviarFilaTablet()');
  const enviadas = m.reg.chamadas.map((c) => c.perfilId);
  assert.deepEqual(enviadas, ['p-ana', 'p-joao']);
  const b = m.reg.chamadas[0];
  assert.equal(b.action, 'tablet_bater');
  assert.equal(b.offline.horario, '2026-12-14T08:00:00.000Z');
  assert.equal(b.offline.idLocal, f[0].idLocal);
  assert.ok(Date.parse(b.offline.agoraDispositivo), 'manda a hora do tablet no envio (para corrigir o relógio)');
  assert.equal(b.confirmadoRh, undefined);
  assert.equal(b.pin, undefined, 'nunca manda PIN guardado');
  assert.equal(m.fila().length, 0, 'registrada ou repetida: sai da fila');
  assert.equal(m.run('_filaTabletQtd'), 0);
});

test('envio: a rede cai de novo, para e mantém; erro do servidor (5xx, login) mantém; regra (4xx) separa para o RH', async () => {
  const m = montar({ online: false });
  for (const p of ['p-ana', 'p-joao', 'p-ze']) await bater(m, p, 'entrada');
  m.ctx.navigator.onLine = true;
  const ctxResp = (status, corpo) => ({
    data: null,
    error: { name: 'FunctionsHttpError', context: { status, json: async () => corpo } },
  });
  // 1) sem rede: para na primeira, não mexe em nada
  let tentativas = 0;
  m.ctx.sb.functions.invoke = async () => (
    tentativas++,
    { data: null, error: { name: 'FunctionsFetchError', message: 'x' } }
  );
  await m.runA('await enviarFilaTablet()');
  assert.equal(m.fila().length, 3);
  assert.equal(tentativas, 1, 'sem rede, para na primeira (não fica batendo no servidor)');
  // 2) servidor sem o SQL 08 (500) ou login vencido (401): mantém e tenta depois
  for (const st of [500, 401]) {
    m.ctx.sb.functions.invoke = async () => ctxResp(st, { error: 'falta', codigo: 'falta_sql_ponto_08' });
    await m.runA('await enviarFilaTablet()');
    assert.equal(m.fila().filter((x) => !x.recusada).length, 3, `status ${st}`);
  }
  // 3) mês fechado (409): separa como "não enviada", com o motivo, e segue para a próxima
  let i = 0;
  m.ctx.sb.functions.invoke = async () =>
    ++i === 1
      ? ctxResp(409, { error: 'O mês desta batida já foi fechado.', codigo: 'mes_fechado' })
      : { data: { registrado: true } };
  await m.runA('await enviarFilaTablet()');
  const resto = m.fila();
  assert.equal(resto.length, 1);
  assert.equal(resto[0].recusada, true);
  assert.match(resto[0].motivo, /mês desta batida/);
  assert.equal(resto[0].descritor, null, 'o código do rosto da recusada não fica guardado');
  assert.equal(m.run('_filaTabletQtd'), 0);
  // aparece em Mais opções, com tentar de novo / descartar
  m.run("_gestaoAte = Date.now() + 60000; _tab.tela = 'gestao';");
  const menu = m.run('renderTelaTablet()');
  assert.match(menu, /que o servidor não aceitou[\s\S]*mês desta batida[\s\S]*Tentar de novo[\s\S]*Descartar/);
  m.reg.confirmar = false;
  await m.runA(`await descartarBatidaNaoEnviada('${resto[0].idLocal}')`);
  assert.equal(m.fila().length, 1, 'sem confirmar, não descarta');
  m.reg.confirmar = true;
  await m.runA(`await descartarBatidaNaoEnviada('${resto[0].idLocal}')`);
  assert.equal(m.fila().length, 0);
});

test('sem internet: Mais opções e a confirmação do RH (PIN) avisam e não abrem', () => {
  const m = montar({ online: false });
  m.run("pedirPinTablet('gestao')");
  assert.equal(m.run('_tab.tela'), 'lista');
  assert.match(m.run('_tab.msg'), /Mais opções volta quando a internet voltar/);
  m.run("escolherPessoaTablet('p-joao'); pedirPinTablet('confirmar')");
  assert.equal(m.run('_tab.tela'), 'lista');
  assert.match(m.run('_tab.msg'), /confirmação do RH volta quando a internet voltar/);
  assert.equal(m.reg.chamadas.length, 0);
});

test('lista guardada: só nome, código e filial (sem CPF, e-mail, salário, rosto); abre sem internet e não salva', () => {
  const m = montar();
  m.run('pageTabletPonto()'); // a lista do tablet aberta com internet guarda a lista
  const c = JSON.parse(m.loja.norteTabletCache);
  assert.equal(c.empresaId, 'emp-1');
  assert.deepEqual(
    c.pessoas.map((p) => p.nome),
    ['João Álvares', 'Ana Lima', 'Zé da filial'],
    'sem a desligada'
  );
  for (const p of c.pessoas) assert.deepEqual(Object.keys(p).sort(), ['filialId', 'id', 'nome', 'perfilId']);
  assert.doesNotMatch(m.loja.norteTabletCache, /123|5000|j@x\.com|descritor/);

  // outro dia, o tablet abre sem internet: nova página, só com o que ficou guardado no aparelho
  const n = montar({ online: false });
  n.loja.norteTabletCache = m.loja.norteTabletCache;
  n.run(
    'empresaIdAtual = null; meuPapelReal = null; state.colaboradores = []; _filiais = []; var _cargaInicialOk = false;'
  );
  assert.equal(n.run('abrirTabletSemInternet()'), true);
  assert.equal(n.run('modoTabletAtivo()'), true);
  assert.deepEqual(plano(n.run('pessoasDoTablet().map((p) => p.nome)')), ['Ana Lima', 'João Álvares'], 'matriz');
  assert.match(n.run('pageTabletPonto()'), /Sem internet\./);
  assert.equal(n.run('_cargaInicialOk'), false, 'nesse modo nada é salvo no servidor');
  assert.doesNotMatch(ler('js/68-tablet-sem-internet.js'), /_cargaInicialOk\s*=(?!=)|salvarEstado\(/);
  // quando a internet volta: recarrega para entrar normalmente (e aí envia a fila)
  n.run('quandoInternetVoltar()');
  assert.equal(n.reg.recarregou, 0, 'espera 1,5s (setTimeout)');
  n.ctx.setTimeout = (fn) => fn();
  n.run('quandoInternetVoltar()');
  assert.equal(n.reg.recarregou, 1);
});

test('modo tablet desligado: não abre a lista guardada (e sem lista guardada, também não)', () => {
  const m = montar();
  m.run('pageTabletPonto()');
  const n = montar({ online: false });
  assert.equal(n.run('abrirTabletSemInternet()'), false, 'sem lista guardada');
  n.loja.norteTabletCache = m.loja.norteTabletCache;
  delete n.loja.norteTabletPonto; // alguém saiu do modo tablet
  assert.equal(n.run('abrirTabletSemInternet()'), false);
  n.loja.norteTabletPonto = JSON.stringify({ empresaId: 'outra', ativo: true });
  assert.equal(n.run('abrirTabletSemInternet()'), false, 'tablet de outra empresa');
});

test('instalar como aplicativo: botão quando o navegador deixa; instrução no iPad e no Chrome', async () => {
  const m = montar();
  m.ctx.window.matchMedia = () => ({ matches: false });
  assert.match(m.run('renderInstalarAppTablet()'), /menu \(⋮\)[\s\S]*Instalar app/);
  m.ctx.navigator.userAgent = 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)';
  assert.match(m.run('renderInstalarAppTablet()'), /Adicionar à Tela de Início/);
  let pediu = 0;
  m.run('_pedidoInstalar = { prompt: () => {}, userChoice: Promise.resolve({ outcome: "accepted" }) }');
  m.ctx.__pediu = () => pediu++;
  m.run('_pedidoInstalar.prompt = __pediu');
  assert.match(m.run('renderInstalarAppTablet()'), /onclick="instalarAppTablet\(\)">Instalar/);
  await m.runA('await instalarAppTablet()');
  assert.equal(pediu, 1);
  m.ctx.window.matchMedia = (q) => ({ matches: q === '(display-mode: standalone)' });
  assert.match(m.run('renderInstalarAppTablet()'), /Aberto como aplicativo/);
  // aparece em Mais opções e na tela de ativar
  m.ctx.window.matchMedia = () => ({ matches: false });
  m.run("_gestaoAte = Date.now() + 60000; _tab.tela = 'gestao';");
  assert.match(m.run('renderTelaTablet()'), /Instalar como aplicativo/);
});

test('tablet guarda as telas e a biblioteca do rosto no aparelho', () => {
  const m = montar();
  m.ctx.document.querySelectorAll = (sel) =>
    sel.startsWith('script')
      ? [{ getAttribute: () => 'js/63-tablet-ponto.js?v=1' }, { getAttribute: () => 'https://cdn.jsdelivr.net/x.js' }]
      : [{ getAttribute: () => 'css/style.css?v=1' }];
  const urls = plano(m.run('arquivosDoTabletParaGuardar()'));
  for (const u of [
    'app.html',
    'js/63-tablet-ponto.js?v=1',
    'css/style.css?v=1',
    'vendor/face-api/face-api.js',
    'vendor/face-api/model/tiny_face_detector_model.bin',
    'vendor/face-api/model/face_landmark_68_model-weights_manifest.json',
    'vendor/face-api/model/face_recognition_model.bin',
  ])
    assert.ok(urls.includes(u), u);
  for (const f of fs.readdirSync(path.join(raiz, 'vendor/face-api/model')))
    assert.ok(urls.includes(`vendor/face-api/model/${f}`), `modelo ${f} guardado`);
});

// ---------------- service worker e manifesto ----------------
test('service worker: nunca guarda dados do Supabase; guarda o site e as bibliotecas; usa a cópia sem internet', () => {
  const sw = ler('sw.js');
  const ctx = vm.createContext({
    self: { location: { origin: 'https://sistema.inetris.com.br' }, addEventListener() {} },
    URL,
  });
  vm.runInContext(sw, ctx);
  const pode = (u) => vm.runInContext(`podeGuardar(new URL(${JSON.stringify(u)}))`, ctx);
  assert.equal(pode('https://mgkmvrgfmuexgxkuslur.supabase.co/rest/v1/perfis?select=*'), false);
  assert.equal(pode('https://mgkmvrgfmuexgxkuslur.supabase.co/functions/v1/ponto'), false);
  assert.equal(pode('https://outro-site.com/a.js'), false);
  assert.equal(pode('https://sistema.inetris.com.br/js/63-tablet-ponto.js?v=1'), true);
  assert.equal(pode('https://sistema.inetris.com.br/vendor/face-api/model/face_recognition_model.bin'), true);
  assert.equal(pode('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js'), true);
  assert.match(sw, /CACHE_NOME = 'norte-shell-v2'/, 'nome novo: o cache antigo (que guardava tudo) é apagado');
  assert.match(sw, /if \(request\.method !== 'GET'\) return;/);
  assert.match(sw, /cache\.match\('\.\/app\.html'\)/, 'sem internet, o app abre pela cópia');
  assert.match(sw, /resposta\.ok \|\| resposta\.type === 'opaque'/, 'não guarda página de erro');
  assert.match(sw, /if \(!podeGuardar\(url\)\) return null;/, 'a mensagem "guardar" também respeita a lista');
});

test('manifesto: abre direto no sistema, em qualquer posição da tela, sem barra do navegador', () => {
  const m = JSON.parse(ler('manifest.json'));
  assert.equal(m.start_url, './app.html');
  assert.equal(m.display, 'standalone');
  assert.equal(m.orientation, 'any');
  for (const i of m.icons) assert.ok(fs.existsSync(path.join(raiz, i.src)), i.src);
  const app = ler('app.html');
  assert.match(app, /<link rel="manifest" href="manifest\.json"/);
  assert.match(app, /serviceWorker\.register\('sw\.js'\)/);
  assert.match(app, /js\/68-tablet-sem-internet\.js\?v=/);
  assert.ok(app.indexOf('68-tablet-sem-internet') > app.indexOf('67-filiais'));
});

test('abertura (js/19): sem internet num tablet de ponto, abre a lista guardada em vez do erro', () => {
  const auth = ler('js/19-auth.js');
  assert.match(auth, /navigator\.onLine === false && \(await abrirTabletSemInternetSePuder\(\)\)\) return;/);
  assert.match(auth, /if \(pareceSemInternet\(error\) && \(await abrirTabletSemInternetSePuder\(\)\)\) return;/);
  assert.match(auth, /if \(pareceSemInternet\(erroCarga\) && \(await abrirTabletSemInternetSePuder\(\)\)\) return;/);
  const ini = auth.indexOf("console.error('Falha ao carregar dados no login'");
  assert.ok(
    auth.indexOf('empresaIdAtual = null', ini) < auth.indexOf('pareceSemInternet(erroCarga)', ini),
    'desarma o salvamento antes'
  );
  assert.match(auth, /enviarFilaTablet\(\);/, 'depois de entrar com internet, envia a fila');
  // sessão vencida que não renovou sem internet: o aviso do Supabase não troca a lista de nomes pelo login
  const evento = auth.slice(auth.indexOf('sb.auth.onAuthStateChange('));
  assert.ok(
    evento.indexOf('if (tabletAbertoSemInternet()) return;') < evento.indexOf('_chamarRenderTelaAuthQuandoPronto()')
  );
  const tela = auth.slice(auth.indexOf('function _chamarRenderTelaAuthQuandoPronto'));
  assert.ok(tela.indexOf('if (tabletAbertoSemInternet()) return;') < tela.indexOf('renderTelaAuth();'));
  assert.match(ler('js/18-persistence.js'), /_tabletSemInternet\) return; \/\/ tablet sem internet: nada a salvar/);
  const ctx = vm.createContext({ navigator: { onLine: true } });
  vm.runInContext(
    auth.slice(
      auth.indexOf('function pareceSemInternet'),
      auth.indexOf('async function abrirTabletSemInternetSePuder')
    ),
    ctx
  );
  assert.equal(vm.runInContext("pareceSemInternet(new TypeError('Failed to fetch'))", ctx), true);
  assert.equal(
    vm.runInContext("pareceSemInternet({ message: 'JWT expired' })", ctx),
    false,
    'outro erro: não vira modo sem internet'
  );
  ctx.navigator.onLine = false;
  assert.equal(vm.runInContext('pareceSemInternet(null)', ctx), true);
});

// ---------------- "Instalar o app" no menu (v0.143.1) ----------------
test('menu: "Instalar o app" abre a janela do navegador; onde não dá, mostra o caminho do aparelho; some se instalado', async () => {
  const m = montar();
  m.ctx.window.matchMedia = () => ({ matches: false });
  const casos = {
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1': /Adicionar à Tela de Início/,
    'Mozilla/5.0 (Linux; Android 14) Chrome/120 Mobile Safari/537.36': /Instalar app/,
    'Mozilla/5.0 (Linux; Android 14) SamsungBrowser/24.0 Chrome/117 Mobile Safari/537.36': /Tela de início/,
    'Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537.36 Edg/120': /Instalar este site como aplicativo/,
    'Mozilla/5.0 (Windows NT 10.0; rv:121.0) Gecko/20100101 Firefox/121.0':
      /Firefox do computador não instala[\s\S]*Chrome/,
    'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120 Safari/537.36': /barra de endereço/,
  };
  for (const [ua, esperado] of Object.entries(casos)) {
    m.ctx.navigator.userAgent = ua;
    assert.match(m.run('textoComoInstalar()'), esperado, ua);
  }
  m.ctx.navigator.userAgent = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1';
  let html = m.run('renderBotaoInstalarMenu()');
  assert.match(html, /onclick="clicarInstalarApp\(\)"[\s\S]*Instalar o app/);
  assert.doesNotMatch(html, /Compartilhar/, 'o caminho só aparece depois do clique');
  await m.runA('await clicarInstalarApp()');
  html = m.run('renderBotaoInstalarMenu()');
  assert.match(html, /aria-expanded="true"[\s\S]*Compartilhar[\s\S]*ícone INETRIS/);
  await m.runA('await clicarInstalarApp()');
  assert.doesNotMatch(m.run('renderBotaoInstalarMenu()'), /Compartilhar/, 'clicar de novo fecha');
  // Chrome/Edge que deixam instalar: o clique abre a janela do próprio navegador
  let pediu = 0;
  m.ctx.__pediu = () => pediu++;
  m.run('_pedidoInstalar = { prompt: __pediu, userChoice: Promise.resolve({ outcome: "accepted" }) }');
  await m.runA('await clicarInstalarApp()');
  assert.equal(pediu, 1);
  assert.equal(m.run('_pedidoInstalar'), null);
  // já aberto como aplicativo: o botão some
  m.ctx.window.matchMedia = (q) => ({ matches: q === '(display-mode: standalone)' });
  assert.equal(m.run('renderBotaoInstalarMenu()'), '');
  assert.match(
    ler('js/05-navigation.js'),
    /renderBotaoInstalarMenu\(\)[\s\S]{0,200}onclick="sair\(\)"/,
    'no menu, antes do Sair'
  );
});

test('o aviso do navegador ("pode instalar") antes do login não redesenha a tela por cima do login', () => {
  const m = montar();
  m.run('var _cargaInicialOk = false; empresaIdAtual = null;');
  assert.equal(m.run('sistemaNaTela()'), false, 'antes do login');
  m.run("empresaIdAtual = 'emp-1';");
  assert.equal(m.run('sistemaNaTela()'), false, 'ainda carregando os dados');
  m.run('_cargaInicialOk = true;');
  assert.equal(m.run('sistemaNaTela()'), true);
  m.run('_cargaInicialOk = false; _tabletSemInternet = true;');
  assert.equal(m.run('sistemaNaTela()'), true, 'tablet aberto sem internet');
  const src = ler('js/68-tablet-sem-internet.js');
  const evento = src.slice(src.indexOf("addEventListener('beforeinstallprompt'"));
  assert.match(evento.slice(0, 400), /if \(sistemaNaTela\(\)\) render\(\);/);
  assert.doesNotMatch(evento.slice(0, 400), /typeof modoTabletAtivo === 'function'\) render/);
});

// ---------------- v0.143.2: uma opção para todos os aparelhos ----------------
const UA = {
  whatsAndroid: 'Mozilla/5.0 (Linux; Android 13; wv) AppleWebKit/537.36 Version/4.0 Chrome/120 Mobile Safari/537.36',
  instaAndroid: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36 Instagram 312.0',
  instaIphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Instagram 312.0',
  faceIphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) Mobile/15E148 [FBAN/FBIOS;FBAV/440.0]',
  safariIphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1',
  chromeIphoneNovo:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 CriOS/120.0 Mobile/15E148 Safari/604.1',
  chromeIphoneVelho:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 15_7 like Mac OS X) AppleWebKit/605.1.15 CriOS/110.0 Mobile/15E148 Safari/604.1',
  firefoxAndroid: 'Mozilla/5.0 (Android 14; Mobile; rv:121.0) Gecko/121.0 Firefox/121.0',
  edgeAndroid: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36 EdgA/120.0',
  macSafari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_1) AppleWebKit/605.1.15 Version/17.1 Safari/605.1.15',
  estranho: 'NavegadorEsquisito/1.0',
};
test('para todos: cada aparelho tem o seu caminho (inclusive dentro do WhatsApp/Instagram e iPhone antigo)', () => {
  const m = montar();
  m.ctx.location.origin = 'https://sistema.inetris.com.br';
  const caso = (ua) => {
    m.ctx.navigator.userAgent = ua;
    m.ctx.navigator.platform = /iPhone/.test(ua) ? 'iPhone' : 'Linux';
    return plano(m.run('comoInstalarNoAparelho()'));
  };
  const w = caso(UA.whatsAndroid);
  assert.equal(w.caso, 'app-android');
  assert.match(w.texto, /outro aplicativo[\s\S]*Abrir no Chrome/);
  assert.equal(
    w.acoes[0].href,
    'intent://sistema.inetris.com.br/app.html#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=https%3A%2F%2Fsistema.inetris.com.br%2Fapp.html;end'
  );
  assert.equal(w.acoes[1].acao, 'copiarLinkDoSistema()');
  assert.equal(caso(UA.instaAndroid).caso, 'app-android');
  const i = caso(UA.instaIphone);
  assert.equal(i.caso, 'app-ios');
  assert.equal(i.acoes[0].href, 'x-safari-https://sistema.inetris.com.br/app.html');
  assert.equal(caso(UA.faceIphone).caso, 'app-ios');
  assert.equal(caso(UA.safariIphone).caso, 'ios');
  assert.equal(caso(UA.chromeIphoneNovo).caso, 'ios-outro', 'iOS 16.4+: Chrome também adiciona à Tela de Início');
  const velho = caso(UA.chromeIphoneVelho);
  assert.equal(velho.caso, 'ios-antigo-outro');
  assert.match(velho.texto, /só o <b>Safari<\/b> instala/);
  assert.equal(velho.acoes[0].rotulo, 'Copiar o link');
  assert.match(caso(UA.firefoxAndroid).texto, /Firefox[\s\S]*Instalar/);
  assert.match(caso(UA.edgeAndroid).texto, /Adicionar ao telefone/);
  assert.match(caso(UA.macSafari).texto, /Adicionar ao Dock/);
  const outro = caso(UA.estranho);
  assert.equal(outro.caso, 'outro');
  assert.match(outro.texto, /Chrome[\s\S]*Safari/);
  // todo caso tem texto; quem não consegue instalar ali sempre tem um jeito de sair (abrir em outro navegador ou copiar)
  for (const ua of Object.values(UA)) {
    const c = caso(ua);
    assert.ok(c.texto && c.texto.length > 30, ua);
    if (['app-android', 'app-ios', 'ios-antigo-outro', 'firefox', 'outro'].includes(c.caso))
      assert.ok(
        c.acoes.some((a) => a.acao === 'copiarLinkDoSistema()'),
        `copiar o link: ${ua}`
      );
  }
});

test('para todos: a dica mostra os botões; copiar o link funciona (e sem permissão mostra o link)', async () => {
  const m = montar();
  m.ctx.location.origin = 'https://sistema.inetris.com.br';
  m.ctx.window.matchMedia = () => ({ matches: false });
  m.ctx.navigator.userAgent = UA.whatsAndroid;
  m.run('_comoInstalarAberto = true');
  const html = m.run('renderBotaoInstalarMenu()');
  assert.match(html, /data-caso="app-android"/);
  assert.match(
    html,
    /<a class="btn btn-sm btn-primary" href="intent:\/\/sistema\.inetris\.com\.br\/app\.html#Intent;scheme=https;package=com\.android\.chrome;S\.browser_fallback_url=https%3A%2F%2F[^"]*;end"[^>]*>Abrir no Chrome<\/a>/
  );
  assert.match(html, /onclick="copiarLinkDoSistema\(\)">Copiar o link/);
  assert.match(html, /Seu aparelho não tem essa opção\?[\s\S]*estrela ☆[\s\S]*funciona igual pelo navegador/);
  let copiado = null;
  m.ctx.navigator.clipboard = { writeText: async (t) => (copiado = t) };
  await m.runA('await copiarLinkDoSistema()');
  assert.equal(copiado, 'https://sistema.inetris.com.br/app.html');
  assert.match(m.reg.toasts.at(-1), /Link copiado/);
  let mostrado = null;
  m.ctx.navigator.clipboard = { writeText: async () => Promise.reject(new Error('sem permissão')) };
  m.ctx.prompt = (_t, v) => (mostrado = v);
  await m.runA('await copiarLinkDoSistema()');
  assert.equal(mostrado, 'https://sistema.inetris.com.br/app.html');
});

test('para todos: também na tela de login, sem desenhar o sistema por cima dela', async () => {
  const m = montar();
  m.ctx.window.matchMedia = () => ({ matches: false });
  m.ctx.navigator.userAgent = UA.safariIphone;
  m.run('var _cargaInicialOk = false; empresaIdAtual = null;');
  let login = 0;
  m.ctx.renderLogin = () => login++;
  m.ctx.document.getElementById = (id) => (id === 'form-login' ? {} : null);
  const antes = m.reg.renders;
  assert.match(m.run('renderInstalarNoLogin()'), /Instalar o app neste aparelho/);
  await m.runA('await clicarInstalarApp()');
  assert.equal(login, 1, 'redesenha o login');
  assert.equal(m.reg.renders, antes, 'não chama render() (que desenharia o sistema)');
  assert.match(m.run('renderInstalarNoLogin()'), /Adicionar à Tela de Início/);
  // com a janela do navegador disponível, instala e também só redesenha o login
  m.run('_pedidoInstalar = { prompt() {}, userChoice: Promise.resolve({}) }');
  await m.runA('await clicarInstalarApp()');
  assert.equal(m.reg.renders, antes);
  assert.equal(login, 2);
  assert.match(
    ler('js/19-auth.js'),
    /<\/form>\s*\$\{typeof renderInstalarNoLogin === 'function' \? renderInstalarNoLogin\(\) : ''\}/
  );
  m.ctx.window.matchMedia = (q) => ({ matches: q === '(display-mode: standalone)' });
  assert.equal(m.run('renderInstalarNoLogin()'), '', 'já instalado: some');
});

test('v0.143.3 iPhone: passo a passo completo (três pontinhos do iOS 26, rolar a lista, Editar Ações, abrir no Safari)', () => {
  const m = montar();
  m.ctx.location.origin = 'https://sistema.inetris.com.br';
  m.ctx.navigator.platform = 'iPhone';
  m.ctx.navigator.userAgent = UA.safariIphone;
  const c = plano(m.run('comoInstalarNoAparelho()'));
  assert.equal(c.caso, 'ios');
  for (const r of [
    /Esteja no Safari/,
    /três pontinhos \(…\)/,
    /Role a lista para baixo/,
    /Adicionar à Tela de Início/,
    /Abrir como App Web/,
  ])
    assert.match(c.texto, r);
  assert.match(c.outra, /Editar Ações/);
  assert.equal(
    c.acoes[0].href,
    'x-safari-https://sistema.inetris.com.br/app.html',
    'WhatsApp no iPhone parece Safari: oferece abrir no Safari'
  );
  assert.equal(c.acoes[1].acao, 'copiarLinkDoSistema()');
  m.ctx.navigator.userAgent = UA.chromeIphoneNovo;
  const o = plano(m.run('comoInstalarNoAparelho()'));
  assert.match(o.texto, /três pontinhos[\s\S]*Role a lista para baixo/);
  assert.equal(o.acoes[0].rotulo, 'Abrir no Safari');
});

test('v0.143.4: quem não tem a opção de instalar sempre recebe a saída dos Favoritos, do jeito do aparelho', () => {
  const m = montar();
  m.ctx.window.matchMedia = () => ({ matches: false });
  m.run('_comoInstalarAberto = true');
  const ver = (ua, plataforma) => {
    m.ctx.navigator.userAgent = ua;
    m.ctx.navigator.platform = plataforma;
    return m.run('renderDicaInstalar()');
  };
  assert.match(ver(UA.safariIphone, 'iPhone'), /Adicionar aos Favoritos/);
  assert.match(ver(UA.instaIphone, 'iPhone'), /Adicionar aos Favoritos/);
  assert.match(ver(UA.whatsAndroid, 'Linux'), /estrela ☆[\s\S]*Favoritos/);
  assert.match(ver('Mozilla/5.0 (Windows NT 10.0; rv:121.0) Gecko/20100101 Firefox/121.0', 'Win32'), /Ctrl\+D/);
  for (const ua of Object.values(UA))
    assert.match(ver(ua, /iPhone/.test(ua) ? 'iPhone' : 'Linux'), /Seu aparelho não tem essa opção/);
});

test('0.144.2: batida guardada que o servidor recusou mostra o motivo e o botão Tentar agora', () => {
  const fs = require('fs');
  const src = fs.readFileSync(require('path').join(__dirname, '..', 'js', '68-tablet-sem-internet.js'), 'utf8');
  assert.match(src, /_filaMotivoEspera =\s*\n?\s*status === 401/);
  assert.match(src, /ainda não foi enviada/);
  assert.match(src, /enviarFilaTabletAgora\(\)/);
  assert.match(src, /setInterval\(testarServidorNoModoSemInternet, TESTE_SERVIDOR_MS\)/);
  assert.match(src, /action: 'ping'/);
});
