// =========================================================================
// Tablet de ponto com conferência de rosto (v0.138.0)
// - A regra do rosto no servidor, com códigos de rosto REAIS (tests/fixtures/rostos-teste.json, tirados com a mesma
//   biblioteca do sistema de fotos de domínio público): a mesma pessoa passa, outra pessoa não.
// - As ações do servidor: só Administrador/RH, só pessoas da própria empresa, consentimento, rosto repetido, só tablet.
// - Os bancos: sql/50 (banco principal) e sql-ponto-db/07 (banco de ponto) num Postgres de verdade.
// - A tela do tablet (js/63) num contexto simulado: modo tablet, PIN, nomes, as 3 tentativas, conferência do RH.
// =========================================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const nodeModule = require('node:module');
const { criarContextoBase } = require('./helpers/carregar-arquivos.js');
const { criarBancoReal, ID } = require('./helpers/banco-real.js');

const raiz = path.join(__dirname, '..');
const ler = (f) => fs.readFileSync(path.join(raiz, f), 'utf8');
const plano = (x) => JSON.parse(JSON.stringify(x));
const ROSTOS = JSON.parse(ler('tests/fixtures/rostos-teste.json'));
const semTs =
  typeof nodeModule.stripTypeScriptTypes === 'function' ? {} : { skip: 'Node sem stripTypeScriptTypes (Node 22.13+)' };
const SERVIDOR = ler('supabase/functions/ponto/index.ts');

// ---------------- a regra do rosto (servidor) ----------------
function regraRosto() {
  const ini = SERVIDOR.indexOf('// ---- Rosto (conferência 1:1 no tablet)');
  const fim = SERVIDOR.indexOf('// ---- fim: rosto');
  assert.ok(ini > 0 && fim > ini, 'bloco do rosto na função ponto');
  const ctx = vm.createContext({ Math, Number, Array, Infinity });
  vm.runInContext(nodeModule.stripTypeScriptTypes(SERVIDOR.slice(ini, fim)), ctx);
  return ctx;
}

test('rostos reais: a mesma pessoa (mais escura, recortada, pela câmera) passa; outra pessoa não', semTs, () => {
  const r = regraRosto();
  const guardado = [ROSTOS.pessoaA_foto];
  for (const k of ['pessoaA_escura', 'pessoaA_recorte', 'pessoaA_camera']) {
    const d = r.menorDistancia(ROSTOS[k], guardado);
    assert.ok(d <= 0.5, `${k}: ${d}`);
    assert.equal(plano(r.decidirRosto(true, d, false)).status, 'conferido', k);
  }
  const outra = r.menorDistancia(ROSTOS.pessoaB, guardado);
  assert.ok(outra > 0.5, `outra pessoa: ${outra}`);
  assert.deepEqual(plano(r.decidirRosto(true, outra, false)), {
    registrar: false,
    status: 'nao_conferido',
    motivo: 'rosto_diferente',
  });
});

test('decisão: rosto diferente ou sem cadastro NÃO registra; só o RH confirmando; o limite é 0,5', semTs, () => {
  const r = regraRosto();
  assert.deepEqual(plano(r.decidirRosto(false, null, false)), {
    registrar: false,
    status: 'sem_cadastro',
    motivo: 'sem_cadastro',
  });
  assert.deepEqual(plano(r.decidirRosto(true, 0.9, false)), {
    registrar: false,
    status: 'nao_conferido',
    motivo: 'rosto_diferente',
  });
  assert.deepEqual(plano(r.decidirRosto(true, 0.9, true)), {
    registrar: true,
    status: 'nao_conferido',
    motivo: 'confirmado_rh',
  });
  assert.deepEqual(plano(r.decidirRosto(false, null, true)), {
    registrar: true,
    status: 'sem_cadastro',
    motivo: 'confirmado_rh',
  });
  assert.equal(r.decidirRosto(true, 0.5, false).registrar, true);
  assert.equal(r.decidirRosto(true, 0.5001, false).registrar, false);
  assert.equal(r.decidirRosto(true, null, false).registrar, false);
});

test('código do rosto: 128 números finitos; nada de texto, lista curta ou valores absurdos', semTs, () => {
  const r = regraRosto();
  assert.equal(r.descritorValido(ROSTOS.pessoaA_foto), true);
  assert.equal(r.descritorValido(ROSTOS.pessoaA_foto.slice(0, 127)), false);
  assert.equal(r.descritorValido([...ROSTOS.pessoaA_foto.slice(0, 127), 'x']), false);
  assert.equal(r.descritorValido([...ROSTOS.pessoaA_foto.slice(0, 127), NaN]), false);
  assert.equal(r.descritorValido([...ROSTOS.pessoaA_foto.slice(0, 127), 50]), false);
  assert.equal(r.descritorValido(null), false);
});

test('cadastro: 3 a 5 fotos da MESMA pessoa; misturar duas pessoas é recusado', semTs, () => {
  const r = regraRosto();
  const a = [ROSTOS.pessoaA_foto, ROSTOS.pessoaA_escura, ROSTOS.pessoaA_recorte];
  assert.equal(r.conferirAmostrasCadastro(a), null);
  assert.match(
    r.conferirAmostrasCadastro([ROSTOS.pessoaA_foto, ROSTOS.pessoaA_escura, ROSTOS.pessoaB]),
    /pessoas diferentes/
  );
  assert.match(r.conferirAmostrasCadastro(a.slice(0, 2)), /de 3 a 5/);
  assert.match(r.conferirAmostrasCadastro([...a, ...a]), /de 3 a 5/);
  assert.match(r.conferirAmostrasCadastro([a[0], a[1], [1, 2]]), /não tem um rosto válido/);
});

// ---------------- as ações do servidor ----------------
const acao = (nome) => {
  const ini = SERVIDOR.indexOf(`if (action === '${nome}') {`);
  assert.ok(ini > 0, `ação ${nome}`);
  const prox = SERVIDOR.indexOf('\n    if (action === ', ini + 10);
  return SERVIDOR.slice(ini, prox > 0 ? prox : undefined);
};

test('servidor: o tablet, os rostos e a conferência exigem Administrador, RH ou responsável de filial (escopoPonto)', () => {
  assert.match(
    SERVIDOR,
    /if \(perfil\.papel === 'owner' \|\| perfil\.papel === 'rh'\) return \(_escopo = \{ tudo: true/
  );
  assert.match(SERVIDOR, /\.eq\('responsavel_perfil_id', perfil\.id\)\s*\.eq\('ativa', true\)/);
  // tablet_bater (v0.144.0): busca o escopo e a pessoa ao mesmo tempo, e confere o escopo antes de tudo
  assert.match(
    acao('tablet_bater'),
    /const \[esc, pessoa\] = await Promise\.all\(\[escopoPonto\(\), pessoaDaEmpresa\(body\.perfilId\)\]\);\s*if \(!esc\) return jsonResponse\(/
  );
  for (const a of ['rosto_cadastrar', 'rosto_lista', 'rosto_apagar', 'rosto_pendentes', 'rosto_decidir'])
    assert.match(acao(a), /const esc = await escopoPonto\(\);\s*if \(!esc\) return jsonResponse\(/, a);
  assert.ok(!/ehGestorPonto/.test(SERVIDOR));
});

test('servidor: a pessoa tem de ser da MESMA empresa e estar ativa; o rosto é comparado no servidor', () => {
  assert.match(
    SERVIDOR,
    /if \(!data \|\| data\.empresa_id !== perfil\.empresa_id \|\| data\.desativado\) return null;/
  );
  const t = acao('tablet_bater');
  assert.match(t, /pessoaDaEmpresa\(body\.perfilId\)\]\);\s*if \(!esc\)[^\n]*\n\s*if \(!pessoa\)/);
  assert.match(
    t,
    /\.from\('rostos_ponto'\)\s*\.select\('descritores'\)\s*\.eq\('empresa_id', perfil\.empresa_id\)\s*\.eq\('perfil_id', pessoa\.id\)/
  );
  assert.match(
    t,
    /const decisao = fotoAssim\s*\?\s*decidirFotoAssim\(guardados\.length > 0, distancia\)\s*:\s*decidirRosto\(guardados\.length > 0, distancia, confirmadoRh\);/
  );
  assert.match(t, /const confirmadoRh = body\.confirmadoRh === true;/);
  assert.match(t, /if \(!confirmadoRh && !fotoAssim && !descritorValido\(vivo\)\)/);
  assert.match(t, /return jsonResponse\(\{ registrado: false, motivo: decisao\.motivo \}\);/);
  assert.match(t, /conferido_por: confirmadoRh \? perfil\.id : null,/);
  assert.match(t, /perfil_id: pessoa\.id,/);
  assert.match(
    t,
    /conferencia_rosto: confirmadoRh \? 'aprovada' : fotoAssim && 'pendente' in decisao && decisao\.pendente \? 'pendente' : null,/
  );
  assert.match(t, /registrado_por: perfil\.id,/);
  assert.ok(
    !/descritores/.test(t.slice(t.indexOf('return jsonResponse({ registrado: true'))),
    'o rosto guardado não volta para o tablet'
  );
});

test('servidor: cadastro exige o termo aceito, recusa o rosto de outra pessoa já cadastrada e guarda a versão do termo', () => {
  const c = acao('rosto_cadastrar');
  assert.match(c, /if \(body\.consentimento !== true\) return jsonResponse\(/);
  assert.match(c, /\.neq\('perfil_id', pessoa\.id\)/);
  assert.match(c, /menorDistancia\(a, g\) < ROSTO_LIMIAR_CADASTRO_IGUAL/);
  assert.match(c, /consentimento_versao: ROSTO_TERMO_VERSAO,/);
  assert.match(c, /cadastrado_por: perfil\.id,/);
});

test('servidor: com "só tablet", o celular não bate; a leitura funciona mesmo sem o SQL 50', () => {
  assert.match(acao('bater'), /if \(seg\?\.so_tablet\) \{\s*return jsonResponse\(/);
  assert.match(SERVIDOR, /if \(error\) \{\s*_temSoTablet = false;/);
  assert.match(acao('seguranca_salvar'), /if \(body\.soTablet && !_temSoTablet\)/);
  assert.match(acao('seguranca_ler'), /soTablet: !!seg\?\.so_tablet/);
});

test('servidor: conferir só batida pendente da própria empresa, respeitando competência fechada; recusada sai do cálculo', () => {
  const d = acao('rosto_decidir');
  assert.match(d, /reg\.empresa_id !== perfil\.empresa_id \|\| reg\.conferencia_rosto !== 'pendente'/);
  assert.match(d, /competencias_fechadas/);
  assert.match(d, /\.from\('registros_ponto_recusados'\)\.insert\(/);
  assert.match(d, /\.from\('registros_ponto'\)\.delete\(\)\.eq\('id', reg\.id\)/);
  assert.ok(
    d.indexOf("registros_ponto_recusados') .insert".replace(' ', '')) < d.indexOf('delete()'),
    'copia antes de apagar'
  );
  assert.match(acao('rosto_apagar'), /alvo && alvo\.empresa_id !== perfil\.empresa_id/);
});

// ---------------- os bancos ----------------
test('banco principal: o SQL 50 cria a chave "só tablet" desligada e pode rodar de novo', async () => {
  const b = await criarBancoReal({ com45: true, com50: true });
  await b.db.exec(`insert into empresa_ponto_seguranca (empresa_id) values ('${ID.empresaA}')`);
  assert.equal(
    (await b.ver(`select so_tablet from empresa_ponto_seguranca where empresa_id = '${ID.empresaA}'`))[0].so_tablet,
    false
  );
  await b.db.exec(ler('sql/50-ponto-tablet.sql'));
  const n = await b.ver("select count(*)::int as n from migrations_aplicadas where arquivo = '50-ponto-tablet.sql'");
  assert.equal(n[0].n, 1);
  await b.dentro(async () => {
    const r = await b.como(ID.ownerA).q(`select so_tablet from empresa_ponto_seguranca`);
    assert.equal(r.rows.length, 0, 'o navegador não lê a segurança do ponto (só a função do servidor)');
  });
});

test('banco de ponto: o 07 roda depois dos outros, duas vezes, e as regras das colunas novas valem', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  await db.exec('do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;');
  await db.exec('do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;');
  const pasta = path.join(raiz, 'sql-ponto-db');
  for (const f of fs.readdirSync(pasta).sort())
    await db.exec(fs.readFileSync(path.join(pasta, f), 'utf8').replace(/create extension[^;]*;/gi, ''));
  await db.exec(fs.readFileSync(path.join(pasta, '07-rosto-tablet.sql'), 'utf8'));
  const e = 'aaaaaaaa-0000-4000-8000-000000000001';
  const p = 'aaaaaaaa-0000-4000-8000-0000000000a4';
  await db.exec(
    `insert into registros_ponto (empresa_id, perfil_id, tipo, origem, rosto_status, conferencia_rosto) values ('${e}', '${p}', 'entrada', 'tablet', 'nao_conferido', 'pendente')`
  );
  await assert.rejects(
    db.exec(
      `insert into registros_ponto (empresa_id, perfil_id, tipo, rosto_status) values ('${e}', '${p}', 'entrada', 'talvez')`
    )
  );
  await assert.rejects(
    db.exec(
      `insert into registros_ponto (empresa_id, perfil_id, tipo, conferencia_rosto) values ('${e}', '${p}', 'entrada', 'recusada')`
    )
  );
  await assert.rejects(
    db.exec(
      `insert into rostos_ponto (empresa_id, perfil_id, descritores, consentimento_em, consentimento_versao, cadastrado_por) values ('${e}', '${p}', '{}'::jsonb, now(), 'v1', '${p}')`
    ),
    'descritores tem de ser uma lista'
  );
  await assert.rejects(
    db.exec(
      `insert into rostos_ponto (empresa_id, perfil_id, descritores, consentimento_versao, cadastrado_por) values ('${e}', '${p}', '[]'::jsonb, 'v1', '${p}')`
    ),
    'sem a data do consentimento não grava'
  );
  const rls = await db.query(
    "select relname, relrowsecurity from pg_class where relname in ('rostos_ponto', 'registros_ponto_recusados') order by relname"
  );
  assert.deepEqual(
    rls.rows.map((r) => r.relrowsecurity),
    [true, true],
    'só a função do servidor lê os rostos'
  );
  const pol = await db.query(
    "select count(*)::int as n from pg_policies where tablename in ('rostos_ponto', 'registros_ponto_recusados')"
  );
  assert.equal(pol.rows[0].n, 0, 'nenhuma política: o navegador não enxerga');
});

// ---------------- a tela do tablet (js/63) ----------------
function montar({ papel = 'owner', ponto = true, respostas = {}, guardado = null } = {}) {
  const ctx = criarContextoBase({});
  const loja = guardado ? { norteTabletPonto: guardado } : {};
  const reg = { chamadas: [], toasts: [], auditoria: [], confirmar: true, renders: 0 };
  ctx.localStorage = {
    getItem: (k) => (k in loja ? loja[k] : null),
    setItem: (k, v) => (loja[k] = String(v)),
    removeItem: (k) => delete loja[k],
  };
  ctx.crypto = require('crypto').webcrypto;
  ctx.TextEncoder = TextEncoder;
  ctx.setTimeout = (fn, ms) => (ms === 1200 ? Promise.resolve().then(fn) : null, 0); // só a pausa entre tentativas corre
  ctx.setInterval = () => 0;
  ctx.clearInterval = () => {};
  ctx.clearTimeout = () => {};
  vm.runInContext(
    `var empresaIdAtual = 'emp-1'; var meuPerfilId = 'dono'; var meuPapelReal = '${papel}'; var pontoHabilitado = ${ponto}; var somentePonto = false;`,
    ctx
  );
  for (const f of ['js/02-core-helpers.js', 'js/60-somente-ponto.js', 'js/63-tablet-ponto.js'])
    vm.runInContext(ler(f), ctx, { filename: f });
  Object.assign(ctx, {
    showToast: (m) => reg.toasts.push(m),
    render: () => reg.renders++,
    confirm: () => reg.confirmar,
    registrarAuditoria: (e, d) => reg.auditoria.push([e, d]),
    cabecalhoTela: ({ titulo }) => `<h1>${titulo}</h1>`,
  });
  ctx.sb = {
    functions: {
      invoke: async (_n, { body }) => {
        reg.chamadas.push(body);
        const r = respostas[body.action];
        return { data: typeof r === 'function' ? r(body, reg) : r || {} };
      },
    },
  };
  vm.runInContext(
    `Object.assign(state, { empresa: { nomeFantasia: 'Loja <Teste>' }, colaboradores: [
      { id: 'c1', nome: 'João Álvares', perfilId: 'p-joao' }, { id: 'c2', nome: 'Ana <b>Lima</b>', perfilId: 'p-ana' },
      { id: 'c3', nome: 'Desligada', perfilId: 'p-x', inativo: true }, { id: 'c4', nome: 'Sem login' },
      { id: 'c5', nome: 'Anônimo', perfilId: 'p-y', anonimizado: true } ] });`,
    ctx
  );
  return {
    ctx,
    reg,
    loja,
    run: (c) => vm.runInContext(c, ctx),
    runA: (c) => vm.runInContext(`(async () => { ${c} })()`, ctx),
  };
}
const campos = (ctx, valores) =>
  (ctx.document.getElementById = (id) => (id in valores ? { value: valores[id] } : null));

// Servidor de PIN de mentira: guarda o PIN da empresa, confere e devolve os mesmos erros do servidor.
function servidorPin(m, pinInicial = null) {
  const st = { pin: pinInicial, conferencias: 0 };
  const r = m.ctx.sb.functions.invoke;
  m.ctx.sb.functions.invoke = async (nome, arg) => {
    const b = arg.body;
    if (b.action === 'tablet_pin_status') return { data: { temPin: !!st.pin } };
    if (b.action === 'tablet_pin_definir') {
      m.reg.chamadas.push(b);
      if (m.run('meuPapelReal') !== 'owner')
        return { data: { error: 'Só o Administrador da empresa cria ou troca o PIN do tablet.' } };
      st.pin = b.pin;
      return { data: { ok: true } };
    }
    if (b.action === 'tablet_pin_conferir') {
      st.conferencias++;
      return {
        data: b.pin === st.pin ? { ok: true } : { error: 'PIN errado. Restam 4 tentativas.', codigo: 'pin_errado' },
      };
    }
    if (b.action === 'tablet_bater' && b.confirmadoRh && b.pin !== st.pin) {
      m.reg.chamadas.push(b);
      return { data: { error: 'PIN errado. Restam 4 tentativas.', codigo: 'pin_errado' } };
    }
    return r(nome, arg);
  };
  return st;
}

test('PIN da empresa: o Administrador cria na primeira ativação; depois qualquer tablet ativa com o MESMO PIN', async () => {
  const m = montar();
  const st = servidorPin(m);
  await m.runA('await carregarPinStatusTablet()');
  assert.match(m.run('pageTabletPonto()'), /Criar PIN e ativar/);
  campos(m.ctx, { tab_pin: '4826', tab_pin2: '4827' });
  await m.runA('await ativarModoTablet()');
  assert.match(m.reg.toasts.at(-1), /não são iguais/);
  campos(m.ctx, { tab_pin: '4826', tab_pin2: '4826' });
  await m.runA('await ativarModoTablet()');
  assert.equal(st.pin, '4826');
  assert.equal(m.run('modoTabletAtivo()'), true);
  assert.ok(!JSON.stringify(m.loja).includes('4826'), 'o PIN não fica no aparelho');
  const outro = montar();
  servidorPin(outro, '4826');
  await outro.runA('await carregarPinStatusTablet()');
  const html = outro.run('pageTabletPonto()');
  assert.match(html, /PIN do tablet/);
  assert.ok(!/Repita o PIN/.test(html));
  campos(outro.ctx, { tab_pin: '1111' });
  await outro.runA('await ativarModoTablet()');
  assert.match(outro.reg.toasts.at(-1), /PIN errado/);
  assert.equal(outro.run('modoTabletAtivo()'), false);
  campos(outro.ctx, { tab_pin: '4826' });
  await outro.runA('await ativarModoTablet()');
  assert.equal(outro.run('modoTabletAtivo()'), true);
});

test('PIN da empresa: o RH não cria PIN; ativação fica presa à empresa e ao papel', async () => {
  const rh = montar({ papel: 'rh' });
  servidorPin(rh);
  await rh.runA('await carregarPinStatusTablet()');
  assert.match(rh.run('pageTabletPonto()'), /O Administrador da empresa precisa criar o PIN/);
  campos(rh.ctx, { tab_pin: '4826', tab_pin2: '4826' });
  await rh.runA('await ativarModoTablet()');
  assert.equal(rh.run('modoTabletAtivo()'), false);
  assert.equal(rh.run('renderPinTabletConfig()'), '', 'RH não vê o PIN em Configurações');
  const guardado = JSON.stringify({ empresaId: 'emp-1', ativo: true });
  assert.equal(montar({ papel: 'colaborador', guardado }).run('modoTabletAtivo()'), false);
  assert.equal(montar({ ponto: false, guardado }).run('modoTabletAtivo()'), false);
  const outra = montar({ guardado });
  outra.run("empresaIdAtual = 'emp-2'");
  assert.equal(outra.run('modoTabletAtivo()'), false);
  assert.equal(montar({ guardado }).run('modoTabletAtivo()'), true);
});

test('Configurações: o Administrador cria ou troca o PIN da empresa', async () => {
  const m = montar();
  const st = servidorPin(m, '4826');
  await m.runA('await carregarPinEmpresaStatus()');
  assert.match(m.run('renderPinTabletConfig()'), /Trocar PIN/);
  campos(m.ctx, { cfg_pin_tablet: '7391', cfg_pin_tablet2: '7391' });
  await m.runA('await salvarPinTabletConfig()');
  assert.equal(st.pin, '7391');
  assert.match(m.reg.toasts.at(-1), /todos os tablets/);
  assert.match(ler('js/22-page-configuracoes.js'), /renderPinTabletConfig\(\)/);
});

test('sair do modo tablet e cadastrar rostos conferem o PIN da empresa no servidor', async () => {
  const m = montar({
    guardado: JSON.stringify({ empresaId: 'emp-1', ativo: true }),
    respostas: { rosto_lista: { rostos: [] } },
  });
  const st = servidorPin(m, '2580');
  m.run("pedirPinTablet('sair'); digitarPinTablet(1); digitarPinTablet(1); digitarPinTablet(1); digitarPinTablet(1);");
  await m.runA('await confirmarPinTablet()');
  assert.match(m.run('_tab.msg'), /PIN errado/);
  assert.equal(m.run('modoTabletAtivo()'), true);
  m.run(
    "digitarPinTablet(2); digitarPinTablet(5); digitarPinTablet(8); digitarPinTablet(9); digitarPinTablet('apagar'); digitarPinTablet(0);"
  );
  await m.runA('await confirmarPinTablet()');
  assert.equal(m.run('modoTabletAtivo()'), false);
  assert.equal(st.conferencias, 2);
  assert.ok(m.reg.auditoria.some(([e]) => e === 'ponto.tablet_desativado'));
  const c = montar({
    guardado: JSON.stringify({ empresaId: 'emp-1', ativo: true }),
    respostas: { rosto_lista: { rostos: [] } },
  });
  servidorPin(c, '2580');
  c.run(
    "pedirPinTablet('cadastro'); digitarPinTablet(2); digitarPinTablet(5); digitarPinTablet(8); digitarPinTablet(0);"
  );
  await c.runA('await confirmarPinTablet()');
  assert.equal(c.run('_tab.tela'), 'cadastro_lista');
});

test('lista de nomes: só pessoas ativas com acesso, busca sem acento, nomes escapados', () => {
  const m = montar();
  assert.deepEqual(
    plano(m.run('pessoasDoTablet()')).map((p) => p.perfilId),
    ['p-ana', 'p-joao']
  );
  assert.deepEqual(
    plano(m.run("filtrarPessoasTablet('alvares')")).map((p) => p.nome),
    ['João Álvares']
  );
  const html = m.run('renderNomesTablet()');
  assert.match(html, /Ana &lt;b&gt;Lima&lt;\/b&gt;/);
  assert.ok(!html.includes('<b>Lima'));
  m.run("_tab.busca = 'zzz'");
  assert.match(m.run('renderNomesTablet()'), /Ninguém com esse nome/);
});

test('bater: rosto diferente NÃO registra; depois de 3 tentativas mostra o erro e a opção do RH confirmar', async () => {
  const m = montar({ respostas: { tablet_bater: { registrado: false, motivo: 'rosto_diferente' } } });
  m.run("_tab.pessoa = { perfilId: 'p-joao', nome: 'João Álvares' }; _tab.tela = 'camera';");
  for (let i = 0; i < 3; i++)
    await m.runA(
      `await enviarBatidaTablet({ descritor: ${JSON.stringify(ROSTOS.pessoaA_camera)}, foto: 'data:image/jpeg;base64,AAAA' })`
    );
  const bat = m.reg.chamadas.filter((c) => c.action === 'tablet_bater');
  assert.equal(bat.length, 3);
  assert.ok(
    bat.every(
      (c) => c.perfilId === 'p-joao' && c.descritor.length === 128 && !('confirmadoRh' in c) && !('forcar' in c)
    )
  );
  assert.equal(m.run('_tab.tela'), 'falhou');
  const html = m.run('renderTelaTablet()');
  assert.match(html, /O rosto não confere/);
  assert.match(html, /NÃO foi registrada/);
  assert.match(html, /pedirPinTablet\('confirmar'\)/);
  assert.match(html, /Tentar de novo/);
});

test('sem rosto cadastrado: não registra e oferece só a confirmação do RH', async () => {
  const m = montar({ respostas: { tablet_bater: { registrado: false, motivo: 'sem_cadastro' } } });
  m.run("_tab.pessoa = { perfilId: 'p-joao', nome: 'João' }; _tab.tela = 'camera';");
  await m.runA(`await enviarBatidaTablet({ descritor: [], foto: 'x' })`);
  assert.equal(m.run('_tab.tela'), 'falhou');
  const html = m.run('renderTelaTablet()');
  assert.match(html, /Rosto não cadastrado/);
  assert.ok(!/Tentar de novo/.test(html));
});

test('RH confirma com o PIN da empresa: o PIN vai junto e o servidor confere; PIN errado não registra', async () => {
  const m = montar({
    guardado: JSON.stringify({ empresaId: 'emp-1', ativo: true }),
    respostas: {
      tablet_bater: (b) =>
        b.confirmadoRh
          ? {
              registrado: true,
              registro: { tipo: 'saida', registrado_em: '2026-12-08T20:00:00Z' },
              nome: 'João',
              confirmadoRh: true,
            }
          : { registrado: false, motivo: 'rosto_diferente' },
    },
  });
  servidorPin(m, '1357');
  m.run(
    "_tab.pessoa = { perfilId: 'p-joao', nome: 'João' }; _tab.ultimaFoto = 'data:image/jpeg;base64,FOTO'; _tab.tela = 'falhou'; _tab.falha = 'nao_leu';"
  );
  assert.match(m.run('renderTelaTablet()'), /Não consegui confirmar o rosto/);
  m.run(
    "pedirPinTablet('confirmar'); digitarPinTablet(9); digitarPinTablet(9); digitarPinTablet(9); digitarPinTablet(9);"
  );
  assert.match(m.run('renderTelaTablet()'), /RH: confirmar a batida de João/);
  await m.runA('await confirmarPinTablet()');
  assert.equal(m.run('_tab.tela'), 'pin', 'PIN errado: continua no PIN');
  assert.match(m.run('_tab.msg'), /PIN errado/);
  m.run('digitarPinTablet(1); digitarPinTablet(3); digitarPinTablet(5); digitarPinTablet(7);');
  await m.runA('await confirmarPinTablet()');
  const c = m.reg.chamadas.filter((x) => x.action === 'tablet_bater').at(-1);
  assert.deepEqual(
    [c.perfilId, c.confirmadoRh, c.pin, c.fotoBase64],
    ['p-joao', true, '1357', 'data:image/jpeg;base64,FOTO']
  );
  assert.equal(m.run('_tab.tela'), 'resultado');
  assert.match(m.run('renderTelaTablet()'), /Saída: registrada às[\s\S]*Confirmada pelo RH/);
  assert.ok(m.reg.auditoria.some(([e]) => e === 'ponto.tablet_batida_confirmada_rh'));
});

test('bater: reconheceu de primeira mostra o resultado sem aviso; erro do servidor volta à lista com a mensagem', async () => {
  const m = montar({
    respostas: {
      tablet_bater: {
        registrado: true,
        registro: { tipo: 'saida', registrado_em: '2026-12-08T20:00:00Z' },
        nome: 'Ana',
        rostoStatus: 'conferido',
      },
    },
  });
  m.run("_tab.pessoa = { perfilId: 'p-ana', nome: 'Ana' }; _tab.tela = 'camera';");
  await m.runA(`await enviarBatidaTablet({ descritor: [], foto: 'x' })`);
  const html = m.run('renderTelaTablet()');
  assert.match(html, /Saída: registrada/);
  assert.ok(!/Confirmada pelo RH/.test(html));
  const e = montar({ respostas: { tablet_bater: { error: 'Pessoa não encontrada nesta empresa (ou desligada).' } } });
  e.run("_tab.pessoa = { perfilId: 'p-ana', nome: 'Ana' }; _tab.tela = 'camera';");
  await e.runA(`await enviarBatidaTablet({ descritor: [], foto: 'x' })`);
  assert.equal(e.run('_tab.tela'), 'lista');
  assert.match(e.run('_tab.msg'), /não encontrada/);
});

test('cadastro: termo na tela, recusa registrada, envio com consentimento e as 3 amostras', async () => {
  const m = montar({ respostas: { rosto_lista: { rostos: [{ perfilId: 'p-ana' }] }, rosto_cadastrar: { ok: true } } });
  await m.runA('await abrirCadastroRostos()');
  const lista = m.run('renderTelaTablet()');
  assert.match(lista, /1 de 3 com rosto cadastrado/);
  assert.match(lista, /Refazer/);
  m.run("iniciarCadastroRosto('c1')");
  const termo = m.run('renderTelaTablet()');
  assert.match(termo, /Li e concordo/);
  assert.match(termo, /código numérico do meu rosto/);
  m.run('recusarTermoRosto()');
  assert.ok(m.reg.auditoria.some(([e]) => e === 'ponto.rosto_termo_recusado'));
  m.run(
    `iniciarCadastroRosto('c1'); _tab.amostras = ${JSON.stringify([ROSTOS.pessoaA_foto, ROSTOS.pessoaA_escura, ROSTOS.pessoaA_recorte])}; _tab.fotoCadastro = 'data:image/jpeg;base64,AA';`
  );
  await m.runA('await enviarCadastroRosto()');
  const c = m.reg.chamadas.find((x) => x.action === 'rosto_cadastrar');
  assert.deepEqual([c.perfilId, c.consentimento, c.amostras.length], ['p-joao', true, 3]);
  assert.equal(m.run('_tab.tela'), 'cadastro_ok');
  assert.equal(m.run("_tab.rostos.has('p-joao')"), true);
});

test('Conferência de Ponto: mostra as batidas do tablet com as duas fotos; aprovar e recusar (com confirmação)', async () => {
  const pend = [
    {
      id: 'r1',
      perfilId: 'p-ana',
      nome: 'Ana <x>',
      tipo: 'entrada',
      registradoEm: '2026-12-08T11:00:00Z',
      rostoStatus: 'nao_conferido',
      fotoUrl: 'https://f/1',
      referenciaUrl: 'https://f/ref',
    },
    {
      id: 'r2',
      perfilId: 'p-joao',
      nome: 'João',
      tipo: 'saida',
      registradoEm: '2026-12-08T20:00:00Z',
      rostoStatus: 'sem_cadastro',
      fotoUrl: 'https://f/2',
      referenciaUrl: null,
    },
  ];
  const m = montar({ respostas: { rosto_pendentes: { pendentes: pend }, rosto_decidir: { ok: true } } });
  await m.runA('await carregarRostoPendentes()');
  const html = m.run('renderRostoPendentes()');
  assert.match(html, /2 esperando/);
  assert.match(html, /Ana &lt;x&gt;/);
  assert.match(html, /Sem rosto cadastrado/);
  assert.match(html, /tab-sem-foto/);
  m.reg.confirmar = false;
  await m.runA("await decidirBatidaTablet('r2', 'recusar')");
  assert.equal(m.reg.chamadas.filter((c) => c.action === 'rosto_decidir').length, 0, 'cancelou a recusa');
  m.reg.confirmar = true;
  await m.runA("await decidirBatidaTablet('r1', 'aprovar')");
  await m.runA("await decidirBatidaTablet('r2', 'recusar')");
  assert.deepEqual(
    m.reg.chamadas.filter((c) => c.action === 'rosto_decidir').map((c) => [c.registroId, c.decisao]),
    [
      ['r1', 'aprovar'],
      ['r2', 'recusar'],
    ]
  );
  assert.equal(m.run('_rostoPendentes.length'), 0);
  assert.equal(m.run('renderRostoPendentes()'), '');
});

test('ligações: rota, menu, quiosque sem menu, câmera desligada ao sair, Configurações, celular e desligamento', () => {
  assert.match(
    ler('js/05-navigation.js'),
    /id: 'tablet_ponto',\s*label: 'Tablet de ponto',\s*group: 'Pessoas',\s*papeis: \['owner', 'rh'\],\s*apenasSePontoHabilitado: true/
  );
  assert.match(
    ler('js/05-navigation.js'),
    /const tablet = typeof modoTabletAtivo === 'function' && modoTabletAtivo\(\);\s*app\.innerHTML = tablet\s*\? `<main class="tablet-main">\$\{renderRoute\(\)\}<\/main>`/
  );
  assert.match(ler('js/05-navigation.js'), /typeof pararCameraTablet === 'function' \? pararCameraTablet/);
  assert.match(
    ler('js/07-router-dashboard.js'),
    /function renderRoute\(\) \{[^]*?if \(typeof modoTabletAtivo === 'function' && modoTabletAtivo\(\)\) state\.route = 'tablet_ponto';/
  );
  assert.match(
    ler('js/07-router-dashboard.js'),
    /case 'tablet_ponto':\s*return pontoHabilitado\s*\? pageTabletPonto\(\)/
  );
  assert.match(ler('js/22-page-configuracoes.js'), /id="cfg_ponto_tablet"/);
  assert.match(
    ler('js/22-page-configuracoes.js'),
    /body: \{ action: 'seguranca_salvar', exigeQr, exigeSelfie, soTablet \}/
  );
  assert.match(ler('js/29-page-ponto.js'), /if \(_pontoSeguranca\.soTablet\) return showToast/);
  assert.match(ler('js/29-page-ponto.js'), /_pontoSeguranca\.soTablet\s*\? `<div class="notice info"/);
  assert.match(ler('js/32-page-conferencia-ponto.js'), /renderRostoPendentes\(\)/);
  const c13 = ler('js/13-page-colaboradores.js');
  assert.equal(
    (c13.match(/apagarRostoDoPonto\(p\.perfilId\)/g) || []).length,
    2,
    'desligar e anonimizar apagam o rosto'
  );
  assert.ok(
    c13.indexOf('apagarRostoDoPonto(p.perfilId); // apaga o rosto') < c13.indexOf('p.perfilId = null;'),
    'antes de perder o vínculo'
  );
  assert.match(ler('app.html'), /js\/63-tablet-ponto\.js/);
  for (const f of [
    'face-api.js',
    'LICENSE',
    'model/tiny_face_detector_model.bin',
    'model/face_landmark_68_model.bin',
    'model/face_recognition_model.bin',
  ])
    assert.ok(fs.existsSync(path.join(raiz, 'vendor/face-api', f)), f);
});

test('quem nunca teve acesso aparece no cadastro de rostos e ganha um acesso automático, só para o ponto', async () => {
  let n = 0;
  const m = montar();
  m.ctx.sb.functions.invoke = async (nome, { body }) => {
    m.reg.chamadas.push({ ...body, funcao: nome });
    if (nome !== 'acesso-sem-email') return { data: { rostos: [] } };
    return {
      data:
        ++n === 1 ? { error: 'Esse login já está em uso. Escolha outro.' } : { perfilId: 'p-novo', login: body.login },
    };
  };
  let salvou = 0;
  m.ctx.salvarEstado = async () => salvou++;
  await m.runA('await abrirCadastroRostos()');
  assert.match(m.run('renderTelaTablet()'), /Sem login/, 'quem não tem acesso aparece na lista do cadastro');
  assert.ok(!m.run('pessoasDoTablet()').some((p) => p.nome === 'Sem login'), 'mas não na lista de bater ponto (ainda)');
  m.run("iniciarCadastroRosto('c4')");
  await m.runA('await aceitarTermoRosto()');
  const pedidos = m.reg.chamadas.filter((c) => c.funcao === 'acesso-sem-email');
  assert.equal(pedidos.length, 2, 'login repetido: tenta outro');
  assert.ok(
    pedidos.every((c) => /^semlogin\d{4}$/.test(c.login) && c.papel === 'colaborador' && c.nome === 'Sem login')
  );
  assert.equal(m.run("state.colaboradores.find((c) => c.id === 'c4').perfilId"), 'p-novo');
  assert.equal(salvou, 1);
  assert.equal(m.run('_tab.tela'), 'cadastro_camera');
  assert.equal(m.run('_tab.pessoa.perfilId'), 'p-novo');
  assert.ok(
    m.run('pessoasDoTablet()').some((p) => p.nome === 'Sem login'),
    'agora aparece para bater ponto'
  );
});

test('se não der para criar o acesso, volta à lista com o motivo e não abre a câmera', async () => {
  const m = montar({ respostas: { rosto_lista: { rostos: [] } } });
  m.ctx.sb.functions.invoke = async (nome, { body }) => {
    m.reg.chamadas.push({ ...body, funcao: nome });
    return nome === 'acesso-sem-email'
      ? { data: { error: 'Seu plano não permite mais usuários.' } }
      : { data: { rostos: [] } };
  };
  m.ctx.salvarEstado = async () => {};
  await m.runA('await abrirCadastroRostos()');
  m.run("iniciarCadastroRosto('c4')");
  await m.runA('await aceitarTermoRosto()');
  assert.equal(m.reg.chamadas.filter((c) => c.funcao === 'acesso-sem-email').length, 1, 'outro erro: não insiste');
  assert.equal(m.run('_tab.tela'), 'cadastro_lista');
  assert.match(m.run('_tab.msg'), /plano/);
});

test('lista de bater ponto vazia explica o que fazer', () => {
  const m = montar();
  m.run('state.colaboradores = [{ id: "z", nome: "Sem acesso" }]');
  assert.match(m.run('renderNomesTablet()'), /Cadastrar rostos/);
});

// ---------------- as 4 opções de batida ----------------
test('servidor: as 4 opções viram entrada/saída e a ordem de hoje decide a próxima', semTs, () => {
  const ini = SERVIDOR.indexOf('// ---- Rosto (conferência 1:1 no tablet)');
  const fim = SERVIDOR.indexOf('// ---- fim: rosto');
  const ctx = vm.createContext({ Math, Number, Array, Infinity });
  vm.runInContext(nodeModule.stripTypeScriptTypes(SERVIDOR.slice(ini, fim)), ctx);
  assert.deepEqual(plano(vm.runInContext('MARCACOES_TABLET', ctx)), {
    entrada: 'entrada',
    saida_almoco: 'saida',
    volta_almoco: 'entrada',
    saida: 'saida',
  });
  assert.deepEqual(
    [0, 1, 2, 3, 4].map((n) => ctx.tipoEsperadoHoje(n)),
    ['entrada', 'saida', 'entrada', 'saida', 'entrada']
  );
  const t = acao('tablet_bater');
  assert.match(
    t,
    /\.gte\('registrado_em', localParaUtc\(diaLocal\(new Date\(\)\.toISOString\(\)\), 0, 0\)\.toISOString\(\)\)/,
    'conta só as batidas de hoje'
  );
  assert.match(t, /if \(!confirmadoRh && tipo !== esperado\) \{/, 'fora da ordem só com o RH');
  assert.ok(t.indexOf('fora_de_ordem') > t.indexOf('if (!decisao.registrar)'), 'primeiro o rosto, depois a ordem');
});

test('tablet: depois do nome aparecem as 4 opções; a escolhida vai para o servidor e aparece no resultado', async () => {
  const m = montar({
    respostas: {
      tablet_bater: {
        registrado: true,
        registro: { tipo: 'saida', registrado_em: '2026-12-09T15:01:00Z' },
        nome: 'João',
        rostoStatus: 'conferido',
      },
    },
  });
  m.run("escolherPessoaTablet('p-joao')");
  assert.equal(m.run('_tab.tela'), 'escolher');
  const html = m.run('renderTelaTablet()');
  for (const r of ['Entrada', 'Saída para o almoço', 'Volta do almoço', 'Saída'])
    assert.ok(html.includes(`>${r}</button>`), r);
  m.run("escolherMarcacaoTablet('saida_almoco')");
  assert.equal(m.run('_tab.tela'), 'camera');
  assert.match(m.run('renderTelaTablet()'), /Saída para o almoço/);
  await m.runA(`await enviarBatidaTablet({ descritor: [], foto: 'x' })`);
  assert.equal(m.reg.chamadas.find((c) => c.action === 'tablet_bater').marcacao, 'saida_almoco');
  assert.match(m.run('renderTelaTablet()'), /Saída para o almoço: registrada às/);
  m.run("escolherMarcacaoTablet('inventada')");
  assert.equal(m.run('_tab.marcacao'), 'saida_almoco', 'opção que não existe é ignorada');
});

test('tablet: marcação fora da ordem não registra, explica qual é a próxima e deixa escolher de novo', async () => {
  const m = montar({
    respostas: {
      tablet_bater: {
        registrado: false,
        motivo: 'fora_de_ordem',
        esperado: 'saida',
        ultima: { tipo: 'entrada', registradoEm: '2026-12-09T11:02:00Z' },
      },
    },
  });
  m.run("escolherPessoaTablet('p-joao'); escolherMarcacaoTablet('volta_almoco');");
  await m.runA(`await enviarBatidaTablet({ descritor: [], foto: 'x' })`);
  assert.equal(m.run('_tab.tela'), 'falhou');
  const html = m.run('renderTelaTablet()');
  assert.match(html, /Marcação fora da ordem/);
  assert.match(html, /uma SAÍDA \(Saída para o almoço ou Saída\)/);
  assert.match(html, /Escolher de novo/);
  assert.match(html, /RH confirmar/);
  m.run('escolherDeNovoTablet()');
  assert.equal(m.run('_tab.tela'), 'escolher');
});

test('tablet: a confirmação do RH leva a opção escolhida', async () => {
  const m = montar({
    respostas: {
      tablet_bater: {
        registrado: true,
        registro: { tipo: 'entrada', registrado_em: '2026-12-09T16:00:00Z' },
        nome: 'João',
        confirmadoRh: true,
      },
    },
  });
  servidorPin(m, '2468');
  m.run(
    "escolherPessoaTablet('p-joao'); escolherMarcacaoTablet('volta_almoco'); _tab.tela = 'falhou'; _tab.falha = 'nao_leu';"
  );
  m.run(
    "pedirPinTablet('confirmar'); digitarPinTablet(2); digitarPinTablet(4); digitarPinTablet(6); digitarPinTablet(8);"
  );
  await m.runA('await confirmarPinTablet()');
  const c = m.reg.chamadas.find((x) => x.action === 'tablet_bater');
  assert.deepEqual([c.marcacao, c.confirmadoRh], ['volta_almoco', true]);
  assert.match(m.run('renderTelaTablet()'), /Volta do almoço: registrada às/);
});

// ---------------- PIN da empresa no servidor ----------------
test('servidor: PIN de 4 a 8 números, sem repetidos nem sequência; guardado como PBKDF2 com sal', semTs, async () => {
  const ini = SERVIDOR.indexOf('// ---- Rosto (conferência 1:1 no tablet)');
  const fim = SERVIDOR.indexOf('// ---- fim: rosto');
  const ctx = vm.createContext({
    Math,
    Number,
    Array,
    Infinity,
    crypto: require('crypto').webcrypto,
    TextEncoder,
    Uint8Array,
  });
  vm.runInContext(nodeModule.stripTypeScriptTypes(SERVIDOR.slice(ini, fim)), ctx);
  for (const ruim of ['123', '123456789', '12a4', '1111', '000000', '1234', '4321', '345678', 4826])
    assert.ok(ctx.problemaNoPinTablet(ruim), String(ruim));
  for (const bom of ['4826', '1357', '90210', '13572468']) assert.equal(ctx.problemaNoPinTablet(bom), null, bom);
  const a = await ctx.resumoDoPin('4826', 'sal-1');
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.equal(await ctx.resumoDoPin('4826', 'sal-1'), a);
  assert.notEqual(await ctx.resumoDoPin('4826', 'sal-2'), a, 'o sal muda o resumo');
  assert.notEqual(await ctx.resumoDoPin('4827', 'sal-1'), a);
  assert.equal(ctx.iguaisSemPressa(a, a), true);
  assert.equal(ctx.iguaisSemPressa(a, a.slice(0, 63) + (a.endsWith('0') ? '1' : '0')), false);
  assert.equal(ctx.iguaisSemPressa(a, a.slice(0, 10)), false);
});

test('servidor: só o Administrador cria o PIN; conferir conta os erros e bloqueia; o RH confirmar exige o PIN', () => {
  assert.match(acao('tablet_pin_definir'), /if \(perfil\.papel !== 'owner'\)\s*return jsonResponse\(/);
  assert.match(acao('tablet_pin_definir'), /const salt = crypto\.randomUUID\(\);/);
  assert.match(acao('tablet_pin_conferir'), /const esc = await escopoPonto\(\);\s*if \(!esc\) return jsonResponse\(/);
  assert.match(SERVIDOR, /const bloquear = falhas >= PIN_TENTATIVAS;/);
  assert.match(SERVIDOR, /Date\.parse\(linha\.bloqueadoAte\) > Date\.now\(\)/);
  assert.match(
    acao('tablet_bater'),
    /if \(confirmadoRh\) \{[\s\S]{0,300}const erroPin = await conferirPinTablet\(body\.pin, filialPin\);[^\n]*\n\s*if \(erroPin\) return erroPin;/
  );
  const status = acao('tablet_pin_status');
  assert.ok(!/hash|salt/.test(status.replace('temPin: !!linha.hash', '')), 'o resumo do PIN nunca sai do servidor');
});

test('banco principal: o SQL 51 cria as colunas do PIN (só o servidor lê) e pode rodar de novo', async () => {
  const b = await criarBancoReal({ com45: true, com50: true, com51: true });
  await b.db.exec(ler('sql/51-ponto-pin-tablet.sql'));
  const cols = (
    await b.ver(
      "select column_name from information_schema.columns where table_name = 'empresa_ponto_seguranca' and column_name like 'pin_tablet%' order by 1"
    )
  ).map((r) => r.column_name);
  assert.deepEqual(cols, [
    'pin_tablet_bloqueado_ate',
    'pin_tablet_definido_em',
    'pin_tablet_definido_por',
    'pin_tablet_falhas',
    'pin_tablet_hash',
    'pin_tablet_salt',
  ]);
  await b.db.exec(`insert into empresa_ponto_seguranca (empresa_id) values ('${ID.empresaA}')`);
  assert.equal(
    (await b.ver(`select pin_tablet_falhas from empresa_ponto_seguranca where empresa_id = '${ID.empresaA}'`))[0]
      .pin_tablet_falhas,
    0
  );
  await b.dentro(async () => {
    const r = await b.como(ID.ownerA).q('select pin_tablet_hash from empresa_ponto_seguranca');
    assert.equal(r.rows.length, 0, 'nem o Administrador lê o resumo pelo navegador');
  });
});

test('tablet antigo (PIN guardado no aparelho): enquanto a empresa não tem PIN, o PIN antigo ainda sai do modo tablet', async () => {
  const hash = require('crypto').createHash('sha256').update('emp-1:2580').digest('hex');
  const m = montar({ guardado: JSON.stringify({ empresaId: 'emp-1', pinHash: hash }) });
  m.ctx.sb.functions.invoke = async () => ({
    data: { error: 'O Administrador ainda não criou o PIN do tablet.', codigo: 'sem_pin' },
  });
  assert.equal(m.run('modoTabletAtivo()'), true);
  m.run("pedirPinTablet('sair'); digitarPinTablet(1); digitarPinTablet(2); digitarPinTablet(1); digitarPinTablet(2);");
  await m.runA('await confirmarPinTablet()');
  assert.equal(m.run('modoTabletAtivo()'), true, 'PIN antigo errado: continua');
  m.run('digitarPinTablet(2); digitarPinTablet(5); digitarPinTablet(8); digitarPinTablet(0);');
  await m.runA('await confirmarPinTablet()');
  assert.equal(m.run('modoTabletAtivo()'), false);
  // empresa COM PIN: o PIN antigo não vale mais
  const n2 = montar({ guardado: JSON.stringify({ empresaId: 'emp-1', pinHash: hash }) });
  servidorPin(n2, '7391');
  n2.run("pedirPinTablet('sair'); digitarPinTablet(2); digitarPinTablet(5); digitarPinTablet(8); digitarPinTablet(0);");
  await n2.runA('await confirmarPinTablet()');
  assert.equal(n2.run('modoTabletAtivo()'), true);
});

// ---------------- "Mais opções" dentro do tablet ----------------
test('Mais opções: só com o PIN; abre justificativas, motoristas, espelho e (RH) filiais dentro do tablet', async () => {
  const m = montar({ guardado: JSON.stringify({ empresaId: 'emp-1', ativo: true }) });
  servidorPin(m, '2580');
  for (const f of [
    'js/61-jornada-dia.js',
    'js/62-folgas-feriados.js',
    'js/64-espelho-ponto.js',
    'js/65-em-rota.js',
    'js/38-justificativas.js',
    'js/66-justificativas-rh.js',
    'js/67-filiais.js',
  ])
    vm.runInContext(ler(f), m.ctx, { filename: f });
  m.run("_filiais = []; var _perfisEmpresa = []; hojeLocalISO = () => '2026-12-10'; _justifPendJaCarregou = true;");
  assert.match(m.run('pageTabletPonto()'), /pedirPinTablet\('gestao'\)">Mais opções/);
  m.run("abrirOpcaoGestaoTablet('justificativas')");
  assert.equal(m.run('_tab.tela'), 'pin', 'sem o PIN, pede o PIN');
  m.run(
    "pedirPinTablet('gestao'); digitarPinTablet(1); digitarPinTablet(1); digitarPinTablet(1); digitarPinTablet(1);"
  );
  await m.runA('await confirmarPinTablet()');
  assert.equal(m.run('_tab.tela'), 'pin', 'PIN errado não abre');
  m.run('digitarPinTablet(2); digitarPinTablet(5); digitarPinTablet(8); digitarPinTablet(0);');
  await m.runA('await confirmarPinTablet()');
  assert.equal(m.run('_tab.tela'), 'gestao');
  const menu = m.run('renderTelaTablet()');
  for (const r of [
    'Cadastrar rostos',
    'Justificativas',
    'Motoristas em rota',
    'Espelho de ponto',
    'Filiais',
    'Sair do modo tablet',
  ])
    assert.ok(menu.includes(r), r);
  for (const [id, titulo] of [
    ['justificativas', 'Justificativas'],
    ['em_rota', 'Motoristas em rota'],
    ['espelho', 'Espelho de ponto'],
    ['filiais', 'Filiais'],
  ]) {
    m.run(`abrirOpcaoGestaoTablet('${id}')`);
    const html = m.run('renderTelaTablet()');
    assert.match(html, new RegExp(`<h1>${titulo}</h1>`), id);
    assert.match(html, /Voltar ao início/);
  }
  // 5 minutos parado: volta para a lista e pede o PIN de novo
  m.run('_gestaoAte = Date.now() - 1');
  m.run("abrirOpcaoGestaoTablet('espelho')");
  assert.equal(m.run('_tab.tela'), 'pin');
  assert.equal(m.run('_tab.pinPara'), 'gestao');
});

test('Mais opções: o responsável de filial não vê "Filiais"', () => {
  const m = montar({ papel: 'colaborador', guardado: JSON.stringify({ empresaId: 'emp-1', ativo: true }) });
  vm.runInContext(ler('js/67-filiais.js'), m.ctx);
  m.run("_filiais = [{ id: 'F1', nome: 'Filial', responsavel_perfil_id: 'dono', ativa: true }];");
  const ids = plano(m.run('opcoesGestaoTablet().map((o) => o.id)'));
  assert.deepEqual(ids, ['rostos', 'conferencia', 'justificativas', 'em_rota', 'espelho']);
  m.run("_gestaoAte = Date.now() + 60000; abrirOpcaoGestaoTablet('filiais')");
  assert.notEqual(m.run('_tab.pagina'), 'filiais');
});

test('v0.142.4: "Mais opções" tem os dois botões: Voltar ao início (volta para os nomes) e Sair do modo tablet', async () => {
  const m = montar({ guardado: JSON.stringify({ empresaId: 'emp-1', ativo: true }) });
  m.run("_gestaoAte = Date.now() + 60000; _tab.tela = 'gestao';");
  const html = m.run('renderTelaTablet()');
  assert.match(
    html,
    /class="tab-gestao-saidas"[\s\S]*voltarListaTablet\(\)">Voltar ao início[\s\S]*sairDoModoTablet\(\)">Sair do modo tablet/
  );
  assert.doesNotMatch(html, /Voltar ao ponto/);
  m.run("_tab.tela = 'gestao'; _gestaoAte = 0; voltarListaTablet();");
  assert.equal(m.run('_tab.tela'), 'lista');
  assert.ok(m.run('modoTabletAtivo()'), 'Voltar ao início não sai do modo tablet');
});
