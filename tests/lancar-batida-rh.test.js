// =========================================================================
// v0.144.5 — O RH lança a batida de quem não conseguiu bater (Conferência de Ponto)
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

function trecho(ini, fim) {
  const a = SERVIDOR.indexOf(ini);
  const b = SERVIDOR.indexOf(fim, a + 1);
  assert.ok(a > 0 && b > a, ini);
  return SERVIDOR.slice(a, b);
}
function regraServidor() {
  const ctx = vm.createContext({ Date, Number, Math, String });
  const fuso = SERVIDOR.match(/const FUSO_MIN = [^;]+;/)[0];
  const src =
    fuso +
    trecho('function localParaUtc(', '\n}\n') +
    '\n}\n' +
    trecho('const MARCACOES_TABLET', '\n') +
    '\n' +
    trecho('function conferirBatidaRh(', '\n}\n') +
    '\n}\n' +
    trecho('function minutosDoDiaLocal(', '\n}\n') +
    '\n}\n' +
    trecho('function problemaNaOrdemDaBatidaRh(', '\n}\n') +
    '\n}\n';
  vm.runInContext(nodeModule.stripTypeScriptTypes(src.replace(/^const /gm, 'var ')), ctx);
  return ctx;
}
const acao = (nome) => trecho(`if (action === '${nome}') {`, '\n    if (action ===');

test('servidor: confere dia, horário, marcação, motivo, futuro e mais de 2 meses', semTs, () => {
  const r = regraServidor();
  const agora = Date.parse('2026-12-22T17:58:00Z'); // 14:58 no Brasil
  const ok = r.conferirBatidaRh(
    { dataRef: '2026-12-22', hora: '08:00', marcacao: 'entrada', motivo: 'Tablet falhou' },
    agora
  );
  assert.deepEqual(plano(ok), { dia: '2026-12-22', hora: 8, min: 0, tipo: 'entrada', motivo: 'Tablet falhou' });
  assert.equal(
    r.conferirBatidaRh({ dataRef: '2026-12-22', hora: '12:00', marcacao: 'saida_almoco', motivo: 'abc' }, agora).tipo,
    'saida'
  );
  assert.equal(
    r.conferirBatidaRh({ dataRef: '2026-12-22', hora: '13:00', marcacao: 'volta_almoco', motivo: 'abc' }, agora).tipo,
    'entrada'
  );
  const erro = (b) => r.conferirBatidaRh(b, agora).erro;
  const base = { dataRef: '2026-12-22', hora: '08:00', marcacao: 'entrada', motivo: 'Tablet falhou' };
  assert.match(erro({ ...base, dataRef: '22/12/2026' }), /dia/);
  assert.match(erro({ ...base, hora: '8h' }), /horário/);
  assert.match(erro({ ...base, hora: '24:00' }), /horário/);
  assert.match(erro({ ...base, marcacao: 'qualquer' }), /marcação/);
  assert.match(erro({ ...base, motivo: ' ' }), /motivo/);
  assert.match(erro({ ...base, hora: '15:30' }), /futuro/);
  assert.match(erro({ ...base, dataRef: '2026-12-23' }), /futuro/);
  assert.match(erro({ ...base, dataRef: '2026-10-01' }), /2 meses/);
  assert.match(erro(null), /inválido/);
});

test('servidor: só RH/Admin/responsável da filial, pessoa da empresa e da filial, mês aberto, sem duplicar, marcada como RH', () => {
  const a = acao('batida_lancar_rh');
  assert.match(a, /const esc = await escopoPonto\(\);\s*\/\/[^\n]*\n\s*if \(!esc\) return jsonResponse\(/);
  assert.ok(a.indexOf('if (!esc)') < a.indexOf('conferirBatidaRh('));
  assert.match(a, /const pessoa = await pessoaDaEmpresa\(body\.perfilId\);/);
  assert.match(a, /if \(!podeCuidarDe\(esc, pessoa\.id\)\) return jsonResponse/);
  assert.match(a, /competencias_fechadas[\s\S]*if \(fechada && !fechada\.reaberto\) return jsonResponse/);
  assert.match(a, /problemaNaOrdemDaBatidaRh\(doDia \|\| \[\], c\.tipo, quando\.getTime\(\)\)/);
  assert.match(a, /origem: 'rh',/);
  assert.match(a, /registrado_por: perfil\.id,/);
  assert.match(a, /empresa_id: perfil\.empresa_id,/);
  assert.doesNotMatch(a, /\.update\(|\.delete\(/, 'nunca muda nem apaga batida');
  assert.doesNotMatch(a, /justificativas_ponto/, 'não cria justificativa (ela abonaria o dia inteiro)');
});

function montar() {
  const ctx = criarContextoBase({});
  vm.runInContext("var meuPerfilId='rh1'; var empresaIdAtual='e1';", ctx);
  for (const f of [
    'js/02-core-helpers.js',
    'js/67-filiais.js',
    'js/32-page-conferencia-ponto.js',
    'js/69-lancar-batida-rh.js',
  ])
    vm.runInContext(ler(f), ctx);
  const reg = { chamadas: [], toasts: [], auditoria: [], renders: 0 };
  Object.assign(ctx, {
    render: () => reg.renders++,
    showToast: (m, t) => reg.toasts.push([m, t]),
    registrarAuditoria: (ev, d) => reg.auditoria.push([ev, plano(d)]),
    carregarConferencia: () => {},
    noMeuEscopoDoPonto: (c) => c.filialId !== 'outra',
  });
  vm.runInContext(
    `state.colaboradores=[{id:'c1',nome:'Bruno',perfilId:'p1'},{id:'c2',nome:'Ana',perfilId:'p2'},{id:'c3',nome:'Sem acesso'},
     {id:'c4',nome:'Desligado',perfilId:'p4',inativo:true},{id:'c5',nome:'Da outra filial',perfilId:'p5',filialId:'outra'}];`,
    ctx
  );
  return { ctx, reg, run: (c) => vm.runInContext(c, ctx), runA: (c) => vm.runInContext(`(async()=>{${c}})()`, ctx) };
}

test('tela: lista só quem tem acesso, está ativo e é do meu escopo, em ordem de nome', () => {
  const m = montar();
  assert.deepEqual(plano(m.run('pessoasParaLancar().map(c=>c.nome)')), ['Ana', 'Bruno']);
  m.run("_lancar.busca='bru'");
  assert.deepEqual(plano(m.run('pessoasParaLancar().map(c=>c.nome)')), ['Bruno']);
});

test('tela: confere antes de enviar', () => {
  const m = montar();
  const p = (l) => m.run(`problemaNoLancamento(${JSON.stringify(l)}, new Date('2026-12-22T14:58:00'))`);
  const base = { ids: ['p1'], dataRef: '2026-12-22', hora: '08:00', marcacao: 'entrada', motivo: 'Tablet' };
  assert.equal(p(base), '');
  assert.match(p({ ...base, ids: [] }), /Marque/);
  assert.match(p({ ...base, hora: '' }), /horário/);
  assert.match(p({ ...base, motivo: '' }), /motivo/);
  assert.match(p({ ...base, hora: '16:00' }), /futuro/);
});

test('tela: lança para várias pessoas, uma chamada cada; quem falhou continua marcado', async () => {
  const m = montar();
  m.ctx.sb = {
    functions: {
      invoke: async (_n, { body }) => {
        m.reg.chamadas.push(plano(body));
        return body.perfilId === 'p2'
          ? { data: { error: 'Ana já tem uma batida de entrada perto desse horário.' } }
          : { data: { registrado: true, nome: 'Bruno' } };
      },
    },
  };
  m.run(
    "abrirLancarBatidaRh(); _lancar.ids=['p1','p2']; _lancar.dataRef='2026-12-22'; _lancar.hora='08:00'; _lancar.marcacao='entrada';"
  );
  m.ctx.Date = class extends Date {
    constructor(...a) {
      super(...(a.length ? a : ['2026-12-22T14:58:00']));
    }
  };
  await m.runA('await salvarLancamentoRh();');
  assert.equal(m.reg.chamadas.length, 2);
  assert.deepEqual(m.reg.chamadas[0], {
    action: 'batida_lancar_rh',
    perfilId: 'p1',
    dataRef: '2026-12-22',
    hora: '08:00',
    marcacao: 'entrada',
    motivo: 'O tablet não registrou a batida',
  });
  assert.deepEqual(plano(m.run('_lancar.ids')), ['p2']);
  assert.equal(m.reg.auditoria.length, 1);
  assert.equal(m.reg.auditoria[0][0], 'ponto.batida_lancada_rh');
  const h = m.run('renderLancarBatidaRh()');
  assert.match(h, /✓ <b>Bruno<\/b>: lançada/);
  assert.match(h, /✕ <b>Ana<\/b>: Ana já tem uma batida/);
});

test('Conferência: mostra o botão Lançar batida e marca a batida como "Lançada pelo RH"', () => {
  const m = montar();
  assert.match(m.run('renderLancarBatidaRh()'), /Lançar batida/);
  assert.match(m.run("confComoFoiConferida({origem:'rh'})"), /Lançada pelo RH/);
  assert.match(ler('js/32-page-conferencia-ponto.js'), /renderLancarBatidaRh\(\)/);
  const app = ler('app.html');
  assert.ok(app.indexOf('js/69-lancar-batida-rh.js') > app.indexOf('js/68-tablet-sem-internet.js'));
});

test('servidor: quem já bateu é pulado; não deixa duas entradas ou duas saídas seguidas', semTs, () => {
  const r = regraServidor();
  const em = (h) => Date.parse(`2026-12-22T${h}:00-03:00`);
  const b = (tipo, h) => ({ tipo, registrado_em: new Date(em(h)).toISOString() });
  const p = (dia, tipo, h) => plano(r.problemaNaOrdemDaBatidaRh(dia, tipo, em(h)));
  assert.equal(p([], 'entrada', '08:00'), null); // não bateu nada: lança
  assert.equal(p([b('entrada', '08:03')], 'entrada', '08:00').codigo, 'ja_existe');
  const dupla = p([b('entrada', '08:20')], 'entrada', '08:00');
  assert.equal(dupla.codigo, 'fora_de_ordem');
  assert.match(dupla.msg, /entrada às 08:20 depois/);
  assert.match(p([b('entrada', '07:50')], 'entrada', '08:00').msg, /entrada às 07:50 antes/);
  assert.match(p([], 'saida', '12:00').msg, /Lance a entrada primeiro/);
  assert.equal(p([b('entrada', '08:00')], 'saida', '12:00'), null);
  assert.equal(p([b('entrada', '08:00'), b('saida', '12:00'), b('saida', '18:00')], 'entrada', '13:00'), null);
  assert.equal(p([b('entrada', '08:00'), b('saida', '12:00')], 'saida', '18:00').codigo, 'fora_de_ordem');
});

test('tela: Marcar todos, Desmarcar e Só quem não bateu nesse dia', async () => {
  const m = montar();
  m.run(
    "_confInicio='2026-12-22'; _confFim='2026-12-22'; _confCarregando=false; _confRegistros=[{perfil_id:'p2', registrado_em:'2026-12-22T11:20:00Z'}]; abrirLancarBatidaRh(); _lancar.dataRef='2026-12-22';"
  );
  await m.runA("await marcarVariosLancar('todos');");
  assert.deepEqual(plano(m.run('_lancar.ids')).sort(), ['p1', 'p2']);
  await m.runA("await marcarVariosLancar('nenhum');");
  assert.deepEqual(plano(m.run('_lancar.ids')), []);
  await m.runA("await marcarVariosLancar('semBatida');");
  assert.deepEqual(plano(m.run('_lancar.ids')), ['p1']); // Ana (p2) já bateu
  // outro dia: busca as batidas desse dia antes de marcar
  let buscou = 0;
  m.ctx.carregarConferencia = async () => {
    buscou++;
    m.run('_confRegistros=[]');
  };
  m.run("_lancar.dataRef='2026-12-21';");
  await m.runA("await marcarVariosLancar('semBatida');");
  assert.equal(buscou, 1);
  assert.equal(m.run('_confInicio'), '2026-12-21');
  assert.deepEqual(plano(m.run('_lancar.ids')).sort(), ['p1', 'p2']);
  assert.match(m.run('renderLancarBatidaRh()'), /Lançar para 2 pessoas/);
});

test('tela: quem já tinha a batida aparece como pulada e não fica marcado', async () => {
  const m = montar();
  m.ctx.sb = {
    functions: {
      invoke: async (_n, { body }) =>
        body.perfilId === 'p2'
          ? {
              data: null,
              error: {
                context: {
                  json: async () => ({
                    error: 'Ana: já tem uma batida de entrada perto desse horário.',
                    codigo: 'ja_existe',
                  }),
                },
              },
            }
          : { data: { registrado: true } },
    },
  };
  m.ctx.corpoDoErroPonto = async (e) => e.context.json();
  m.run("abrirLancarBatidaRh(); _lancar.ids=['p1','p2']; _lancar.dataRef='2026-12-22'; _lancar.hora='08:00';");
  m.ctx.Date = class extends Date {
    constructor(...a) {
      super(...(a.length ? a : ['2026-12-22T14:58:00']));
    }
  };
  await m.runA('await salvarLancamentoRh();');
  assert.deepEqual(plano(m.run('_lancar.ids')), []);
  const h = m.run('renderLancarBatidaRh()');
  assert.match(h, /<b>1<\/b> lançadas · <b>1<\/b> puladas/);
  assert.match(h, /– <b>Ana<\/b>: pulada, já tem uma batida de entrada/);
});
