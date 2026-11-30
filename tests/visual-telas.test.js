// =========================================================================
// Estrela-guia, fase 2 (v0.133.0): as telas principais. Trava as peças comuns (cabeçalho com a ação à direita,
// menu "⋯" nas linhas, plural sem "(s)") e o defeito do "Gerar dados de teste" com o Banco de Ações vazio.
// =========================================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { carregarArquivos } = require('./helpers/carregar-arquivos.js');

const raiz = path.join(__dirname, '..');
const ler = (f) => fs.readFileSync(path.join(raiz, f), 'utf8');

test('cabecalhoTela: grupo, título, uma frase e as ações à direita (sem ações, sem a coluna da direita)', () => {
  const c = carregarArquivos(['js/02-core-helpers.js']);
  const com = c.cabecalhoTela({
    grupo: 'Pessoas',
    titulo: 'Colaboradores',
    frase: 'Quem trabalha aqui.',
    acoes: '<button>X</button>',
  });
  assert.ok(
    com.includes('page-head-com-acoes') && com.includes('<div class="page-head-acoes"><button>X</button></div>')
  );
  assert.ok(com.includes('<div class="eyebrow">Pessoas</div>') && com.includes('<h1>Colaboradores</h1>'));
  const sem = c.cabecalhoTela({ titulo: 'Só título' });
  assert.ok(!sem.includes('page-head-acoes') && !sem.includes('eyebrow') && !sem.includes('page-desc'));
});

test('menuAcoes: um botão "⋯" com nome acessível, itens de perigo marcados, itens falsos ignorados e o nome escapado', () => {
  const c = carregarArquivos(['js/02-core-helpers.js']);
  const h = c.menuAcoes(
    [{ rotulo: 'Editar', onclick: 'editar()' }, false, { rotulo: 'Excluir', onclick: 'excluir()', perigo: true }],
    'Ações para <Ana>'
  );
  assert.ok(h.startsWith('<details class="menu-acoes">'));
  assert.ok(h.includes('aria-label="Ações para &lt;Ana&gt;"'), 'nome da pessoa escapado no rótulo');
  assert.equal((h.match(/role="menuitem"/g) || []).length, 2);
  assert.ok(h.includes('class="menu-acoes-item perigo"'));
  assert.ok(h.includes('onclick="fecharMenusAcoes();excluir()"'), 'o menu fecha antes de agir');
  assert.equal(c.menuAcoes([false, null]), '', 'sem itens, sem menu');
});

test('plural sem "(s)": 1 candidato, 2 candidatos, e o plural irregular quando informado', () => {
  const c = carregarArquivos(['js/02-core-helpers.js']);
  assert.equal(c.plural(1, 'candidato'), '1 candidato');
  assert.equal(c.plural(2, 'candidato'), '2 candidatos');
  assert.equal(c.plural(0, 'ação', 'ações'), '0 ações');
});

test('as telas principais não mostram linguagem de sistema (etapas numeradas, "PRD", "critério de aceite", "(s)")', () => {
  const telas = {
    'js/13-page-colaboradores.js': ['Etapa 06', 'PRD Cap', 'critério de aceite do módulo'],
    'js/15-page-ciclos-avaliacao.js': ['Etapa 07', 'pré-requisitos internos'],
    'js/48-rs-quadro.js': ['candidato(s)', 'vaga(s)', 'aprovado(s)', 'vídeo(s)', 'resultado(s)'],
    'js/56-rs-agenda.js': ['entrevista(s)', 'candidato(s)'],
    'js/39-page-nr1.js': ['⚠️ Ferramenta pronta', '✅ <b>'],
    'js/07-router-dashboard.js': ['— Administrador', '🎁', 'dia(s)'],
  };
  for (const [arq, proibidos] of Object.entries(telas)) {
    const src = ler(arq);
    for (const p of proibidos) assert.ok(!src.includes(p), `${arq} ainda mostra "${p}"`);
  }
});

test('Colaboradores, Ciclos e R&S usam o cabeçalho padrão, a tabela que vira cartão no celular e o menu "⋯"', () => {
  for (const arq of [
    'js/13-page-colaboradores.js',
    'js/15-page-ciclos-avaliacao.js',
    'js/47-rs-cadastro.js',
    'js/39-page-nr1.js',
  ]) {
    assert.ok(ler(arq).includes('cabecalhoTela({'), `${arq} sem o cabeçalho padrão`);
  }
  for (const arq of ['js/13-page-colaboradores.js', 'js/15-page-ciclos-avaliacao.js', 'js/47-rs-cadastro.js']) {
    assert.ok(ler(arq).includes('class="tabela-responsiva"'), `${arq} sem a tabela responsiva`);
  }
  for (const arq of ['js/13-page-colaboradores.js', 'js/47-rs-cadastro.js']) {
    assert.ok(ler(arq).includes('menuAcoes('), `${arq} voltou a ter vários botões por linha`);
  }
  const css = ler('css/style.css');
  assert.match(css, /table\.tabela-responsiva thead\s*\{\s*display:\s*none/);
  assert.match(
    css,
    /\.menu-acoes-lista\s*\{[^}]*position:\s*fixed/,
    'a lista do menu não pode ser cortada pela tabela'
  );
});

test('o "Dados de exemplo" fica no FIM do painel (antes ficava em cima dos números da empresa)', () => {
  const src = ler('js/07-router-dashboard.js');
  const ini = src.indexOf('function renderDashboardAdmin(');
  const corpo = src.slice(ini, src.indexOf('\nfunction renderDashboardRH(', ini));
  assert.ok(corpo.indexOf('gerarDadosTeste()') > corpo.indexOf('renderCardRankingDashboard()'));
});

test('DEFEITO CORRIGIDO: "Gerar dados de teste" com o Banco de Ações vazio restaura as ações de fábrica e gera os PDIs', async () => {
  const c = carregarArquivos([
    'js/02-core-helpers.js',
    'js/03-data-banco-inteligencia.js',
    'js/04-data-cbo.js',
    'js/15-page-ciclos-avaliacao.js',
    'js/21-dados-teste.js',
    'js/39-page-nr1.js',
    'js/40-page-rs.js',
    'js/45-rs-etapas.js',
  ]);
  c.showToast = () => {};
  c.render = () => {};
  c.registrarAuditoria = () => {};
  c.emitirEvento = () => {};
  c.pontoHabilitado = false;
  c.souSuperAdmin = false;
  c.meuPerfilId = 'p1';
  c.empresaIdAtual = 'e1';
  c._perfisEmpresa = [{ id: 'p1', nome: 'Ana', papel: 'owner' }];
  const q = () => {
    const r = { data: null, error: null };
    const p = new Proxy(() => p, { get: (_, k) => (k === 'then' ? (ok) => ok(r) : () => p) });
    return p;
  };
  c.sb = { from: q, rpc: q, functions: { invoke: async () => ({ data: null, error: null }) } };
  const rodar = (codigo) => vm.runInContext(codigo, c);
  c.seed();
  rodar('state.bancoAcoes = []');
  await c.gerarDadosTeste();
  assert.ok(rodar('state.bancoAcoes.length') > 0, 'as ações de fábrica voltaram');
  const comPdi = rodar('state.ciclos').filter((x) => Array.isArray(x.pdiDesenvolvimento));
  assert.ok(comPdi.length > 0, 'os ciclos de exemplo têm PDI');
  assert.ok(comPdi.every((x) => x.pdiDesenvolvimento.every((i) => i.acaoSugerida)));
});
