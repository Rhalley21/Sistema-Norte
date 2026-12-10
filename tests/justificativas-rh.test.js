// =========================================================================
// Justificativas lançadas pelo RH (v0.141.0): o servidor (quem pode, campos, mês fechado, decisão na hora) e a tela
// (pesquisar o nome, preencher, aceitar/não aceitar/decidir depois, buscar na lista).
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
const UUID = 'aaaaaaaa-0000-4000-8000-000000000001';

test('servidor: confere colaborador, tipo, data, motivo, dias, horário e decisão', semTs, () => {
  const ini = SERVIDOR.indexOf('// Justificativa lançada pelo RH: confere os campos.');
  const fim = SERVIDOR.indexOf('// ---- fim: rosto');
  const ctx = vm.createContext({ Number, Date, String });
  vm.runInContext(nodeModule.stripTypeScriptTypes(SERVIDOR.slice(ini, fim)), ctx);
  const ok = {
    perfilId: UUID,
    tipo: 'atestado',
    dataRef: '2026-12-10',
    motivo: 'Médico',
    qtdDias: 2,
    decisao: 'aceitar',
  };
  assert.equal(ctx.problemaNaJustificativaRh(ok), null);
  const casos = [
    [{ perfilId: 'x' }, /colaborador/],
    [{ tipo: 'ferias' }, /tipo/],
    [{ dataRef: '10/12/2026' }, /data/],
    [{ motivo: '   ' }, /motivo/],
    [{ qtdDias: 0 }, /1 a 31/],
    [{ qtdDias: 40 }, /1 a 31/],
    [{ tipo: 'ajuste_ponto', horaAjuste: '25:00' }, /Horário/],
    [{ decisao: 'talvez' }, /Decisão/],
  ];
  for (const [mudar, erro] of casos)
    assert.match(ctx.problemaNaJustificativaRh({ ...ok, ...mudar }) || '', erro, JSON.stringify(mudar));
  assert.equal(ctx.problemaNaJustificativaRh({ ...ok, tipo: 'ajuste_ponto', horaAjuste: '08:05' }), null);
});

test('servidor: só Administrador/RH; pessoa da mesma empresa; mês fechado bloqueia; a decisão grava quem decidiu', () => {
  const a = acao('justificativa_lancar_rh');
  assert.match(a, /const esc = await escopoPonto\(\);[^\n]*\n\s*if \(!esc\) return jsonResponse\(/);
  assert.match(a, /if \(!podeCuidarDe\(esc, alvo\.id\)\) return jsonResponse\(/, 'responsável de filial: só a filial');
  assert.match(a, /if \(!alvo \|\| alvo\.empresa_id !== perfil\.empresa_id\)/);
  assert.match(a, /competencias_fechadas[\s\S]*if \(fechada && !fechada\.reaberto\)/);
  assert.match(a, /perfil_id: alvo\.id,/, 'a justificativa é da pessoa, não do RH');
  assert.match(
    a,
    /const status = body\.decisao === 'aceitar' \? 'aprovada' : body\.decisao === 'recusar' \? 'rejeitada' : 'pendente';/
  );
  assert.match(a, /decidido_por: decidida \? perfil\.id : null,/);
  assert.match(a, /motivo_decisao: `Lançada pelo \$\{esc\.tudo \? 'RH' : 'responsável da filial'\}/);
});

function montar(campos = {}) {
  const ctx = criarContextoBase({});
  vm.runInContext(
    "var empresaIdAtual = 'e'; var meuPerfilId = 'rh'; var meuPapelReal = 'rh'; var pontoHabilitado = true;",
    ctx
  );
  for (const f of ['js/02-core-helpers.js', 'js/38-justificativas.js', 'js/66-justificativas-rh.js'])
    vm.runInContext(ler(f), ctx, { filename: f });
  const reg = { toasts: [], chamadas: [], auditoria: [] };
  Object.assign(ctx, {
    showToast: (m) => reg.toasts.push(m),
    render: () => {},
    registrarAuditoria: (e, d) => reg.auditoria.push([e, d]),
    cabecalhoTela: ({ titulo }) => `<h1>${titulo}</h1>`,
  });
  ctx.document.getElementById = (id) => (id in campos ? { value: campos[id] } : null);
  ctx.sb = {
    functions: {
      invoke: async (_f, { body }) => {
        reg.chamadas.push(body);
        if (body.action === 'justificativa_lancar_rh') return { data: { id: 'j1', status: 'aprovada' } };
        if (body.action === 'justificativa_pendentes')
          return {
            data: {
              justificativas: [
                {
                  id: 'j1',
                  nome: 'João Álvares',
                  tipo: 'atestado',
                  data_ref: '2026-12-10',
                  status: 'aprovada',
                  motivo: 'Médico',
                },
                { id: 'j2', nome: 'Ana <b>', tipo: 'falta', data_ref: '2026-12-09', status: 'pendente', motivo: 'x' },
              ],
            },
          };
        return { data: {} };
      },
    },
  };
  vm.runInContext(
    `hojeLocalISO = () => '2026-12-10'; Object.assign(state, { colaboradores: [
      { id: 'c1', nome: 'João Álvares', perfilId: 'p-joao' }, { id: 'c2', nome: 'Ana <b>', perfilId: 'p-ana' },
      { id: 'c3', nome: 'João Desligado', perfilId: 'p-x', inativo: true }, { id: 'c4', nome: 'João Sem Acesso' } ] });`,
    ctx
  );
  return {
    ctx,
    reg,
    campos,
    run: (c) => vm.runInContext(c, ctx),
    runA: (c) => vm.runInContext(`(async () => { ${c} })()`, ctx),
  };
}

test('tela: pesquisa o nome (sem acento), só pessoas ativas com acesso', () => {
  const m = montar();
  m.run('abrirFormJustifRh()');
  m.run("_justifRh.busca = 'joao'");
  const html = m.run('renderResultadosPessoaJustifRh()');
  assert.match(html, /João Álvares/);
  assert.ok(!/Desligado|Sem Acesso/.test(html));
  m.run("escolherPessoaJustifRh('c1')");
  assert.deepEqual(plano(m.run('_justifRh.pessoa')), { perfilId: 'p-joao', colabId: 'c1', nome: 'João Álvares' });
  assert.match(
    m.run('renderFormJustifRh()'),
    /É aceitável\?[\s\S]*Sim, aceitar[\s\S]*Não aceitar[\s\S]*Decidir depois/
  );
});

test('salvar: manda pessoa, tipo, dia, dias, motivo e a decisão; sem motivo ou sem pessoa não manda', async () => {
  const m = montar({
    just_tipo: 'atestado',
    just_data: '2026-12-10',
    just_qtd: '2',
    just_motivo: 'Avisou que foi ao médico',
    just_motivo_decisao: 'Atestado entregue',
  });
  m.run('abrirFormJustifRh()');
  await m.runA('await salvarJustifRh()');
  assert.match(m.reg.toasts.at(-1), /escolha o colaborador/);
  m.run("escolherPessoaJustifRh('c1')");
  m.campos.just_motivo = '  ';
  await m.runA('await salvarJustifRh()');
  assert.match(m.reg.toasts.at(-1), /motivo/);
  m.campos.just_motivo = 'Avisou que foi ao médico';
  await m.runA('await salvarJustifRh()');
  const c = m.reg.chamadas.find((x) => x.action === 'justificativa_lancar_rh');
  assert.deepEqual(
    [c.perfilId, c.colaboradorId, c.tipo, c.dataRef, c.qtdDias, c.motivo, c.decisao, c.motivoDecisao],
    ['p-joao', 'c1', 'atestado', '2026-12-10', 2, 'Avisou que foi ao médico', 'aceitar', 'Atestado entregue']
  );
  assert.match(m.reg.toasts.at(-1), /aceita: o dia foi abonado/);
  assert.equal(m.run('_justifRh.aberto'), false);
  assert.ok(m.reg.auditoria.some(([e]) => e === 'ponto.justificativa_lancada_rh'));
});

test('decidir depois não manda observação de decisão; ajuste de ponto manda o horário', async () => {
  const m = montar({
    just_tipo: 'ajuste_ponto',
    just_data: '2026-12-09',
    just_hora: '08:05',
    just_motivo: 'Esqueceu de bater',
    just_motivo_decisao: 'x',
  });
  m.run(
    "abrirFormJustifRh(); escolherPessoaJustifRh('c2'); _justifRh.tipo = 'ajuste_ponto'; _justifRh.decisao = 'depois';"
  );
  await m.runA('await salvarJustifRh()');
  const c = m.reg.chamadas.find((x) => x.action === 'justificativa_lancar_rh');
  assert.deepEqual(
    [c.tipo, c.horaAjuste, c.qtdDias, c.decisao, c.motivoDecisao],
    ['ajuste_ponto', '08:05', 1, 'depois', '']
  );
});

test('lista: pesquisa pelo nome e escapa os nomes', async () => {
  const m = montar();
  m.run('_justifPendJaCarregou = true');
  await m.runA('await carregarJustificativasPendentes()');
  m.run("_justifBuscaNome = 'ana'");
  const html = m.run('renderSecaoAprovacaoJustificativas()');
  assert.match(html, /Ana &lt;b&gt;/);
  assert.ok(!/João Álvares/.test(html));
  m.run("_justifBuscaNome = ''");
  assert.match(m.run('renderSecaoAprovacaoJustificativas()'), /João Álvares/);
});

test('ligações: menu do Administrador e do RH, rota e modo somente ponto', () => {
  assert.match(
    ler('js/05-navigation.js'),
    /id: 'justificativas_ponto',\s*label: 'Justificativas',\s*group: 'Pessoas',\s*papeis: \['owner', 'rh'\],\s*apenasSePontoHabilitado: true/
  );
  assert.match(
    ler('js/07-router-dashboard.js'),
    /case 'justificativas_ponto':\s*return pontoHabilitado\s*\? pageJustificativasRh\(\)/
  );
  assert.match(ler('js/60-somente-ponto.js'), /'justificativas_ponto'/);
  assert.match(ler('app.html'), /js\/66-justificativas-rh\.js/);
});
