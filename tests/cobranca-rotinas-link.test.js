// =========================================================================
// Rotina diária + link PRÓPRIO de cada empresa: a rotina pede à função "cobranca" o link da cobrança (criado no InfinitePay, com o
// código do pedido dentro) e usa o link fixo do plano só como plano B. Roda o código real da rotina com a função simulada.
// =========================================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const nodeModule = require('node:module');
const { criarBanco, emailsFalsos } = require('./helpers/banco-falso.js');

const raiz = path.join(__dirname, '..');
const opcoes =
  typeof nodeModule.stripTypeScriptTypes === 'function' ? {} : { skip: 'Node sem stripTypeScriptTypes (Node 22.13+)' };
const AGORA = Date.parse('2026-10-10T11:00:00Z');
const WHATS = 'https://wa.me/558999857062?text=Ol%C3%A1';
const SERVICO = 'chave-de-servico-secreta';
const emailPara = (lista, para) => lista.filter((e) => e.para === para);

function tarefas({ fetchImpl }) {
  const origem = fs.readFileSync(path.join(raiz, 'supabase/functions/rotinas-agendadas/index.ts'), 'utf8');
  const ini = origem.indexOf('const BANCO_TALENTOS_MESES');
  const fim = origem.indexOf('// ---- fim: tarefas');
  const chamadas = [];
  const ctx = vm.createContext({
    Date,
    Math,
    Number,
    String,
    Array,
    Object,
    RegExp,
    Set,
    Promise,
    JSON,
    console: { error() {}, log() {} },
    Deno: { env: { get: (k) => ({ SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: SERVICO })[k] } },
    fetch: async (url, init) => {
      chamadas.push({ url, init: { ...init, corpo: JSON.parse(init.body) } });
      return fetchImpl(url, init, chamadas.length);
    },
  });
  vm.runInContext(nodeModule.stripTypeScriptTypes(origem.slice(ini, fim)), ctx);
  return { ctx, chamadas };
}
const PAGA = (empresa, status, proxima, extra = {}) => ({
  empresa_id: empresa,
  plano: 'essencial',
  status,
  mensalidade_centavos: 29700,
  implantacao_centavos: 0,
  primeira_cobranca_centavos: 29700,
  primeira_cobranca_em: '2026-08-10',
  ultima_cobranca_em: '2026-09-10',
  pago_em: 'x',
  proxima_cobranca_em: proxima,
  ...extra,
});
function cenario() {
  const ids = ['A', 'B', 'C', 'D'];
  return {
    empresas: ids.map((id) => ({ id, nome_fantasia: `Empresa ${id}`, is_pagante: false, acesso_suspenso: false })),
    perfis: ids.map((id) => ({
      id: `dono${id}`,
      empresa_id: id,
      nome: `Dono ${id}`,
      email: `dono${id}@x.com`,
      papel: 'owner',
      desativado: false,
    })),
    assinaturas: [
      PAGA('A', 'ativa', '2026-10-13'), // mensalidade, vence em 3 dias
      PAGA('B', 'ativa', '2026-10-10'), // mensalidade, vence hoje
      {
        ...PAGA('C', 'agendada', null, { ultima_cobranca_em: null, pago_em: null }),
        primeira_cobranca_em: '2026-10-13',
      }, // primeiro pagamento, falta 3
      PAGA('D', 'ativa', '2026-11-10'), // longe: sem aviso
    ],
    links_pagamento: [
      { plano: 'essencial', tipo: 'mensalidade', url: 'https://pague.exemplo.com/essencial-mensal-fixo' },
      { plano: 'essencial', tipo: 'primeira', url: 'https://pague.exemplo.com/essencial-primeira-fixo' },
    ],
    assinaturas_eventos: [],
    rate_limit_log: [],
    __agora: new Date(AGORA).toISOString(),
  };
}
const ok = (link) => ({ ok: true, status: 200, json: async () => ({ link, origem: 'api' }) });

test(
  'a rotina usa o link PRÓPRIO de cada empresa (um por empresa), nas duas tarefas, e só pede para quem vai receber aviso',
  opcoes,
  async () => {
    const { ctx, chamadas } = tarefas({
      fetchImpl: (url, init, n) => ok(`https://checkout.infinitepay.com.br/inetris-933?lenc=codigo${chamadas.length}`),
    });
    const { lista, enviar } = emailsFalsos();
    const banco = criarBanco(cenario());
    await ctx.avisosDeMensalidade(banco, enviar, AGORA, WHATS, 'equipe@x.com');
    await ctx.avisosDeCobranca(banco, enviar, AGORA, WHATS, 'equipe@x.com');
    const empresas = chamadas.map((c) => c.init.corpo.empresa_id).sort();
    assert.deepEqual(empresas, ['A', 'B', 'C'], 'D está longe do vencimento: nem pede link');
    const link = (e) => /lenc=codigo\d/.exec(emailPara(lista, `dono${e}@x.com`)[0].corpoHtml)[0];
    assert.equal(new Set(['A', 'B', 'C'].map(link)).size, 3, 'cada empresa recebe o seu');
    for (const e of ['A', 'B', 'C'])
      assert.ok(
        !emailPara(lista, `dono${e}@x.com`)[0].corpoHtml.includes('-fixo'),
        `${e}: o link fixo não é usado quando o próprio existe`
      );
    assert.equal(emailPara(lista, 'donoD@x.com').length, 0);
  }
);

test(
  'o pedido da rotina à função: endereço certo, chave de serviço no cabeçalho, ação e empresa no corpo (e a chave não vai para o e-mail)',
  opcoes,
  async () => {
    const { ctx, chamadas } = tarefas({
      fetchImpl: () => ok('https://checkout.infinitepay.com.br/inetris-933?lenc=x1'),
    });
    const { lista, enviar } = emailsFalsos();
    await ctx.avisosDeMensalidade(criarBanco(cenario()), enviar, AGORA, WHATS, 'equipe@x.com');
    const c = chamadas.find((x) => x.init.corpo.empresa_id === 'A');
    assert.equal(c.url, 'https://x.supabase.co/functions/v1/cobranca');
    assert.equal(c.init.method, 'POST');
    assert.deepEqual(
      [c.init.headers.Authorization, c.init.headers['Content-Type']],
      [`Bearer ${SERVICO}`, 'application/json']
    );
    assert.deepEqual(c.init.corpo, { action: 'garantir_cobranca', empresa_id: 'A' });
    assert.ok(!JSON.stringify(lista).includes(SERVICO));
  }
);

test(
  'plano B: função fora do ar, resposta sem link, link que não é https ou erro: usa o link FIXO do plano; sem nenhum, cai no WhatsApp e avisa a equipe',
  opcoes,
  async () => {
    const falhas = [
      ['http 500', () => ({ ok: false, status: 500, json: async () => ({}) })],
      ['sem link', () => ({ ok: true, status: 200, json: async () => ({ link: null, origem: null }) })],
      ['http inseguro', () => ({ ok: true, status: 200, json: async () => ({ link: 'http://inseguro.com/a' }) })],
      ['javascript', () => ({ ok: true, status: 200, json: async () => ({ link: 'javascript:alert(1)' }) })],
      [
        'link com aspas',
        () => ({ ok: true, status: 200, json: async () => ({ link: 'https://x.com/"><script>1</script>' }) }),
      ],
      [
        'json quebrado',
        () => ({
          ok: true,
          status: 200,
          json: async () => {
            throw new Error('json');
          },
        }),
      ],
      [
        'rede',
        () => {
          throw new Error('rede');
        },
      ],
    ];
    for (const [nome, impl] of falhas) {
      const { ctx } = tarefas({ fetchImpl: impl });
      const { lista, enviar } = emailsFalsos();
      await ctx.avisosDeMensalidade(criarBanco(cenario()), enviar, AGORA, WHATS, 'equipe@x.com');
      const html = emailPara(lista, 'donoA@x.com')[0].corpoHtml;
      assert.ok(html.includes('href="https://pague.exemplo.com/essencial-mensal-fixo"'), `${nome}: link fixo`);
      assert.ok(!html.includes('<script>') && !html.includes('inseguro'), nome);
    }
    const dados = cenario();
    dados.links_pagamento = [];
    const { ctx } = tarefas({ fetchImpl: () => ({ ok: false, status: 500, json: async () => ({}) }) });
    const { lista, enviar } = emailsFalsos();
    await ctx.avisosDeMensalidade(criarBanco(dados), enviar, AGORA, WHATS, 'equipe@x.com');
    assert.ok(emailPara(lista, 'donoA@x.com')[0].corpoHtml.includes('fale com a gente no WhatsApp'));
    assert.deepEqual(
      emailPara(lista, 'equipe@x.com').map((e) => e.assunto),
      ['Falta o link de MENSALIDADE do plano Essencial']
    );
  }
);

test(
  'a mensalidade diz que dá para pagar no cartão ou no Pix, e o primeiro pagamento NÃO fala em Pix',
  opcoes,
  async () => {
    const { ctx } = tarefas({ fetchImpl: () => ok('https://checkout.infinitepay.com.br/inetris-933?lenc=x1') });
    const { lista, enviar } = emailsFalsos();
    const banco = criarBanco(cenario());
    await ctx.avisosDeMensalidade(banco, enviar, AGORA, WHATS, 'equipe@x.com');
    await ctx.avisosDeCobranca(banco, enviar, AGORA, WHATS, 'equipe@x.com');
    assert.ok(emailPara(lista, 'donoA@x.com')[0].corpoHtml.includes('pelo cartão ou Pix'));
    assert.ok(!/Pix/.test(emailPara(lista, 'donoC@x.com')[0].corpoHtml), 'primeiro pagamento: só cartão');
  }
);
