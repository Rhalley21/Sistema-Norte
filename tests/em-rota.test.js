// =========================================================================
// Motoristas em rota (v0.140.0): a regra do dia (js/61 e a cópia no servidor), o espelho e a folha em papel, e a tela
// em que o RH marca o período em rota (js/65).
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

const U = { entrada: '08:00', saida: '17:00', almocoInicio: '12:00', almocoFim: '13:00' };
const J = { ...U, toleranciaMin: 10, semana: { 0: null, 1: U, 2: U, 3: U, 4: U, 5: U, 6: null } };
const ESCALA = {
  feriados: [{ id: 'f', data: '2026-12-25', nome: 'Natal' }],
  folgas: [],
  rotas: [{ id: 'r1', perfilId: 'mot', inicio: '2026-12-14', fim: '2026-12-16', obs: 'Campinas' }],
};
const cli = carregarArquivos(['js/02-core-helpers.js', 'js/61-jornada-dia.js']);
const jd = (dia, perfil = 'mot', escala = ESCALA) =>
  plano(
    vm.runInContext(
      `jornadaDoDia(${JSON.stringify(J)}, '${dia}', ${JSON.stringify(escala)}, ${JSON.stringify(perfil)})`,
      cli
    )
  );

test('regra: dentro do período em rota o dia ganha emRota (com o destino); fora dele e para outra pessoa, não', () => {
  assert.deepEqual(jd('2026-12-15'), {
    trabalha: true,
    motivo: 'normal',
    ...U,
    toleranciaMin: 10,
    emRota: true,
    obsRota: 'Campinas',
  });
  for (const d of ['2026-12-14', '2026-12-16']) assert.equal(jd(d).emRota, true, d);
  assert.equal(jd('2026-12-13').emRota, undefined);
  assert.equal(jd('2026-12-17').emRota, undefined);
  assert.equal(jd('2026-12-15', 'outro').emRota, undefined);
  assert.equal(jd('2026-12-15', null).emRota, undefined);
  assert.equal(vm.runInContext(`minutosDaJornadaDoDia(${JSON.stringify(jd('2026-12-15'))})`, cli), 480);
  assert.equal(
    vm.runInContext(`minutosDaJornadaDoDia(${JSON.stringify(jd('2026-12-13'))})`, cli),
    0,
    'domingo de descanso'
  );
});

test('servidor faz igual (o banco de horas não pode discordar da tela)', semTs, () => {
  const origem = ler('supabase/functions/ponto/index.ts');
  const trecho = (a, b) => origem.slice(origem.indexOf(a), origem.indexOf(b, origem.indexOf(a)));
  const ctx = vm.createContext({ Date, Math, Number, String, Array, Set, Object });
  vm.runInContext(
    nodeModule.stripTypeScriptTypes(
      trecho('// ---- Fuso horário (Brasil)', '// ---- fim: fuso horário') +
        trecho('// ---- Jornada do dia', '// Texto digitado por usuários')
    ),
    ctx
  );
  for (let d = 10; d <= 20; d++)
    for (const p of ['mot', 'outro', null]) {
      const dia = `2026-12-${d}`;
      assert.deepEqual(plano(ctx.jornadaDoDia(J, dia, ESCALA, p)), jd(dia, p), `${dia} ${p}`);
    }
});

test('espelho: dia em rota sem batida conta as horas da jornada e não é falta; com batida valem as batidas', () => {
  const c = carregarArquivos([
    'js/02-core-helpers.js',
    'js/61-jornada-dia.js',
    'js/29-page-ponto.js',
    'js/64-espelho-ponto.js',
  ]);
  const regs = ['08:00', '12:00', '13:00', '18:00'].map((h, i) => ({
    tipo: i % 2 ? 'saida' : 'entrada',
    registrado_em: new Date(`2026-12-16T${h}:00-03:00`).toISOString(),
  }));
  const e = plano(
    vm.runInContext(
      `montarEspelho({ jornada: ${JSON.stringify(J)}, perfilId: 'mot', admissao: '', registros: ${JSON.stringify(regs)}, abonos: {},
        competencia: '2026-12', escala: ${JSON.stringify(ESCALA)}, hojeISO: '2026-12-31' })`,
      c
    )
  );
  const L = Object.fromEntries(e.linhas.map((l) => [l.dia.slice(8), l]));
  assert.equal(L['14'].trabalhado, '8h00');
  assert.match(L['14'].obs, /Em rota: Campinas/);
  assert.ok(!/Sem marcação/.test(L['14'].obs));
  assert.equal(L['16'].trabalhado, '9h00', 'com batida, valem as batidas');
  assert.match(L['16'].obs, /Em rota/);
  assert.match(L['17'].obs, /Sem marcação/, 'fora da rota, sem batida é falta');
  assert.equal(e.totais.diasEmRota, 2);
});

test('folha em papel: dia em rota não aparece como "sem marcação"', () => {
  const c = carregarArquivos(['js/61-jornada-dia.js', 'js/42-page-folha-papel.js']);
  const r = plano(
    vm.runInContext(`folhaResumo([], ${JSON.stringify(J)}, '2026-12', ${JSON.stringify(ESCALA)}, 'mot')`, c)
  );
  assert.ok(!r.semRegistro.includes(14) && !r.semRegistro.includes(15) && !r.semRegistro.includes(16));
  assert.ok(r.semRegistro.includes(17));
});

function montar(campos = {}) {
  const ctx = criarContextoBase({});
  vm.runInContext(
    "var empresaIdAtual = 'e'; var meuPerfilId = 'rh'; var meuPapelReal = 'rh'; var pontoHabilitado = true;",
    ctx
  );
  for (const f of ['js/02-core-helpers.js', 'js/61-jornada-dia.js', 'js/62-folgas-feriados.js', 'js/65-em-rota.js'])
    vm.runInContext(ler(f), ctx, { filename: f });
  const reg = { toasts: [], auditoria: [], confirmar: true };
  Object.assign(ctx, {
    showToast: (m) => reg.toasts.push(m),
    render: () => {},
    confirm: () => reg.confirmar,
    registrarAuditoria: (e, d) => reg.auditoria.push([e, d]),
    cabecalhoTela: ({ titulo }) => `<h1>${titulo}</h1>`,
  });
  ctx.document.getElementById = (id) => (id in campos ? { value: campos[id] } : null);
  vm.runInContext(
    `hojeLocalISO = () => '2026-12-10';
     Object.assign(state, { colaboradores: [
      { id: 'c1', nome: 'Zé <Motorista>', perfilId: 'mot', motorista: true }, { id: 'c2', nome: 'Ana', perfilId: 'ana' },
      { id: 'c3', nome: 'Desligado', perfilId: 'x', motorista: true, inativo: true } ] }); delete state.pontoEscala;`,
    ctx
  );
  return { ctx, reg, campos, run: (c) => vm.runInContext(c, ctx) };
}

test('tela: marca o período, recusa datas trocadas, período longo e rota que se sobrepõe; remove com confirmação', () => {
  const m = montar({ rota_pessoa: 'mot', rota_inicio: '2026-12-14', rota_fim: '2026-12-16', rota_obs: 'Campinas' });
  m.run('adicionarRota()');
  assert.deepEqual(plano(m.run('state.pontoEscala.rotas.map((r) => [r.perfilId, r.inicio, r.fim, r.obs])')), [
    ['mot', '2026-12-14', '2026-12-16', 'Campinas'],
  ]);
  m.run('adicionarRota()');
  assert.match(m.reg.toasts.at(-1), /já está em rota de 14\/12\/2026 a 16\/12\/2026/);
  Object.assign(m.campos, { rota_inicio: '2026-12-20', rota_fim: '2026-12-19' });
  m.run('adicionarRota()');
  assert.match(m.reg.toasts.at(-1), /não pode ser antes/);
  Object.assign(m.campos, { rota_inicio: '2026-12-20', rota_fim: '2027-03-20' });
  m.run('adicionarRota()');
  assert.match(m.reg.toasts.at(-1), /no máximo 62 dias/);
  Object.assign(m.campos, { rota_pessoa: 'ana', rota_inicio: '2026-12-20', rota_fim: '2026-12-20' });
  m.run('adicionarRota()');
  assert.match(m.reg.toasts.at(-1), /Escolha o motorista/, 'só quem está marcado como motorista');
  assert.equal(m.run('state.pontoEscala.rotas.length'), 1);
  const id = m.run('state.pontoEscala.rotas[0].id');
  m.reg.confirmar = false;
  m.run(`removerRota('${id}')`);
  assert.equal(m.run('state.pontoEscala.rotas.length'), 1);
  m.reg.confirmar = true;
  m.run(`removerRota('${id}')`);
  assert.equal(m.run('state.pontoEscala.rotas.length'), 0);
  assert.ok(
    m.reg.auditoria.some(([e]) => e === 'ponto.rota_marcada') &&
      m.reg.auditoria.some(([e]) => e === 'ponto.rota_removida')
  );
});

test('tela: lista motoristas ativos com acesso, mostra quem está em rota hoje, marca e desmarca motorista; nomes escapados', () => {
  const m = montar({ rota_pessoa: 'mot', rota_inicio: '2026-12-09', rota_fim: '2026-12-11' });
  m.run('adicionarRota()');
  const html = m.run('pageEmRota()');
  assert.match(html, /Zé &lt;Motorista&gt;/);
  assert.ok(!html.includes('Zé <Motorista>'));
  assert.match(html, /1 · 1 em rota hoje/);
  assert.ok(!/Desligado<\/option>/.test(html));
  assert.match(html, /<option value="c2">Ana<\/option>/, 'Ana pode ser marcada como motorista');
  m.run("alternarMotorista('c2', true)");
  assert.equal(m.run('state.colaboradores[1].motorista'), true);
  m.run("alternarMotorista('c1', false)");
  assert.equal(m.run('motoristasDoPonto().length'), 1);
  assert.equal(m.run('state.pontoEscala.rotas.length'), 1, 'desmarcar motorista não apaga as rotas lançadas');
});

test('ligações: menu do Administrador e do RH, rota, modo somente ponto e a página', () => {
  assert.match(
    ler('js/05-navigation.js'),
    /id: 'em_rota',\s*label: 'Motoristas em rota',\s*group: 'Pessoas',\s*papeis: \['owner', 'rh'\],\s*apenasSePontoHabilitado: true/
  );
  assert.match(ler('js/07-router-dashboard.js'), /case 'em_rota':\s*return pontoHabilitado\s*\? pageEmRota\(\)/);
  assert.match(ler('js/60-somente-ponto.js'), /'em_rota'/);
  assert.match(ler('app.html'), /js\/65-em-rota\.js/);
});
