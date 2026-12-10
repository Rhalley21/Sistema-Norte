// =========================================================================
// Espelho de ponto do mês (js/64): a conta de cada dia, o cartão na Conferência de Ponto, o pedido das batidas do
// mês ao servidor, uma página por pessoa e a impressão.
// =========================================================================
process.env.TZ = 'America/Sao_Paulo';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { criarContextoBase } = require('./helpers/carregar-arquivos.js');

const raiz = path.join(__dirname, '..');
const ler = (f) => fs.readFileSync(path.join(raiz, f), 'utf8');
const plano = (x) => JSON.parse(JSON.stringify(x));

const U = { entrada: '08:00', saida: '17:00', almocoInicio: '12:00', almocoFim: '13:00' };
const SEMANA = {
  0: null,
  1: U,
  2: U,
  3: U,
  4: U,
  5: U,
  6: { entrada: '08:00', saida: '12:00', almocoInicio: '', almocoFim: '' },
};
const J = { ...U, toleranciaMin: 10, semana: SEMANA };
const ESCALA = {
  feriados: [{ id: 'f', data: '2026-11-20', nome: 'Consciência Negra' }],
  folgas: [{ id: 'g', perfilId: 'p1', data: '2026-11-13', motivo: 'Compensação' }],
};
let n = {};
const bat = (dia, h) => {
  n[dia] = (n[dia] || 0) + 1;
  return {
    tipo: n[dia] % 2 ? 'entrada' : 'saida',
    registrado_em: new Date(`${dia}T${h}:00-03:00`).toISOString(),
    perfil_id: 'p1',
  };
};

function montar() {
  const ctx = criarContextoBase({});
  vm.runInContext(
    "var empresaIdAtual = 'e'; var meuPerfilId = 'dono'; var meuPapelReal = 'owner'; var pontoHabilitado = true;",
    ctx
  );
  for (const f of ['js/02-core-helpers.js', 'js/61-jornada-dia.js', 'js/29-page-ponto.js', 'js/64-espelho-ponto.js'])
    vm.runInContext(ler(f), ctx, { filename: f });
  const reg = {
    toasts: [],
    chamadas: [],
    auditoria: [],
    abertas: [],
    salvos: [],
    autoPrint: 0,
    paginas: 0,
    textos: [],
  };
  Object.assign(ctx, {
    showToast: (m) => reg.toasts.push(m),
    registrarAuditoria: (e, d) => reg.auditoria.push([e, d]),
    garantirJsPDF: async () => {},
    confirm: () => true, // mês sem batidas: confirma gerar (o teste próprio troca)
    hexParaRgb: () => [9, 38, 70],
  });
  ctx.window.open = (url) => (reg.abertas.push(url), reg.bloquearJanela ? null : {});
  class DocFalso {
    constructor() {
      reg.paginas = 1;
      this.lastAutoTable = { finalY: 200 };
    }
    addPage() {
      reg.paginas++;
    }
    text(t) {
      reg.textos.push(Array.isArray(t) ? t.join(' ') : String(t));
    }
    splitTextToSize(t) {
      return [t];
    }
    autoTable(o) {
      reg.tabelas = (reg.tabelas || []).concat([o]);
    }
    autoPrint() {
      reg.autoPrint++;
    }
    output() {
      return 'blob:espelho';
    }
    save(nome) {
      reg.salvos.push(nome);
    }
    setFont() {}
    setFontSize() {}
    setTextColor() {}
    setDrawColor() {}
    line() {}
  }
  ctx.window.jspdf = { jsPDF: DocFalso };
  vm.runInContext(
    `Object.assign(state, { empresa: { razaoSocial: 'Empresa <X>', cnpj: '12.345.678/0001-90' }, pontoEscala: ${JSON.stringify(ESCALA)},
      colaboradores: [
        { id: 'c1', nome: 'Maria Souza', perfilId: 'p1', funcao: 'Motorista', admissao: '2026-11-04', jornada: ${JSON.stringify(J)} },
        { id: 'c2', nome: 'Ana <b>', perfilId: 'p2', jornada: ${JSON.stringify({ ...U, toleranciaMin: 5 })} },
        { id: 'c3', nome: 'Desligado', perfilId: 'p3', inativo: true },
        { id: 'c4', nome: 'Sem acesso' } ] });`,
    ctx
  );
  return {
    ctx,
    reg,
    run: (c) => vm.runInContext(c, ctx),
    runA: (c) => vm.runInContext(`(async () => { ${c} })()`, ctx),
  };
}
const espelhoMaria = (m, registros, abonos = {}, hoje = '2026-12-09') =>
  plano(
    m.run(
      `montarEspelho({ jornada: ${JSON.stringify(J)}, perfilId: 'p1', admissao: '2026-11-04', registros: ${JSON.stringify(registros)},
        abonos: ${JSON.stringify(abonos)}, competencia: '2026-11', escala: ${JSON.stringify(ESCALA)}, hojeISO: '${hoje}' })`
    )
  );

test('espelho: um dia por linha, com as batidas, horas, atraso, extra e o motivo dos dias sem trabalho', () => {
  n = {};
  const m = montar();
  const regs = [
    ...['08:25', '12:00', '13:00', '17:00'].map((h) => bat('2026-11-10', h)), // atraso de 15 (tolerância 10)
    ...['07:58', '12:00', '13:00', '18:30'].map((h) => bat('2026-11-12', h)), // extra de 1h20
    ...['08:00', '12:00'].map((h) => bat('2026-11-07', h)), // sábado no horário do sábado
    ...['09:00', '13:00'].map((h) => bat('2026-11-20', h)), // feriado trabalhado: tudo extra
    ...['08:00', '12:00', '13:00'].map((h) => bat('2026-11-24', h)), // incompleta
  ];
  const e = espelhoMaria(m, regs, { '2026-11-18': 'atestado' });
  assert.equal(e.linhas.length, 30);
  const L = Object.fromEntries(e.linhas.map((l) => [l.dia.slice(8), l]));
  assert.deepEqual(L['10'].marcacoes, ['08:25', '12:00', '13:00', '17:00']);
  assert.equal(L['10'].diaSemana, 'Ter');
  assert.equal(L['10'].atraso, '0h15');
  assert.equal(L['12'].extra, '1h20');
  assert.equal(L['07'].trabalhado, '4h00');
  assert.equal(L['07'].atraso, '');
  assert.equal(L['20'].extra, '4h00');
  assert.match(L['20'].obs, /Feriado: Consciência Negra/);
  assert.match(L['13'].obs, /Folga: Compensação/);
  assert.match(L['18'].obs, /Atestado/);
  assert.match(L['01'].obs, /Dia de descanso/);
  assert.match(L['24'].obs, /Marcação incompleta/);
  assert.match(L['11'].obs, /Sem marcação/);
  assert.equal(L['03'].obs, '', 'antes da admissão (04/11) não é falta');
  // faltas: dias úteis e sábados de 04/11 a 30/11 sem batida, tirando feriado, folga e atestado
  const esperadas = e.linhas.filter((l) => /Sem marcação/.test(l.obs)).length;
  assert.equal(e.totais.faltas, esperadas);
  assert.equal(e.totais.incompletos, 1);
  assert.equal(e.totais.atrasoMin, 15);
  assert.equal(e.totais.extraMin, 80 + 240);
  assert.equal(e.totais.diasTrabalhados, 5);
});

test('espelho: dias que ainda não chegaram não contam falta; cadastro antigo não cobra o fim de semana', () => {
  const m = montar();
  const parcial = espelhoMaria(m, [], {}, '2026-11-05');
  assert.equal(parcial.totais.faltas, 2, 'só 04 e 05/11 (admissão no dia 04)');
  const antigo = plano(
    m.run(
      `montarEspelho({ jornada: ${JSON.stringify({ ...U, toleranciaMin: 5 })}, perfilId: 'p2', admissao: '', registros: [], abonos: {},
        competencia: '2026-11', escala: ${JSON.stringify(ESCALA)}, hojeISO: '2026-12-09' })`
    )
  );
  assert.equal(antigo.totais.faltas, 20, 'novembro/2026: 21 dias úteis menos o feriado do dia 20');
  const semJornada = plano(
    m.run(
      `montarEspelho({ jornada: null, perfilId: 'p9', registros: [], competencia: '2026-11', hojeISO: '2026-12-09' })`
    )
  );
  assert.equal(semJornada.totais.faltas, 0, 'sem jornada não dá para dizer que faltou');
});

test('cartão na Conferência de Ponto: mês anterior já escolhido, todas as pessoas ativas com acesso, nomes escapados', () => {
  const m = montar();
  m.run("hojeLocalISO = () => '2026-12-09'");
  const html = m.run('renderCardEspelhoPonto()');
  assert.match(html, /id="esp_mes" type="month" value="2026-12"/, 'já vem no mês atual');
  assert.match(html, /Todos \(2\)/);
  assert.match(html, /Ana &lt;b&gt;/);
  assert.ok(!/Desligado|Sem acesso/.test(html));
  assert.match(html, /gerarEspelhoPonto\('imprimir'\)/);
  assert.equal(m.run("mesAnteriorISO('2027-01-15')"), '2026-12');
  assert.match(ler('js/32-page-conferencia-ponto.js'), /renderCardEspelhoPonto\(\)/);
  assert.match(ler('app.html'), /js\/64-espelho-ponto\.js/);
});

function campos(m, mes, pessoa) {
  m.ctx.document.getElementById = (id) =>
    id === 'esp_mes' ? { value: mes } : id === 'esp_pessoa' ? { value: pessoa } : null;
}
function servidor(m, registros, abonos = []) {
  m.ctx.sb = {
    functions: {
      invoke: async (_f, { body }) => {
        m.reg.chamadas.push(body);
        if (body.action === 'semana') return { data: { registros } };
        if (body.action === 'justificativa_abonos') return { data: { abonos } };
        return { data: {} };
      },
    },
  };
}

test('imprimir: pede as batidas do MÊS inteiro e os abonos da empresa, uma página por pessoa, e abre a impressão', async () => {
  n = {};
  const m = montar();
  servidor(
    m,
    ['08:00', '12:00', '13:00', '17:00'].map((h) => bat('2026-11-10', h)),
    [{ perfil_id: 'p1', data_ref: '2026-11-18', tipo: 'atestado' }]
  );
  campos(m, '2026-11', 'todos');
  await m.runA("await gerarEspelhoPonto('imprimir')");
  const sem = m.reg.chamadas.find((c) => c.action === 'semana');
  assert.equal(new Date(sem.inicioISO).toLocaleDateString('pt-BR'), '01/11/2026');
  assert.equal(new Date(sem.fimISO).toLocaleDateString('pt-BR'), '01/12/2026');
  assert.ok(m.reg.chamadas.some((c) => c.action === 'justificativa_abonos' && c.todaEmpresa === true));
  assert.equal(m.reg.paginas, 2, 'Maria e Ana: uma página cada');
  assert.ok(m.reg.textos.includes('Maria Souza') && m.reg.textos.includes('Ana <b>'));
  assert.ok(m.reg.textos.some((t) => /Competência: Novembro\/2026/.test(t)));
  assert.ok(m.reg.textos.some((t) => /CNPJ 12\.345\.678\/0001-90/.test(t)));
  assert.equal(m.reg.textos.filter((t) => t === 'Responsável / RH').length, 2, 'linha de assinatura em cada página');
  assert.equal(m.reg.autoPrint, 1);
  assert.deepEqual(m.reg.abertas, ['blob:espelho']);
  assert.ok(m.reg.auditoria.some(([e, d]) => e === 'ponto.espelho_gerado' && d.pessoas === 2));
  const corpoMaria = m.reg.tabelas[2].body; // em ordem de nome: Ana (dias, totais), depois Maria
  assert.ok(
    corpoMaria.some((linha) => linha.join(' ').includes('Atestado')),
    'o abono do servidor aparece no dia certo'
  );
});

test('uma pessoa só, baixar PDF e janela bloqueada', async () => {
  const m = montar();
  servidor(m, []);
  campos(m, '2026-11', 'p2');
  await m.runA("await gerarEspelhoPonto('baixar')");
  assert.equal(m.reg.paginas, 1);
  assert.deepEqual(m.reg.salvos, ['espelho_ponto_2026-11_Ana_b.pdf']);
  const b = montar();
  servidor(b, []);
  campos(b, '2026-11', 'todos');
  b.reg.bloquearJanela = true;
  await b.runA("await gerarEspelhoPonto('imprimir')");
  assert.deepEqual(b.reg.salvos, ['espelho_ponto_2026-11.pdf']);
  assert.match(b.reg.toasts.at(-1), /bloqueou a janela/);
});

test('erros: mês vazio, falha do servidor (não gera PDF)', async () => {
  const m = montar();
  campos(m, '', 'todos');
  await m.runA("await gerarEspelhoPonto('imprimir')");
  assert.match(m.reg.toasts.at(-1), /Escolha o mês/);
  m.ctx.sb = { functions: { invoke: async () => ({ data: { error: 'x' } }) } };
  campos(m, '2026-11', 'todos');
  await m.runA("await gerarEspelhoPonto('imprimir')");
  assert.match(m.reg.toasts.at(-1), /Não foi possível carregar/);
  assert.equal(m.reg.autoPrint, 0);
});

test('mês sem nenhuma batida: avisa antes; se cancelar, não gera; se confirmar, gera em branco', async () => {
  const m = montar();
  servidor(m, []);
  campos(m, '2026-11', 'todos');
  const perguntas = [];
  m.ctx.confirm = (t) => (perguntas.push(t), false);
  await m.runA("await gerarEspelhoPonto('imprimir')");
  assert.match(perguntas[0], /nenhuma batida em Novembro\/2026/);
  assert.equal(m.reg.autoPrint, 0, 'cancelou: não gerou');
  m.ctx.confirm = () => true;
  await m.runA("await gerarEspelhoPonto('imprimir')");
  assert.equal(m.reg.autoPrint, 1);
  // com batida, não pergunta nada
  n = {};
  const c = montar();
  servidor(
    c,
    ['08:00', '12:00'].map((h) => bat('2026-11-10', h))
  );
  campos(c, '2026-11', 'todos');
  let perguntou = false;
  c.ctx.confirm = () => ((perguntou = true), true);
  await c.runA("await gerarEspelhoPonto('imprimir')");
  assert.equal(perguntou, false);
});

test('servidor: as batidas do período vêm TODAS, em partes de 1.000', () => {
  const s = ler('supabase/functions/ponto/index.ts');
  const i = s.indexOf("if (action === 'semana') {");
  const trecho = s.slice(i, s.indexOf("if (action === 'conferencia')", i));
  assert.match(trecho, /for \(let de = 0; ; de \+= 1000\)/);
  assert.match(trecho, /\.range\(de, de \+ 999\)/);
  assert.match(trecho, /if \(!parte \|\| parte\.length < 1000/);
});
