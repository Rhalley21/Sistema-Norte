// =========================================================================
// Filiais (v0.142.0): o banco (sql/52 num Postgres de verdade), o servidor (escopo do responsável) e as telas.
// O responsável da filial faz o ponto completo SÓ das pessoas da filial dele.
// =========================================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { criarBancoReal, ID } = require('./helpers/banco-real.js');
const { criarContextoBase } = require('./helpers/carregar-arquivos.js');

const raiz = path.join(__dirname, '..');
const ler = (f) => fs.readFileSync(path.join(raiz, f), 'utf8');
const plano = (x) => JSON.parse(JSON.stringify(x));
const SERVIDOR = ler('supabase/functions/ponto/index.ts');
const acao = (nome) => {
  const i = SERVIDOR.indexOf(`if (action === '${nome}') {`);
  return SERVIDOR.slice(i, SERVIDOR.indexOf('\n    if (action === ', i + 10));
};

let bancoP;
const banco = () => (bancoP ||= criarBancoReal({ com45: true, com49: true, com52: true }));
const FIL = 'aaaaaaaa-1111-4000-8000-000000000001';

async function preparar(b) {
  await b.db.exec(
    `insert into filiais (id, empresa_id, nome, responsavel_perfil_id) values ('${FIL}', '${ID.empresaA}', 'Filial Campinas', '${ID.colabA}')`
  );
  await b.db.exec(`update dados_sistema set payload = jsonb_set(payload, '{colaboradores}', '[
    {"id":"c1","nome":"Motorista da filial","perfilId":"${ID.liderA}","filialId":"${FIL}"},
    {"id":"c2","nome":"Da matriz","perfilId":"${ID.rhA}"}]'::jsonb)
    || jsonb_build_object('pontoEscala', jsonb_build_object('rotas', '[{"id":"m1","perfilId":"${ID.rhA}","inicio":"2026-12-01","fim":"2026-12-02"}]'::jsonb))
    where empresa_id = '${ID.empresaA}'`);
}
const rotasGravadas = async (b) =>
  (
    await b.ver(`select payload #> '{pontoEscala,rotas}' as r from dados_sistema where empresa_id = '${ID.empresaA}'`)
  )[0].r;

test('banco: só Administrador e RH criam filial; todos da empresa leem; outra empresa não vê', async () => {
  const b = await banco();
  await b.dentro(async () => {
    const ok = await b.como(ID.rhA).q(`insert into filiais (empresa_id, nome) values ('${ID.empresaA}', 'Filial X')`);
    assert.equal(ok.ok, true, ok.erro);
    const nao = await b
      .como(ID.colabA)
      .q(`insert into filiais (empresa_id, nome) values ('${ID.empresaA}', 'Filial Y')`);
    assert.equal(nao.ok, false, 'colaborador não cria filial');
    const le = await b.como(ID.colabA).q('select nome from filiais');
    assert.deepEqual(
      le.rows.map((r) => r.nome),
      ['Filial X']
    );
    const outra = await b.como(ID.ownerB).q('select nome from filiais');
    assert.equal(outra.rows.length, 0);
    const resp = await b
      .como(ID.rhA)
      .q(`update filiais set responsavel_perfil_id = '${ID.colabB}' where nome = 'Filial X'`);
    assert.equal(resp.ok, false, 'responsável de outra empresa é recusado');
    const pin = await b.como(ID.ownerA).q('select * from filiais_pin');
    assert.ok(!pin.ok || pin.rows.length === 0, 'o PIN das filiais o navegador não lê');
  });
});

test('banco: o responsável grava as rotas SÓ da filial dele; as da matriz ficam como estavam', async () => {
  const b = await banco();
  await b.dentro(async () => {
    await preparar(b);
    const rota = { id: 'f1', perfilId: ID.liderA, inicio: '2026-12-14', fim: '2026-12-16', obs: 'Campinas' };
    const r = await b.como(ID.colabA).q('select filial_salvar_rotas($1::jsonb) as r', [JSON.stringify([rota])]);
    assert.equal(r.ok, true, r.erro);
    const gravadas = await rotasGravadas(b);
    assert.deepEqual(gravadas.map((x) => x.id).sort(), ['f1', 'm1']);
    const fora = await b
      .como(ID.colabA)
      .q('select filial_salvar_rotas($1::jsonb)', [JSON.stringify([{ ...rota, perfilId: ID.rhA }])]);
    assert.equal(fora.ok, false, 'pessoa de fora da filial é recusada');
    const datas = await b
      .como(ID.colabA)
      .q('select filial_salvar_rotas($1::jsonb)', [JSON.stringify([{ ...rota, fim: '2026-12-01' }])]);
    assert.equal(datas.ok, false, 'fim antes do início é recusado');
    const naoResp = await b.como(ID.liderA).q('select filial_salvar_rotas($1::jsonb)', [JSON.stringify([])]);
    assert.equal(naoResp.ok, false, 'quem não é responsável não grava');
    const limpar = await b.como(ID.colabA).q('select filial_salvar_rotas($1::jsonb)', ['[]']);
    assert.equal(limpar.ok, true);
    assert.deepEqual(
      (await rotasGravadas(b)).map((x) => x.id),
      ['m1'],
      'limpar a filial não mexe na matriz'
    );
  });
});

test('banco: o SQL 52 pode rodar de novo', async () => {
  const b = await banco();
  await b.db.exec(ler('sql/52-filiais-ponto.sql'));
  const n = await b.ver("select count(*)::int as n from migrations_aplicadas where arquivo = '52-filiais-ponto.sql'");
  assert.equal(n[0].n, 1);
});

test('servidor: o responsável só alcança as pessoas da filial em todas as ações do ponto', () => {
  assert.match(SERVIDOR, /c && c\.filialId === filialId && c\.perfilId && !c\.inativo/);
  assert.match(
    acao('semana'),
    /registros\.push\(\.\.\.\(parte \|\| \[\]\)\.filter\(\(r\) => podeCuidarDe\(esc, r\.perfil_id\)\)\)/
  );
  assert.match(SERVIDOR, /abonos: \(data \|\| \[\]\)\.filter\(\(a\) => podeCuidarDe\(esc, a\.perfil_id\)\)/);
  assert.match(acao('justificativa_pendentes'), /podeCuidarDe\(escJ, j\.perfil_id\)/);
  assert.match(acao('justificativa_decidir'), /if \(!jAlvo \|\| !podeCuidarDe\(escD, jAlvo\.perfil_id\)\)/);
  assert.match(acao('tablet_bater'), /if \(!podeCuidarDe\(esc, pessoa\.id\)\) return jsonResponse\(/);
  assert.match(acao('rosto_cadastrar'), /if \(!podeCuidarDe\(esc, pessoa\.id\)\) return jsonResponse\(/);
  assert.match(SERVIDOR, /if \(!esc\.tudo\) return esc\.filialId;/, 'o responsável só usa o PIN da filial dele');
  assert.match(
    acao('tablet_pin_definir'),
    /if \(perfil\.papel !== 'owner'\)/,
    'só o Administrador cria PIN (de filial também)'
  );
});

function montar({ papel = 'colaborador', perfil = 'resp' } = {}) {
  const ctx = criarContextoBase({});
  vm.runInContext(
    `var empresaIdAtual = 'e'; var meuPerfilId = '${perfil}'; var meuPapelReal = '${papel}'; var pontoHabilitado = true; var somentePonto = false; var souSuperAdmin = false;`,
    ctx
  );
  for (const f of [
    'js/02-core-helpers.js',
    'js/61-jornada-dia.js',
    'js/05-navigation.js',
    'js/62-folgas-feriados.js',
    'js/63-tablet-ponto.js',
    'js/64-espelho-ponto.js',
    'js/65-em-rota.js',
    'js/66-justificativas-rh.js',
    'js/67-filiais.js',
  ])
    vm.runInContext(ler(f), ctx, { filename: f });
  const reg = { toasts: [], rpcs: [], auditoria: [] };
  Object.assign(ctx, {
    showToast: (m) => reg.toasts.push(m),
    render: () => {},
    confirm: () => true,
    registrarAuditoria: (e, d) => reg.auditoria.push([e, d]),
    cabecalhoTela: ({ titulo }) => `<h1>${titulo}</h1>`,
  });
  ctx.sb = {
    rpc: async (nome, args) => (reg.rpcs.push([nome, args]), { error: null }),
    functions: { invoke: async () => ({ data: {} }) },
  };
  vm.runInContext(
    `_filiais = [{ id: 'F1', nome: 'Filial Campinas', responsavel_perfil_id: 'resp', ativa: true }, { id: 'F2', nome: 'Filial Sorocaba', responsavel_perfil_id: 'outro', ativa: true }];
     hojeLocalISO = () => '2026-12-10'; var _perfisEmpresa = [{ id: 'resp', nome: 'Responsável' }];
     Object.assign(state, { colaboradores: [
       { id: 'c1', nome: 'Zé da filial', perfilId: 'p1', filialId: 'F1', motorista: true },
       { id: 'c2', nome: 'Ana da matriz', perfilId: 'p2', motorista: true },
       { id: 'c3', nome: 'Bia de Sorocaba', perfilId: 'p3', filialId: 'F2' } ],
       pontoEscala: { feriados: [], folgas: [], rotas: [{ id: 'm1', perfilId: 'p2', inicio: '2026-12-01', fim: '2026-12-02' }] } });`,
    ctx
  );
  return {
    ctx,
    reg,
    run: (c) => vm.runInContext(c, ctx),
    runA: (c) => vm.runInContext(`(async () => { ${c} })()`, ctx),
  };
}

test('responsável: vê no menu as telas do ponto da filial (e não as do RH)', () => {
  const m = montar();
  assert.equal(m.run('souResponsavelFilial()'), true);
  const ids = plano(m.run('stepsVisiveis().map((s) => s.id)'));
  for (const id of ['tablet_ponto', 'justificativas_ponto', 'em_rota', 'espelho_ponto', 'conferencia_ponto'])
    assert.ok(ids.includes(id), id); // v0.143.5: a Conferência de ponto também (só a filial dele)
  for (const id of ['filiais', 'folgas_ponto']) assert.ok(!ids.includes(id), id);
  const comum = montar({ perfil: 'ninguem' });
  assert.ok(
    !plano(comum.run('stepsVisiveis().map((s) => s.id)')).includes('tablet_ponto'),
    'quem não é responsável não vê'
  );
});

test('responsável: tablet, justificativas, espelho e motoristas só com as pessoas da filial', () => {
  const m = montar();
  assert.equal(m.run('filialDoTabletAtual()'), 'F1');
  assert.deepEqual(plano(m.run('pessoasDoTablet().map((p) => p.nome)')), ['Zé da filial']);
  assert.deepEqual(plano(m.run('pessoasParaCadastro().map((p) => p.nome)')), ['Zé da filial']);
  assert.deepEqual(plano(m.run("pessoasParaJustificativa('').map((c) => c.nome)")), ['Zé da filial']);
  assert.deepEqual(plano(m.run('pessoasDoEspelho().map((c) => c.nome)')), ['Zé da filial']);
  assert.deepEqual(plano(m.run('motoristasDoPonto().map((c) => c.nome)')), ['Zé da filial']);
  const html = m.run('pageEmRota()');
  assert.ok(
    !/Ana da matriz/.test(html) && !/Não é motorista/.test(html),
    'não mexe em quem é motorista nem vê a matriz'
  );
});

test('responsável: marcar em rota grava pela função do banco só as rotas da filial', async () => {
  const m = montar();
  m.ctx.document.getElementById = (id) =>
    ({
      rota_pessoa: { value: 'p1' },
      rota_inicio: { value: '2026-12-14' },
      rota_fim: { value: '2026-12-15' },
      rota_obs: { value: '' },
    })[id] || null;
  await m.runA('await adicionarRota()');
  const [nome, args] = m.reg.rpcs[0];
  assert.equal(nome, 'filial_salvar_rotas');
  assert.deepEqual(
    plano(args.p_rotas).map((r) => r.perfilId),
    ['p1']
  );
  assert.deepEqual(
    plano(m.run('state.pontoEscala.rotas.map((r) => r.perfilId).sort()')),
    ['p1', 'p2'],
    'a rota da matriz continua'
  );
});

test('Administrador/RH: veem todos; escolhem a filial do tablet; tela Filiais', () => {
  const m = montar({ papel: 'rh', perfil: 'rh1' });
  assert.equal(m.run('souResponsavelFilial()'), false);
  const rhResp = montar({ papel: 'rh', perfil: 'resp' }); // RH que também é responsável de filial: continua vendo todos
  assert.equal(rhResp.run('souResponsavelFilial()'), false);
  // v0.142.4: o tablet da matriz mostra só quem é da matriz, como o de cada filial
  assert.deepEqual(plano(rhResp.run('pessoasDoTablet().map((p) => p.nome)')), ['Ana da matriz']);
  assert.deepEqual(plano(m.run('pessoasDoTablet().map((p) => p.nome)')), ['Ana da matriz']);
  assert.deepEqual(plano(m.run('pessoasParaCadastro().map((p) => p.nome)')), ['Ana da matriz']);
  m.run("escolherFilialTablet('F2')");
  assert.deepEqual(plano(m.run('pessoasDoTablet().map((p) => p.nome)')), ['Bia de Sorocaba']);
  m.run("escolherFilialTablet('')");
  assert.deepEqual(plano(m.run('pessoasDoTablet().map((p) => p.nome)')), ['Ana da matriz']);
  // filial desativada: quem era dela volta para o tablet da matriz
  m.run("_filiais.find((f) => f.id === 'F2').ativa = false");
  assert.deepEqual(plano(m.run('pessoasDoTablet().map((p) => p.nome)')), ['Ana da matriz', 'Bia de Sorocaba']);
  m.run("_filiais.find((f) => f.id === 'F2').ativa = true");
  // as telas de gestão do RH (espelho, justificativas) continuam com a empresa toda
  assert.equal(m.run('pessoasDoEspelho().length'), 3);
  const html = m.run('pageFiliais()');
  assert.match(html, /Filial Campinas[\s\S]*Filial Sorocaba/);
  assert.match(html, /Quem trabalha em cada filial/);
  assert.match(html, /O PIN do tablet da filial é criado pelo Administrador/, 'RH não cria PIN');
  m.run("atribuirFilial('c2', 'F1')");
  assert.equal(m.run('state.colaboradores[1].filialId'), 'F1');
  const dono = montar({ papel: 'owner', perfil: 'dono' });
  assert.match(dono.run('pageFiliais()'), /Criar PIN/);
});

test('ligações: menu, rotas, login e página', () => {
  assert.match(
    ler('js/05-navigation.js'),
    /id: 'filiais',\s*label: 'Filiais',\s*group: 'Pessoas',\s*papeis: \['owner', 'rh'\]/
  );
  assert.match(
    ler('js/05-navigation.js'),
    /if \(s\.tambemResponsavelFilial && typeof souResponsavelFilial === 'function' && souResponsavelFilial\(\)\) return true;/
  );
  assert.match(ler('js/07-router-dashboard.js'), /case 'filiais':\s*return pontoHabilitado\s*\? pageFiliais\(\)/);
  assert.match(ler('js/19-auth.js'), /await carregarFiliais\(\)/);
  assert.match(ler('app.html'), /js\/67-filiais\.js/);
});

test('v0.142.4 servidor: cada tablet só bate o ponto das pessoas dele (matriz ou filial)', () => {
  const ts = require('node:module').stripTypeScriptTypes;
  const i = SERVIDOR.indexOf('function mesmaFilialDoTablet');
  const fn = vm.runInNewContext(
    `(${ts(SERVIDOR.slice(i, SERVIDOR.indexOf('\n}\n', i) + 2)).replace('function mesmaFilialDoTablet', 'function')})`
  );
  assert.equal(fn(null, null), true, 'matriz com pessoa da matriz');
  assert.equal(fn(null, 'F1'), false, 'matriz com pessoa de filial: recusa');
  assert.equal(fn('F1', null), false, 'filial com pessoa da matriz: recusa');
  assert.equal(fn('F1', 'F1'), true);
  assert.equal(fn('F1', 'F2'), false);
  const bater = acao('tablet_bater');
  assert.match(bater, /if \('filialId' in body\)/, 'só confere quando o tablet diz de onde é (site antigo continua)');
  assert.match(bater, /filialAtivaDaPessoa\(pessoa\.id\)/);
  assert.match(bater, /mesmaFilialDoTablet\(doTablet, daPessoa\)/);
  assert.match(bater, /codigo: 'outro_tablet'/);
  assert.ok(bater.indexOf("'filialId' in body") < bater.indexOf('const confirmadoRh'), 'confere antes de registrar');
  assert.match(
    SERVIDOR,
    /from\('filiais'\)\.select\('id'\)\.eq\('id', id\)\.eq\('empresa_id', perfil\.empresa_id\)\.eq\('ativa', true\)/
  );
  // o tablet manda de onde é nas duas batidas (rosto e confirmação do RH)
  const cli = ler('js/63-tablet-ponto.js');
  assert.equal((cli.match(/action: 'tablet_bater',[\s\S]{0,200}?filialId: filialDoTabletAtual\(\)/g) || []).length, 2);
});

// ---------------- v0.143.5: Conferência de ponto nas filiais ----------------
function comConferencia(opts) {
  const m = montar(opts);
  vm.runInContext(ler('js/32-page-conferencia-ponto.js'), m.ctx, { filename: 'js/32-page-conferencia-ponto.js' });
  Object.assign(m.ctx, {
    renderSecaoAprovacaoJustificativas: () => '<section>JUSTIFICATIVAS</section>',
    renderSecaoSubstituto: () => '<section>SUBSTITUTO</section>',
    renderSecaoCompetencias: () => '<section>COMPETENCIAS</section>',
    renderRostoPendentes: () => '',
    renderCardEspelhoPonto: () => '',
    dataLocalISO: (d) => d.toISOString().slice(0, 10),
  });
  m.run(`_confJaCarregou = true; _confRegistros = [
    { id: 'r1', perfil_id: 'p1', nome: 'Zé da filial', tipo: 'entrada', registrado_em: '2026-12-10T11:00:00Z', validado_qr: false, selfieUrl: null },
    { id: 'r2', perfil_id: 'p2', nome: 'Ana da matriz', tipo: 'entrada', registrado_em: '2026-12-10T11:05:00Z', validado_qr: false, selfieUrl: null },
    { id: 'r3', perfil_id: 'p3', nome: 'Bia de Sorocaba', tipo: 'saida', registrado_em: '2026-12-10T20:00:00Z', validado_qr: false, selfieUrl: null } ];`);
  return m;
}

test('conferência na filial: o responsável vê a filial dele, sem fechar o mês nem substituto', () => {
  const m = comConferencia();
  const html = m.run('pageConferenciaPonto()');
  assert.match(html, /Batidas das pessoas da <b>Filial Campinas<\/b>/);
  assert.match(html, /JUSTIFICATIVAS/, 'aprova as justificativas da filial');
  assert.doesNotMatch(html, /COMPETENCIAS/, 'fechar o mês é da empresa toda');
  assert.doesNotMatch(html, /SUBSTITUTO/);
  assert.doesNotMatch(html, /id="conf_onde"/, 'o filtro matriz/filial é do RH');
});

test('conferência: Administrador/RH escolhem matriz, uma filial ou todas', () => {
  const m = comConferencia({ papel: 'rh', perfil: 'rh1' });
  let html = m.run('pageConferenciaPonto()');
  assert.match(html, /COMPETENCIAS/);
  assert.match(
    html,
    /id="conf_onde"[\s\S]*Matriz e filiais[\s\S]*Só a matriz[\s\S]*Filial Campinas[\s\S]*Filial Sorocaba/
  );
  const nomes = () => plano(m.run('confRegistrosVisiveis().map((r) => r.nome)'));
  assert.deepEqual(nomes(), ['Zé da filial', 'Ana da matriz', 'Bia de Sorocaba']);
  m.run("_confOnde = 'matriz'");
  assert.deepEqual(nomes(), ['Ana da matriz']);
  m.run("_confOnde = 'F1'");
  assert.deepEqual(nomes(), ['Zé da filial']);
  html = m.run('pageConferenciaPonto()');
  assert.match(html, /Zé da filial/);
  assert.doesNotMatch(html, /Ana da matriz|Bia de Sorocaba/);
  // filial desativada: quem era dela conta como matriz
  m.run("_filiais.find((f) => f.id === 'F2').ativa = false; _confOnde = 'matriz'");
  assert.deepEqual(nomes(), ['Ana da matriz', 'Bia de Sorocaba']);
  // empresa sem filiais: nem mostra o filtro
  m.run('_filiais = []');
  assert.doesNotMatch(m.run('pageConferenciaPonto()'), /id="conf_onde"/);
});

test('conferência: está no Mais opções do tablet (para o RH e para o responsável da filial)', () => {
  for (const papel of ['colaborador', 'rh']) {
    const m = comConferencia({ papel, perfil: papel === 'rh' ? 'rh1' : 'resp' });
    const ids = plano(m.run('opcoesGestaoTablet().map((o) => o.id)'));
    assert.ok(ids.includes('conferencia'), papel);
    assert.match(m.run("paginaGestaoTablet('conferencia')"), /Conferência de Ponto/);
  }
});

test('conferência no servidor: responsável só recebe as batidas da filial dele; de 1000 em 1000', () => {
  const a = acao('conferencia');
  assert.match(a, /const esc = await escopoPonto\(\);\s*if \(!esc\) return jsonResponse/);
  assert.doesNotMatch(a, /perfil\.papel !== 'owner' && perfil\.papel !== 'rh'/, 'não barra mais o responsável');
  assert.match(a, /const registros = todos\.filter\(\(r\) => podeCuidarDe\(esc, r\.perfil_id\)\);/);
  assert.match(a, /\.range\(de, de \+ 999\)/);
  assert.ok(a.indexOf('podeCuidarDe(esc') < a.indexOf('createSignedUrl'), 'filtra antes de gerar o link das fotos');
});
