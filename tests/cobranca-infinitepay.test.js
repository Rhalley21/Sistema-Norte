// =========================================================================
// Cobrança, a integração com o CHECKOUT INTEGRADO do InfinitePay (supabase/functions/cobranca): criar o link de cada empresa por API,
// receber o aviso de pagamento e CONFERIR no InfinitePay antes de confirmar. Roda o código real da função contra um banco falso
// em memória (com as mesmas travas de unicidade do banco real) e um InfinitePay simulado, com o relógio parado em 10/11/2026.
// O InfinitePay não tem ambiente de testes: a validação de verdade é a compra real de R$ 1,00 que o dono faz.
// =========================================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const nodeModule = require('node:module');

const raiz = path.join(__dirname, '..');
const suporta = typeof nodeModule.stripTypeScriptTypes === 'function';
const opcoes = suporta ? {} : { skip: 'Node sem stripTypeScriptTypes (Node 22.13+)' };
const origem = fs.readFileSync(path.join(raiz, 'supabase', 'functions', 'cobranca', 'index.ts'), 'utf8');
const plano = (x) => JSON.parse(JSON.stringify(x));

const AGORA = Date.parse('2026-11-10T15:00:00Z'); // 12:00 em Brasília
const DIA = 86400000;
const iso = (dias) => new Date(AGORA + dias * DIA).toISOString();
const CHAVE_API = 'inchk_SEGREDO-QUE-NUNCA-PODE-VAZAR';
const CHAVE_SERVICO = 'chave-de-servico-do-supabase';
const HANDLE = 'inetris-933';
const ID = {
  empresaA: 'aaaaaaaa-0000-4000-8000-000000000001',
  empresaB: 'bbbbbbbb-0000-4000-8000-000000000001',
  ownerA: 'aaaaaaaa-0000-4000-8000-0000000000a1',
  rhA: 'aaaaaaaa-0000-4000-8000-0000000000a2',
  ownerB: 'bbbbbbbb-0000-4000-8000-0000000000b1',
  superAdmin: 'ffffffff-0000-4000-8000-0000000000f1',
};

// ---------- a lógica pura ----------
function logica() {
  const ini = origem.indexOf('// ---- LÓGICA DA COBRANÇA');
  const fim = origem.indexOf('// ---- fim: lógica da cobrança');
  assert.ok(ini >= 0 && fim > ini);
  const ctx = vm.createContext({
    console,
    String,
    Array,
    Object,
    JSON,
    Set,
    Date,
    Math,
    Number,
    Intl,
    RegExp,
    encodeURIComponent,
    crypto,
  });
  vm.runInContext(nodeModule.stripTypeScriptTypes(origem.slice(ini, fim)), ctx);
  return { ctx, ler: (expr) => vm.runInContext(expr, ctx) };
}

// ---------- banco falso, com as travas do banco real ----------
function bancoFalso(seed = {}) {
  const t = {
    assinaturas: [],
    assinaturas_eventos: [],
    links_pagamento: [],
    cobrancas: [],
    perfis: [],
    empresas: [],
    super_admins: [],
    rate_limit_log: [],
    ...seed,
  };
  const unicas = {
    assinaturas: [['empresa_id']],
    assinaturas_eventos: [['empresa_id', 'tipo', 'chave']],
    cobrancas: [['order_nsu'], ['empresa_id', 'ciclo', 'vencimento', 'valor_centavos']],
  };
  const violaUnica = (nome, linha, ignorar) =>
    (unicas[nome] || []).some((cols) => t[nome].some((r) => r !== ignorar && cols.every((c) => r[c] === linha[c])));
  let contador = 0;
  function from(nome) {
    const q = { filtros: [], patch: null, devolve: false, contagem: false };
    const linhas = () => t[nome].filter((r) => q.filtros.every((f) => f(r)));
    const api = {
      select(_cols, opts) {
        if (opts && opts.count) q.contagem = true;
        else if (q.patch) q.devolve = true;
        return api;
      },
      eq(c, v) {
        q.filtros.push((r) => r[c] === v);
        return api;
      },
      neq(c, v) {
        q.filtros.push((r) => r[c] !== v);
        return api;
      },
      gte(c, v) {
        q.filtros.push((r) => String(r[c]) >= v);
        return api;
      },
      async maybeSingle() {
        const l = linhas();
        return { data: l[0] ? { ...l[0] } : null, error: null };
      },
      insert(linha) {
        if (violaUnica(nome, linha))
          return Promise.resolve({ error: { message: 'duplicate key value violates unique constraint' } });
        const padrao =
          nome === 'cobrancas'
            ? {
                status: 'aberta',
                id: `cob-${++contador}`,
                link_url: null,
                link_valido_ate: null,
                transaction_nsu: null,
              }
            : nome === 'rate_limit_log'
              ? { criado_em: new Date(AGORA).toISOString() }
              : {};
        t[nome].push({ ...padrao, ...linha });
        return Promise.resolve({ error: null });
      },
      upsert(linha, { onConflict }) {
        const existente = t[nome].find((r) => r[onConflict] === linha[onConflict]);
        if (existente) Object.assign(existente, linha);
        else t[nome].push({ ...linha });
        return Promise.resolve({ error: null });
      },
      update(patch) {
        q.patch = patch;
        return api;
      },
      then(resolve) {
        if (q.patch) {
          const alvo = linhas();
          // a trava de unicidade do banco real: a mesma transação nunca confirma duas cobranças
          if (
            nome === 'cobrancas' &&
            alvo.length > 0 &&
            q.patch.transaction_nsu &&
            t.cobrancas.some((r) => r.transaction_nsu === q.patch.transaction_nsu && !alvo.includes(r))
          ) {
            return resolve({
              data: null,
              error: { message: 'duplicate key value violates unique constraint "cobrancas_transaction_nsu_key"' },
            });
          }
          alvo.forEach((r) => Object.assign(r, q.patch));
          return resolve({ data: q.devolve ? alvo.map((r) => ({ id: r.id })) : null, error: null });
        }
        const l = linhas();
        if (q.contagem) return resolve({ count: l.length, data: null, error: null });
        return resolve({ data: l.map((r) => ({ ...r })), error: null });
      },
    };
    return api;
  }
  return { from, t };
}
const SEED = () => ({
  empresas: [
    { id: ID.empresaA, nome_fantasia: 'Loja Aurora', trial_ate: iso(7), is_pagante: false, acesso_suspenso: false },
    { id: ID.empresaB, nome_fantasia: 'Padaria Sol', trial_ate: iso(7), is_pagante: false, acesso_suspenso: false },
  ],
  perfis: [
    {
      id: ID.ownerA,
      empresa_id: ID.empresaA,
      nome: 'Ana Souza',
      email: 'ana@aurora.com',
      papel: 'owner',
      desativado: false,
    },
    { id: ID.rhA, empresa_id: ID.empresaA, nome: 'RH', email: 'rh@aurora.com', papel: 'rh', desativado: false },
    { id: ID.ownerB, empresa_id: ID.empresaB, nome: 'Beto', email: 'beto@sol.com', papel: 'owner', desativado: false },
  ],
  super_admins: [{ id: ID.superAdmin }],
  links_pagamento: [
    { plano: 'essencial', tipo: 'primeira', url: 'https://pague.exemplo.com/essencial-fixo' },
    { plano: 'essencial', tipo: 'mensalidade', url: 'https://pague.exemplo.com/essencial-mensal-fixo' },
  ],
});
const ASSIN = (empresa, extra = {}) => ({
  empresa_id: empresa,
  plano: 'essencial',
  status: 'agendada',
  mensalidade_centavos: 29700,
  implantacao_centavos: 0,
  primeira_cobranca_centavos: 29700,
  primeira_cobranca_em: '2026-11-12',
  ultima_cobranca_em: null,
  proxima_cobranca_em: null,
  aceite_em: 'x',
  aceite_texto: 'y',
  ...extra,
});
const MENSAL = (empresa, extra = {}) =>
  ASSIN(empresa, {
    status: 'ativa',
    primeira_cobranca_em: '2026-10-12',
    ultima_cobranca_em: '2026-10-12',
    proxima_cobranca_em: '2026-11-12',
    pago_em: '2026-10-12T15:00:00Z',
    ...extra,
  });

// ---------- a função inteira, com InfinitePay simulado ----------
function montarFuncao({ configurado = true, ativa = true, seed = SEED(), api = {} } = {}) {
  let handler;
  const banco = bancoFalso(seed);
  const usuarios = new Set([ID.ownerA, ID.rhA, ID.ownerB, ID.superAdmin]);
  let relogio = AGORA;
  const ambiente = {
    SUPABASE_URL: 'https://x.supabase.co',
    SUPABASE_ANON_KEY: 'anon',
    SUPABASE_SERVICE_ROLE_KEY: CHAVE_SERVICO,
    COBRANCA_ATIVA: ativa ? 'true' : 'false',
    URL_SITE: 'https://sistema.inetris.com.br',
    EMAIL_EQUIPE: 'equipe@x.com',
    ...(configurado ? { INFINITEPAY_API_KEY: CHAVE_API, INFINITEPAY_HANDLE: HANDLE } : {}),
    ...api.env,
  };
  const reg = { links: [], verificacoes: [], emails: [], logs: [] };
  const pagamentos = {}; // transaction_nsu -> resposta da verificação (ou 'erro' / 'http500')
  let numeroLink = 0;
  const falhaCriarLink = { valor: api.falhaCriarLink || null };
  class DataFixa extends Date {
    constructor(...a) {
      if (a.length) super(...a);
      else super(relogio);
    }
    static now() {
      return relogio;
    }
  }
  const fetchFalso = async (url, init) => {
    const u = String(url);
    if (u === 'https://api.checkout.infinitepay.io/links') {
      reg.links.push({ headers: init.headers, corpo: JSON.parse(init.body) });
      if (falhaCriarLink.valor === 'http500') return { ok: false, status: 500, json: async () => ({}) };
      if (falhaCriarLink.valor === 'sem_url') return { ok: true, status: 200, json: async () => ({}) };
      return {
        ok: true,
        status: 200,
        json: async () => ({ url: `https://checkout.infinitepay.com.br/inetris-933?lenc=codigo${++numeroLink}` }),
      };
    }
    if (u === 'https://api.checkout.infinitepay.io/payment_check') {
      const corpo = JSON.parse(init.body);
      reg.verificacoes.push({ headers: init.headers, corpo });
      const r = pagamentos[corpo.transaction_nsu];
      if (r === 'erro') throw new Error('rede');
      if (r === 'http500') return { ok: false, status: 500, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => r || { success: true, paid: false } };
    }
    if (u === 'https://x.supabase.co/functions/v1/enviar-email') {
      const corpo = JSON.parse(init.body);
      reg.emails.push({
        para: corpo.destinatario,
        assunto: corpo.assunto,
        html: corpo.corpoHtml,
        autorizacao: init.headers.Authorization,
      });
      return { ok: true, status: 200, text: async () => '' };
    }
    throw new Error(`fetch inesperado: ${u}`);
  };
  const ctx = vm.createContext({
    URL,
    crypto,
    console: { log() {}, warn() {}, error: (...a) => reg.logs.push(a.map(String).join(' ')) },
    String,
    Array,
    Object,
    JSON,
    Set,
    Math,
    Number,
    Promise,
    Intl,
    RegExp,
    encodeURIComponent,
    Response,
    Date: DataFixa,
    serve: (h) => {
      handler = h;
    },
    createClient: (url, chave, opcoesCliente) => {
      if (opcoesCliente && opcoesCliente.global) {
        const token = String(opcoesCliente.global.headers.Authorization || '').replace(/^Bearer\s+/i, '');
        return { auth: { getUser: async () => ({ data: { user: usuarios.has(token) ? { id: token } : null } }) } };
      }
      return banco;
    },
    Deno: { env: { get: (k) => ambiente[k] } },
    fetch: fetchFalso,
  });
  vm.runInContext(nodeModule.stripTypeScriptTypes(origem.replace(/^import .*$/gm, '')), ctx);
  async function chamar(
    corpo,
    { quem = null, servidor = false, aviso = false, texto = null, ip = '203.0.113.5' } = {}
  ) {
    const auth = servidor ? `Bearer ${CHAVE_SERVICO}` : quem ? `Bearer ${quem}` : null;
    const req = {
      method: 'POST',
      url: `https://x.supabase.co/functions/v1/cobranca${aviso ? '?acao=aviso' : ''}`,
      headers: { get: (k) => ({ authorization: auth, 'x-forwarded-for': ip })[k.toLowerCase()] || null },
      json: async () => (corpo instanceof Error ? Promise.reject(corpo) : corpo),
      text: async () => (texto !== null ? texto : JSON.stringify(corpo)),
    };
    const resp = await handler(req);
    const t = await resp.text();
    let json = null;
    try {
      json = JSON.parse(t);
    } catch (_) {}
    return { status: resp.status, json, texto: t };
  }
  return { chamar, banco, reg, pagamentos, falhaCriarLink, avancar: (ms) => (relogio += ms) };
}
const comPrimeira = (extra) => ({ ...SEED(), assinaturas: [ASSIN(ID.empresaA, extra)] });
const comMensalidade = (extra) => ({ ...SEED(), assinaturas: [MENSAL(ID.empresaA, extra)] });

// O aviso de pagamento aprovado, no formato da documentação (a parte "paid" do webhook).
const AVISO_PAGO = (order, extra = {}) => ({
  event_type: 'paid',
  invoice_type: 'external_checkout',
  invoice_slug: 'INV123XYZ',
  amount: 29700,
  paid_amount: 29700,
  installments: 1,
  capture_method: 'credit_card',
  transaction_nsu: 'T-0001-aaaa-bbbb',
  order_nsu: order,
  receipt_url: 'https://comprovante.infinitepay.io/123',
  items: [{ description: 'x', quantity: 1, price: 29700 }],
  ...extra,
});
const VERIFICADO = (extra = {}) => ({
  success: true,
  paid: true,
  amount: 29700,
  paid_amount: 29700,
  installments: 1,
  capture_method: 'credit_card',
  ...extra,
});
// Cria a cobrança (como a tela de Pagamento faz) e devolve o código do pedido.
async function criarCobranca(f, quem = ID.ownerA) {
  const r = await f.chamar({ action: 'resumo' }, { quem });
  assert.equal(r.status, 200);
  const c = f.banco.t.cobrancas[f.banco.t.cobrancas.length - 1];
  assert.ok(c && c.order_nsu, 'a cobrança não foi criada');
  return c;
}
const nasceu = (f) => f.banco.t.cobrancas.length;

// ======================= a lógica pura =======================
test(
  'o pedido de criação do link: formato da documentação, sem dado pessoal do cliente e sem a InfiniteTag (a chave identifica a conta)',
  opcoes,
  () => {
    const { ler } = logica();
    const base = {
      orderNsu: 'ins-11111111-1111-4111-8111-111111111111',
      descricao: 'INETRIS plano Essencial: primeira mensalidade',
      valorCentavos: 29700,
      redirectUrl: 'https://s.com/pagamento-retorno.html',
      webhookUrl: 'https://x.supabase.co/functions/v1/cobranca?acao=aviso',
      validoAteISO: '2027-03-10',
      parcelasAbsorvidas: 1,
    };
    const p = plano(ler(`montarPayloadLink(${JSON.stringify({ ...base, ciclo: 'primeira' })})`));
    assert.deepEqual(p, {
      order_nsu: base.orderNsu,
      items: [{ description: base.descricao, quantity: 1, price: 29700 }],
      redirect_url: base.redirectUrl,
      webhook: { url: base.webhookUrl, events: ['paid', 'refunded', 'canceled'] },
      options: {
        assured_installments: 1,
        single_payment: true,
        valid_until: '2027-03-10T23:59:59-03:00',
        payment_methods_enabled: ['credit_card'],
      },
    });
    assert.ok(!('customer' in p) && !('handle' in p) && !('address' in p));
    assert.deepEqual(
      plano(ler(`montarPayloadLink(${JSON.stringify({ ...base, ciclo: 'mensalidade' })})`)).options
        .payment_methods_enabled,
      ['credit_card', 'pix'],
      'Pix só na mensalidade'
    );
  }
);

test(
  'métodos: primeiro pagamento só cartão; mensalidade cartão e Pix; o que o banco guarda e o que a verificação aceita',
  opcoes,
  () => {
    const { ler } = logica();
    assert.deepEqual(
      [
        plano(ler("metodosDoCiclo('primeira')")),
        plano(ler("metodosDoCiclo('mensalidade')")),
        plano(ler("metodosDoCiclo('qualquer')")),
      ],
      [['credit_card'], ['credit_card', 'pix'], ['credit_card']]
    );
    assert.deepEqual(
      [ler("nomeDosMetodos(['credit_card'])"), ler("nomeDosMetodos(['credit_card','pix'])")],
      ['cartao', 'cartao_pix']
    );
    assert.deepEqual(
      [
        plano(ler("metodosDaCobranca('cartao')")),
        plano(ler("metodosDaCobranca('cartao_pix')")),
        plano(ler("metodosDaCobranca('lixo')")),
      ],
      [['credit_card'], ['credit_card', 'pix'], ['credit_card']]
    );
  }
);

test('parcelas absorvidas: padrão 1 (à vista), só números de 0 a 12', opcoes, () => {
  const { ler } = logica();
  const f = (v) => ler(`parcelasAbsorvidas(${JSON.stringify(v)})`);
  assert.deepEqual(
    [undefined, null, '', 'abc', '1', '0', '12', '13', '-1', '2.5'].map(f),
    [1, 1, 1, 1, 1, 0, 12, 1, 1, 1]
  );
  assert.equal(f('3'), 3);
});

test('a descrição do link cabe nos 128 caracteres e diz plano, ciclo e vencimento', opcoes, () => {
  const { ler } = logica();
  assert.equal(
    ler("descricaoDoLink('Essencial', 'primeira', '2026-11-12')"),
    'INETRIS plano Essencial: primeira mensalidade'
  );
  assert.equal(
    ler("descricaoDoLink('Gestão', 'mensalidade', '2026-12-10')"),
    'INETRIS plano Gestão: mensalidade com vencimento em 10/12/2026'
  );
  assert.equal(ler(`descricaoDoLink(${JSON.stringify('X'.repeat(300))}, 'primeira', '2026-11-12')`).length, 128);
});

test(
  'o aviso é lido com desconfiança: só o formato certo vale, slug de dois nomes, recibo só https, números só inteiros',
  opcoes,
  () => {
    const { ler } = logica();
    const lido = (c) => plano(ler(`lerAviso(${JSON.stringify(c)})`));
    const ok = lido(AVISO_PAGO('ins-11111111-1111-4111-8111-111111111111'));
    assert.deepEqual(
      [ok.evento, ok.orderNsu, ok.transactionNsu, ok.slug, ok.amount, ok.paidAmount, ok.captureMethod, ok.receiptUrl],
      [
        'paid',
        'ins-11111111-1111-4111-8111-111111111111',
        'T-0001-aaaa-bbbb',
        'INV123XYZ',
        29700,
        29700,
        'credit_card',
        'https://comprovante.infinitepay.io/123',
      ]
    );
    assert.equal(
      lido({ ...AVISO_PAGO('ins-11111111-1111-4111-8111-111111111111'), invoice_slug: undefined, slug: 'OUTRO' }).slug,
      'OUTRO'
    );
    assert.equal(
      lido({ ...AVISO_PAGO('ins-11111111-1111-4111-8111-111111111111'), receipt_url: 'javascript:alert(1)' })
        .receiptUrl,
      null
    );
    assert.equal(lido({ ...AVISO_PAGO('ins-11111111-1111-4111-8111-111111111111'), amount: 'dez' }).amount, null);
    assert.equal(lido({ ...AVISO_PAGO('ins-11111111-1111-4111-8111-111111111111'), amount: 10.5 }).amount, null);
    for (const ruim of [
      null,
      'texto',
      42,
      [],
      {},
      { event_type: 'paid' },
      { order_nsu: 'ins-11111111-1111-4111-8111-111111111111' },
      AVISO_PAGO('PED-2025-001'),
      AVISO_PAGO('ins-' + 'x'.repeat(40)),
      { ...AVISO_PAGO('ins-11111111-1111-4111-8111-111111111111'), event_type: '' },
    ])
      assert.equal(ler(`lerAviso(${JSON.stringify(ruim)})`), null, JSON.stringify(ruim).slice(0, 60));
  }
);

test(
  'a verificação só confirma se TUDO bate: pago, valor igual ao da cobrança, valor pago não menor, método permitido',
  opcoes,
  () => {
    const { ler } = logica();
    const av = (r, c = { valor_centavos: 29700, metodos: 'cartao' }) =>
      plano(ler(`avaliarVerificacao(${JSON.stringify(r)}, ${JSON.stringify(c)})`));
    assert.deepEqual(av(VERIFICADO()), { confirmado: true, motivo: 'ok' });
    assert.equal(
      av(VERIFICADO({ paid_amount: 30500 })).confirmado,
      true,
      'juros de parcelamento pagos pelo cliente: paid_amount maior é normal'
    );
    assert.equal(
      av(VERIFICADO({ capture_method: 'pix' }), { valor_centavos: 29700, metodos: 'cartao_pix' }).confirmado,
      true
    );
    assert.deepEqual(
      [
        av({ success: true, paid: false }).motivo,
        av(null).motivo,
        av('x').motivo,
        av({}).motivo,
        av({ success: false, paid: true }).motivo,
      ],
      ['nao_pago', 'nao_pago', 'nao_pago', 'nao_pago', 'nao_pago']
    );
    assert.equal(av(VERIFICADO({ amount: 100 })).motivo, 'valor_diferente');
    assert.equal(av(VERIFICADO({ amount: '29700' })).motivo, 'valor_diferente');
    assert.equal(av(VERIFICADO({ amount: undefined })).motivo, 'valor_diferente');
    assert.equal(av(VERIFICADO({ paid_amount: 29000 })).motivo, 'valor_pago_menor');
    assert.equal(av(VERIFICADO({ paid_amount: undefined })).motivo, 'valor_pago_menor');
    assert.equal(
      av(VERIFICADO({ capture_method: 'pix' })).motivo,
      'metodo_nao_permitido',
      'Pix no primeiro pagamento não vale'
    );
    assert.equal(
      av(VERIFICADO({ capture_method: 'boleto' }), { valor_centavos: 29700, metodos: 'cartao_pix' }).motivo,
      'metodo_nao_permitido'
    );
    assert.equal(av(VERIFICADO({ capture_method: undefined })).motivo, 'metodo_nao_permitido');
  }
);

test('os e-mails: tudo que vem de fora entra escapado, e o comprovante só se for https', opcoes, () => {
  const { ler } = logica();
  const ruim = '<img src=x onerror=alert(1)>';
  const eq = plano(
    ler(
      `montarEmailEquipePagamento(${JSON.stringify({ empresa: ruim, plano: ruim, ciclo: ruim, valor: ruim, valorPago: ruim, forma: ruim, transacao: ruim, recibo: ruim, origem: ruim, proximo: ruim })})`
    )
  );
  const al = plano(
    ler(
      `montarEmailAlerta(${JSON.stringify({ titulo: ruim, empresa: ruim, motivo: ruim, valor: ruim, transacao: ruim })})`
    )
  );
  const cl = plano(
    ler(
      `montarEmailPagamentoCliente(${JSON.stringify({ nome: ruim, empresa: ruim, valor: ruim, proximo: ruim, recibo: 'https://x.com/"><script>1</script>' })})`
    )
  );
  for (const e of [eq, al, cl])
    assert.ok(!e.corpoHtml.includes('<img src=x') && !e.corpoHtml.includes('<script>'), e.assunto);
  assert.ok(!/[\r\n]/.test(eq.assunto) && !/[\r\n]/.test(al.assunto));
  const bom = plano(
    ler(
      "montarEmailEquipePagamento({ empresa: 'Loja Aurora', plano: 'Essencial', ciclo: 'mensalidade', valor: 'R$ 297,00', valorPago: 'R$ 297,00', forma: 'Pix', transacao: 'T-1', recibo: null, origem: 'aviso', proximo: '10/12/2026' })"
    )
  );
  assert.equal(bom.assunto, 'Pagamento confirmado: Loja Aurora (R$ 297,00, Pix)');
  for (const t of [
    'Loja Aurora',
    'Essencial',
    'mensalidade',
    'R$ 297,00',
    'Pix',
    'T-1',
    'não informado',
    '10/12/2026',
    'número da transação',
  ])
    assert.ok(bom.corpoHtml.includes(t), t);
  const ok = plano(
    ler(
      "montarEmailPagamentoCliente({ nome: 'Ana', empresa: 'Loja', valor: 'R$ 297,00', proximo: '10/12/2026', recibo: 'https://comprovante.infinitepay.io/123' })"
    )
  );
  assert.ok(
    ok.corpoHtml.includes('href="https://comprovante.infinitepay.io/123"') && ok.corpoHtml.includes('Ver o comprovante')
  );
});

// ======================= criar o link de cada empresa =======================
test(
  'na janela de pagamento, a empresa recebe um link SÓ DELA criado pela API, e o pedido sai exatamente como a documentação pede',
  opcoes,
  async () => {
    const f = montarFuncao({ seed: comPrimeira() }); // faltam 2 dias para o fim do teste
    const r = await f.chamar({ action: 'resumo' }, { quem: ID.ownerA });
    assert.equal(r.status, 200);
    assert.equal(f.reg.links.length, 1);
    const [{ headers, corpo }] = f.reg.links;
    assert.equal(headers['X-Api-Key'], CHAVE_API);
    assert.equal(headers['Content-Type'], 'application/json');
    assert.match(corpo.order_nsu, /^ins-[0-9a-f-]{36}$/);
    assert.deepEqual(corpo.items, [
      { description: 'INETRIS plano Essencial: primeira mensalidade', quantity: 1, price: 29700 },
    ]);
    assert.equal(corpo.redirect_url, 'https://sistema.inetris.com.br/pagamento-retorno.html');
    assert.deepEqual(corpo.webhook, {
      url: 'https://x.supabase.co/functions/v1/cobranca?acao=aviso',
      events: ['paid', 'refunded', 'canceled'],
    });
    assert.deepEqual(corpo.options, {
      assured_installments: 1,
      single_payment: true,
      valid_until: '2027-03-10T23:59:59-03:00',
      payment_methods_enabled: ['credit_card'],
    });
    const [c] = f.banco.t.cobrancas;
    assert.deepEqual(
      [
        c.empresa_id,
        c.ciclo,
        c.vencimento,
        c.valor_centavos,
        c.metodos,
        c.status,
        c.order_nsu,
        c.link_url,
        c.link_valido_ate,
      ],
      [
        ID.empresaA,
        'primeira',
        '2026-11-12',
        29700,
        'cartao',
        'aberta',
        corpo.order_nsu,
        'https://checkout.infinitepay.com.br/inetris-933?lenc=codigo1',
        '2027-03-10',
      ]
    );
    assert.equal(r.json.assinatura.link, 'https://checkout.infinitepay.com.br/inetris-933?lenc=codigo1');
    assert.ok(!r.texto.includes('essencial-fixo'), 'o link fixo não aparece quando o da API existe');
  }
);

test('a MENSALIDADE aceita cartão e Pix, com o vencimento e o valor da mensalidade', opcoes, async () => {
  const f = montarFuncao({ seed: comMensalidade({ proxima_cobranca_em: '2026-11-12' }) });
  await f.chamar({ action: 'resumo' }, { quem: ID.ownerA });
  const [{ corpo }] = f.reg.links;
  assert.deepEqual(corpo.options.payment_methods_enabled, ['credit_card', 'pix']);
  assert.equal(corpo.items[0].description, 'INETRIS plano Essencial: mensalidade com vencimento em 12/11/2026');
  const [c] = f.banco.t.cobrancas;
  assert.deepEqual([c.ciclo, c.metodos, c.vencimento], ['mensalidade', 'cartao_pix', '2026-11-12']);
});

test(
  'o link é criado UMA vez por ciclo (abrir a tela de novo não cria outro), e fora da janela nada é criado',
  opcoes,
  async () => {
    const f = montarFuncao({ seed: comPrimeira() });
    const a = await f.chamar({ action: 'resumo' }, { quem: ID.ownerA });
    const b = await f.chamar({ action: 'resumo' }, { quem: ID.ownerA });
    assert.equal(f.reg.links.length, 1);
    assert.equal(a.json.assinatura.link, b.json.assinatura.link);
    const longe = montarFuncao({ seed: comPrimeira({ primeira_cobranca_em: '2026-11-20' }) });
    const r = await longe.chamar({ action: 'resumo' }, { quem: ID.ownerA });
    assert.deepEqual([longe.reg.links.length, nasceu(longe), r.json.assinatura.link], [0, 0, null]);
  }
);

test(
  'o InfinitePay fora do ar ou respondendo sem link: a pessoa continua pagando pelo link fixo do plano e a próxima abertura tenta de novo',
  opcoes,
  async () => {
    for (const modo of ['http500', 'sem_url']) {
      const f = montarFuncao({ seed: comPrimeira(), api: { falhaCriarLink: modo } });
      const r = await f.chamar({ action: 'resumo' }, { quem: ID.ownerA });
      assert.equal(r.json.assinatura.link, 'https://pague.exemplo.com/essencial-fixo', modo);
      assert.equal(f.banco.t.cobrancas[0].link_url, null);
      assert.ok(
        f.reg.logs.some((l) => l.includes('Falha ao criar o link no InfinitePay')),
        'registra o motivo no log'
      );
      f.falhaCriarLink.valor = null; // o InfinitePay voltou
      const r2 = await f.chamar({ action: 'resumo' }, { quem: ID.ownerA });
      assert.match(r2.json.assinatura.link, /^https:\/\/checkout\.infinitepay\.com\.br\//, modo);
      assert.equal(f.banco.t.cobrancas.length, 1, 'continua UMA cobrança');
    }
  }
);

test(
  'sem a chave do InfinitePay configurada o comportamento é o de antes (link fixo, nenhuma chamada ao InfinitePay)',
  opcoes,
  async () => {
    const f = montarFuncao({ configurado: false, seed: comPrimeira() });
    const r = await f.chamar({ action: 'resumo' }, { quem: ID.ownerA });
    assert.equal(r.json.assinatura.link, 'https://pague.exemplo.com/essencial-fixo');
    assert.deepEqual([f.reg.links.length, nasceu(f)], [0, 0]);
  }
);

test(
  'trocar de plano com o link já criado: nasce outra cobrança com o valor do plano novo; a antiga sai de cena quando o ciclo é confirmado',
  opcoes,
  async () => {
    const f = montarFuncao({ seed: comPrimeira() });
    await f.chamar({ action: 'resumo' }, { quem: ID.ownerA });
    f.banco.t.assinaturas[0].plano = 'gestao';
    f.banco.t.assinaturas[0].mensalidade_centavos = 59700;
    f.banco.t.assinaturas[0].primeira_cobranca_centavos = 59700;
    const r = await f.chamar({ action: 'resumo' }, { quem: ID.ownerA });
    assert.equal(f.banco.t.cobrancas.length, 2);
    assert.deepEqual(
      f.banco.t.cobrancas.map((c) => c.valor_centavos),
      [29700, 59700]
    );
    assert.equal(f.reg.links[1].corpo.items[0].price, 59700);
    assert.equal(r.json.assinatura.link, 'https://checkout.infinitepay.com.br/inetris-933?lenc=codigo2');
  }
);

test(
  'link vencido: o pedido ganha um código novo (o antigo não pode mais ser pago) e um link novo',
  opcoes,
  async () => {
    const f = montarFuncao({ seed: comPrimeira() });
    const primeiro = await criarCobranca(f);
    const antigo = primeiro.order_nsu;
    f.banco.t.cobrancas[0].link_valido_ate = '2026-11-09'; // venceu ontem
    const r = await f.chamar({ action: 'resumo' }, { quem: ID.ownerA });
    assert.equal(f.banco.t.cobrancas.length, 1);
    assert.notEqual(f.banco.t.cobrancas[0].order_nsu, antigo);
    assert.equal(f.reg.links.length, 2);
    assert.equal(f.reg.links[1].corpo.order_nsu, f.banco.t.cobrancas[0].order_nsu);
    assert.equal(r.json.assinatura.link, 'https://checkout.infinitepay.com.br/inetris-933?lenc=codigo2');
  }
);

test(
  'a ação de SISTEMA (garantir_cobranca) só atende a chave de serviço; sessão de usuário, visitante e chave errada são recusados',
  opcoes,
  async () => {
    const f = montarFuncao({ seed: comPrimeira() });
    const corpo = { action: 'garantir_cobranca', empresa_id: ID.empresaA };
    for (const quem of [ID.ownerA, ID.superAdmin, 'chave-errada', null])
      assert.equal((await f.chamar(corpo, { quem })).status, 403, String(quem));
    assert.equal(
      (await f.chamar({ action: 'garantir_cobranca', empresa_id: "x'; drop table assinaturas;--" }, { servidor: true }))
        .status,
      400
    );
    assert.deepEqual(
      (await f.chamar({ action: 'garantir_cobranca', empresa_id: ID.empresaB }, { servidor: true })).json,
      { link: null, origem: null },
      'sem assinatura: nada'
    );
    assert.equal(nasceu(f), 0);
    const ok = await f.chamar(corpo, { servidor: true });
    assert.deepEqual(
      [ok.status, ok.json.origem, /^https:\/\/checkout\.infinitepay\.com\.br\//.test(ok.json.link)],
      [200, 'api', true]
    );
  }
);

test(
  'a chave do InfinitePay NUNCA aparece em resposta, e-mail, banco ou log, e só é enviada ao criar o link (nunca na verificação)',
  opcoes,
  async () => {
    const f = montarFuncao({ seed: comPrimeira() });
    const c = await criarCobranca(f);
    f.pagamentos['T-0001-aaaa-bbbb'] = VERIFICADO();
    const r = await f.chamar(AVISO_PAGO(c.order_nsu), { aviso: true });
    assert.equal(r.status, 200);
    const tudo = JSON.stringify([f.banco.t, f.reg.emails, f.reg.logs, r.texto]);
    assert.ok(!tudo.includes(CHAVE_API), 'a chave vazou');
    assert.ok(f.reg.links.every((l) => l.headers['X-Api-Key'] === CHAVE_API));
    assert.ok(
      f.reg.verificacoes.every((v) => !('X-Api-Key' in v.headers) && !JSON.stringify(v.corpo).includes(CHAVE_API))
    );
  }
);

// ======================= o aviso de pagamento (webhook) =======================
test(
  'PAGO: o sistema CONFERE no InfinitePay (com a InfiniteTag, o pedido, a transação e a fatura) e só então confirma tudo',
  opcoes,
  async () => {
    const f = montarFuncao({ seed: comPrimeira() });
    const c = await criarCobranca(f);
    f.pagamentos['T-0001-aaaa-bbbb'] = VERIFICADO();
    const r = await f.chamar(AVISO_PAGO(c.order_nsu), { aviso: true });
    assert.deepEqual([r.status, r.json.estado], [200, 'confirmado']);
    assert.deepEqual(
      f.reg.verificacoes.map((v) => v.corpo),
      [{ handle: HANDLE, order_nsu: c.order_nsu, transaction_nsu: 'T-0001-aaaa-bbbb', slug: 'INV123XYZ' }]
    );
    const [cob] = f.banco.t.cobrancas;
    assert.deepEqual(
      [
        cob.status,
        cob.transaction_nsu,
        cob.slug,
        cob.capture_method,
        cob.valor_pago_centavos,
        cob.receipt_url,
        cob.origem_confirmacao,
        !!cob.paga_em,
      ],
      [
        'paga',
        'T-0001-aaaa-bbbb',
        'INV123XYZ',
        'credit_card',
        29700,
        'https://comprovante.infinitepay.io/123',
        'aviso',
        true,
      ]
    );
    const [a] = f.banco.t.assinaturas;
    assert.deepEqual(
      [a.status, a.ultima_cobranca_em, a.proxima_cobranca_em, a.pago_confirmado_por],
      ['ativa', '2026-11-10', '2026-12-10', null]
    );
    assert.equal(f.banco.t.empresas[0].is_pagante, true);
    const ev = f.banco.t.assinaturas_eventos.find((e) => e.tipo === 'pagamento_confirmado');
    assert.deepEqual(
      [ev.chave, ev.detalhes.via, ev.detalhes.origem, ev.detalhes.metodo, ev.detalhes.valor, ev.detalhes.valor_pago],
      ['T-0001-aaaa-bbbb', 'infinitepay', 'aviso', 'credit_card', 29700, 29700]
    );
    const equipe = f.reg.emails.find((e) => e.para === 'equipe@x.com');
    assert.equal(equipe.assunto, 'Pagamento confirmado: Loja Aurora (R$ 297,00, Cartão)');
    for (const t of [
      'T-0001-aaaa-bbbb',
      'primeiro pagamento',
      'aviso do InfinitePay (conferido)',
      '10/12/2026',
      'https://comprovante.infinitepay.io/123',
    ])
      assert.ok(equipe.html.includes(t), t);
    assert.deepEqual(
      f.reg.emails.filter((e) => e.para === 'ana@aurora.com').map((e) => e.assunto),
      ['Recebemos o seu pagamento do INETRIS'],
      'só o Administrador recebe, nunca o RH'
    );
    assert.ok(!f.reg.emails.some((e) => e.para === 'rh@aurora.com'));
  }
);

test('MENSALIDADE paga por Pix: aceita, o vencimento anda um mês e o link do ciclo fecha', opcoes, async () => {
  const f = montarFuncao({ seed: comMensalidade({ proxima_cobranca_em: '2026-11-12' }) });
  const c = await criarCobranca(f);
  f.pagamentos['T-PIX-1'] = VERIFICADO({ capture_method: 'pix' });
  const r = await f.chamar(AVISO_PAGO(c.order_nsu, { transaction_nsu: 'T-PIX-1', capture_method: 'pix' }), {
    aviso: true,
  });
  assert.equal(r.json.estado, 'confirmado');
  const [a] = f.banco.t.assinaturas;
  assert.deepEqual([a.status, a.ultima_cobranca_em, a.proxima_cobranca_em], ['ativa', '2026-11-10', '2026-12-12']);
  assert.equal(f.banco.t.cobrancas[0].capture_method, 'pix');
  assert.ok(f.reg.emails.find((e) => e.para === 'equipe@x.com').html.includes('Pix'));
});

test(
  'o juro de parcelamento pago pelo cliente (paid_amount MAIOR que o valor) é aceito e fica registrado',
  opcoes,
  async () => {
    const f = montarFuncao({ seed: comPrimeira() });
    const c = await criarCobranca(f);
    f.pagamentos['T-0001-aaaa-bbbb'] = VERIFICADO({ paid_amount: 31150, installments: 3 });
    assert.equal(
      (await f.chamar(AVISO_PAGO(c.order_nsu, { paid_amount: 31150 }), { aviso: true })).json.estado,
      'confirmado'
    );
    assert.deepEqual(
      [f.banco.t.cobrancas[0].valor_pago_centavos, f.banco.t.cobrancas[0].valor_centavos],
      [31150, 29700]
    );
  }
);

test(
  'Pix no PRIMEIRO pagamento (só cartão), valor diferente ou valor pago menor: NÃO confirma, registra e avisa a equipe, e responde 200 (não adianta tentar de novo)',
  opcoes,
  async () => {
    const casos = [
      ['pix no primeiro', VERIFICADO({ capture_method: 'pix' }), /forma de pagamento não é permitida/],
      ['valor diferente', VERIFICADO({ amount: 100, paid_amount: 100 }), /valor cobrado no InfinitePay é diferente/],
      ['valor pago menor', VERIFICADO({ paid_amount: 29000 }), /valor pago é menor/],
    ];
    for (const [nome, verificacao, texto] of casos) {
      const f = montarFuncao({ seed: comPrimeira() });
      const c = await criarCobranca(f);
      f.pagamentos['T-0001-aaaa-bbbb'] = verificacao;
      const r = await f.chamar(AVISO_PAGO(c.order_nsu), { aviso: true });
      assert.deepEqual([r.status, r.json.estado], [200, 'divergente'], nome);
      assert.equal(f.banco.t.cobrancas[0].status, 'aberta', nome);
      assert.deepEqual([f.banco.t.assinaturas[0].status, f.banco.t.empresas[0].is_pagante], ['agendada', false], nome);
      const alerta = f.reg.emails.find((e) => e.para === 'equipe@x.com');
      assert.ok(alerta.assunto.startsWith('ATENÇÃO: Pagamento divergente'), nome);
      assert.match(alerta.html, texto, nome);
      assert.ok(
        f.banco.t.assinaturas_eventos.some((e) => e.tipo === 'pagamento_divergente'),
        nome
      );
      assert.ok(
        !f.reg.emails.some((e) => e.para === 'ana@aurora.com'),
        `${nome}: o cliente não recebe "recebemos seu pagamento"`
      );
    }
  }
);

test(
  'ainda NÃO pago na verificação, ou verificação fora do ar: responde 400 (o InfinitePay tenta de novo) e nada muda',
  opcoes,
  async () => {
    for (const [nome, resposta] of [
      ['não pago', { success: true, paid: false }],
      ['rede', 'erro'],
      ['http 500', 'http500'],
    ]) {
      const f = montarFuncao({ seed: comPrimeira() });
      const c = await criarCobranca(f);
      f.pagamentos['T-0001-aaaa-bbbb'] = resposta;
      const r = await f.chamar(AVISO_PAGO(c.order_nsu), { aviso: true });
      assert.equal(r.status, 400, nome);
      assert.deepEqual([f.banco.t.cobrancas[0].status, f.banco.t.assinaturas[0].status], ['aberta', 'agendada'], nome);
      assert.equal(f.reg.emails.length, 0, nome);
    }
    const f = montarFuncao({ seed: comPrimeira() });
    const c = await criarCobranca(f);
    f.pagamentos['T-0001-aaaa-bbbb'] = { success: true, paid: false };
    assert.equal((await f.chamar(AVISO_PAGO(c.order_nsu), { aviso: true })).status, 400);
    f.pagamentos['T-0001-aaaa-bbbb'] = VERIFICADO(); // o pagamento foi aprovado e o InfinitePay reenviou o aviso
    assert.equal((await f.chamar(AVISO_PAGO(c.order_nsu), { aviso: true })).json.estado, 'confirmado');
  }
);

test(
  'aviso FALSO: pedido que não existe, formato errado, evento irrelevante, JSON quebrado ou enorme: ignorado, e NENHUMA chamada ao InfinitePay',
  opcoes,
  async () => {
    const f = montarFuncao({ seed: comPrimeira() });
    await criarCobranca(f);
    const antes = f.reg.verificacoes.length;
    const fantasma = 'ins-99999999-9999-4999-8999-999999999999';
    const casos = [
      [AVISO_PAGO(fantasma), 'pedido_desconhecido'],
      [AVISO_PAGO('PED-2025-001'), 'formato'],
      [{ event_type: 'paid' }, 'formato'],
      [{ ...AVISO_PAGO(f.banco.t.cobrancas[0].order_nsu), event_type: 'created' }, 'evento'],
      [{ ...AVISO_PAGO(f.banco.t.cobrancas[0].order_nsu), event_type: 'settled' }, 'evento'],
      [{ ...AVISO_PAGO(f.banco.t.cobrancas[0].order_nsu), event_type: 'payment_failed' }, 'evento'],
    ];
    for (const [corpo, motivo] of casos) {
      const r = await f.chamar(corpo, { aviso: true });
      assert.deepEqual([r.status, r.json.ignorado], [200, motivo], JSON.stringify(corpo).slice(0, 70));
    }
    assert.equal((await f.chamar(null, { aviso: true, texto: 'isto não é json' })).status, 400);
    assert.equal(
      (await f.chamar(null, { aviso: true, texto: JSON.stringify({ lixo: 'x'.repeat(25000) }) })).status,
      413
    );
    assert.equal(f.reg.verificacoes.length, antes, 'aviso falso não pode gastar chamadas ao InfinitePay');
    assert.deepEqual([f.banco.t.cobrancas[0].status, f.banco.t.assinaturas[0].status], ['aberta', 'agendada']);
  }
);

test(
  'o MESMO aviso duas vezes (ou dois ao mesmo tempo) confirma uma só vez: sem segunda verificação, sem e-mail em dobro, sem mover o vencimento duas vezes',
  opcoes,
  async () => {
    const f = montarFuncao({ seed: comPrimeira() });
    const c = await criarCobranca(f);
    f.pagamentos['T-0001-aaaa-bbbb'] = VERIFICADO();
    const [um, dois] = await Promise.all([
      f.chamar(AVISO_PAGO(c.order_nsu), { aviso: true }),
      f.chamar(AVISO_PAGO(c.order_nsu), { aviso: true }),
    ]);
    assert.deepEqual([um.status, dois.status], [200, 200]);
    assert.deepEqual([um.json.estado, dois.json.estado].sort(), ['confirmado', 'ja_processada']);
    const tres = await f.chamar(AVISO_PAGO(c.order_nsu), { aviso: true });
    assert.equal(tres.json.estado, 'ja_processada');
    assert.equal(f.reg.emails.filter((e) => e.para === 'equipe@x.com').length, 1);
    assert.equal(f.banco.t.assinaturas[0].proxima_cobranca_em, '2026-12-10');
    assert.equal(f.banco.t.assinaturas_eventos.filter((e) => e.tipo === 'pagamento_confirmado').length, 1);
    assert.equal(f.reg.verificacoes.length, 2, 'o 3º aviso nem consulta o InfinitePay (já estava paga)');
  }
);

test(
  'a MESMA transação do InfinitePay não confirma duas cobranças (a prova de uma empresa não vale para outra)',
  opcoes,
  async () => {
    const seed = { ...SEED(), assinaturas: [ASSIN(ID.empresaA), ASSIN(ID.empresaB)] };
    const f = montarFuncao({ seed });
    const ca = await criarCobranca(f, ID.ownerA);
    const cb = await criarCobranca(f, ID.ownerB);
    f.pagamentos['T-0001-aaaa-bbbb'] = VERIFICADO(); // a verificação diria "pago" para qualquer pedido com esta transação
    assert.equal((await f.chamar(AVISO_PAGO(ca.order_nsu), { aviso: true })).json.estado, 'confirmado');
    const r = await f.chamar(AVISO_PAGO(cb.order_nsu), { aviso: true });
    assert.deepEqual([r.status, r.json.estado], [200, 'divergente']);
    assert.deepEqual(
      f.banco.t.assinaturas.map((a) => a.status),
      ['ativa', 'agendada']
    );
    assert.equal(f.banco.t.cobrancas.find((c) => c.empresa_id === ID.empresaB).status, 'aberta');
    assert.ok(
      f.reg.emails.some(
        (e) => e.assunto.startsWith('ATENÇÃO') && /já foi usada para confirmar outra cobrança/.test(e.html)
      )
    );
  }
);

test(
  'pagamento de assinatura CANCELADA, ou de cobrança já cancelada: o dinheiro entrou, mas a assinatura não muda; a equipe é avisada (pode ser preciso devolver)',
  opcoes,
  async () => {
    const f = montarFuncao({ seed: comPrimeira() });
    const c = await criarCobranca(f);
    f.banco.t.assinaturas[0].status = 'cancelada';
    f.pagamentos['T-0001-aaaa-bbbb'] = VERIFICADO();
    const r = await f.chamar(AVISO_PAGO(c.order_nsu), { aviso: true });
    assert.deepEqual([r.status, r.json.estado], [200, 'sem_efeito']);
    assert.equal(f.banco.t.cobrancas[0].status, 'paga', 'o pagamento fica registrado');
    assert.deepEqual([f.banco.t.assinaturas[0].status, f.banco.t.empresas[0].is_pagante], ['cancelada', false]);
    assert.ok(
      f.reg.emails.some(
        (e) =>
          e.assunto.startsWith('ATENÇÃO: Pagamento recebido que NÃO alterou a assinatura') &&
          /talvez seja preciso devolver/.test(e.html)
      )
    );
    assert.ok(f.banco.t.assinaturas_eventos.some((e) => e.tipo === 'pagamento_sem_efeito'));
  }
);

test(
  'depois da confirmação MANUAL do Super Admin, o link aberto daquele ciclo fecha: pagar nele depois não mexe na assinatura e avisa a equipe (pagou duas vezes)',
  opcoes,
  async () => {
    const f = montarFuncao({ seed: comPrimeira() });
    const c = await criarCobranca(f);
    assert.equal(
      (await f.chamar({ action: 'confirmar_pagamento', empresa_id: ID.empresaA }, { quem: ID.superAdmin })).status,
      200
    );
    assert.equal(f.banco.t.cobrancas[0].status, 'cancelada');
    const depois = f.banco.t.assinaturas[0].proxima_cobranca_em;
    f.pagamentos['T-0001-aaaa-bbbb'] = VERIFICADO();
    const r = await f.chamar(AVISO_PAGO(c.order_nsu), { aviso: true });
    assert.equal(r.json.estado, 'sem_efeito');
    assert.equal(f.banco.t.assinaturas[0].proxima_cobranca_em, depois, 'o vencimento não anda de novo');
    assert.ok(
      f.reg.emails.some((e) => e.assunto.startsWith('ATENÇÃO: Pagamento recebido que NÃO alterou a assinatura'))
    );
  }
);

test(
  'o cliente paga o link ANTIGO depois de a empresa trocar de plano (valor de outro plano): o dinheiro entrou, mas a assinatura NÃO é confirmada com o plano errado; a equipe é avisada',
  opcoes,
  async () => {
    const f = montarFuncao({ seed: comPrimeira() });
    const antigo = await criarCobranca(f); // link de R$ 297 (Essencial)
    f.banco.t.assinaturas[0].plano = 'gestao';
    f.banco.t.assinaturas[0].mensalidade_centavos = 59700;
    f.banco.t.assinaturas[0].primeira_cobranca_centavos = 59700;
    await f.chamar({ action: 'resumo' }, { quem: ID.ownerA }); // agora existe também o link de R$ 597
    assert.equal(f.banco.t.cobrancas.length, 2);
    f.pagamentos['T-0001-aaaa-bbbb'] = VERIFICADO(); // pagou o de R$ 297
    const r = await f.chamar(AVISO_PAGO(antigo.order_nsu), { aviso: true });
    assert.deepEqual([r.status, r.json.estado], [200, 'sem_efeito']);
    assert.deepEqual(
      [f.banco.t.assinaturas[0].status, f.banco.t.empresas[0].is_pagante],
      ['agendada', false],
      'continua esperando o valor do plano atual'
    );
    assert.equal(
      f.banco.t.cobrancas.find((c) => c.order_nsu === antigo.order_nsu).status,
      'paga',
      'o pagamento fica registrado'
    );
    assert.ok(
      f.reg.emails.some(
        (e) =>
          e.assunto.startsWith('ATENÇÃO: Pagamento recebido que NÃO alterou a assinatura') &&
          /valor de outro plano/.test(e.html)
      )
    );
  }
);

test(
  'empresa SUSPENSA pela cobrança que paga a mensalidade: o acesso volta; suspensão feita à mão por outro motivo (assinatura ativa) não é desfeita',
  opcoes,
  async () => {
    const f = montarFuncao({ seed: comMensalidade({ status: 'suspensa', proxima_cobranca_em: '2026-11-01' }) });
    f.banco.t.empresas[0].is_pagante = true;
    f.banco.t.empresas[0].acesso_suspenso = true;
    const c = await criarCobranca(f);
    f.pagamentos['T-0001-aaaa-bbbb'] = VERIFICADO();
    assert.equal((await f.chamar(AVISO_PAGO(c.order_nsu), { aviso: true })).json.estado, 'confirmado');
    assert.deepEqual(
      [
        f.banco.t.empresas[0].acesso_suspenso,
        f.banco.t.assinaturas[0].status,
        f.banco.t.assinaturas[0].proxima_cobranca_em,
      ],
      [false, 'ativa', '2026-12-01']
    );
    const g = montarFuncao({ seed: comMensalidade({ proxima_cobranca_em: '2026-11-12' }) });
    g.banco.t.empresas[0].acesso_suspenso = true; // suspensa à mão
    const c2 = await criarCobranca(g);
    g.pagamentos['T-0001-aaaa-bbbb'] = VERIFICADO();
    await g.chamar(AVISO_PAGO(c2.order_nsu), { aviso: true });
    assert.equal(g.banco.t.empresas[0].acesso_suspenso, true);
  }
);

test(
  'ESTORNO e CANCELAMENTO: registrados e avisados à equipe UMA vez, sem desfazer nada sozinho (a verificação não diz como responde depois deles)',
  opcoes,
  async () => {
    const f = montarFuncao({ seed: comPrimeira() });
    const c = await criarCobranca(f);
    f.pagamentos['T-0001-aaaa-bbbb'] = VERIFICADO();
    await f.chamar(AVISO_PAGO(c.order_nsu), { aviso: true });
    f.reg.emails.length = 0;
    const estorno = { ...AVISO_PAGO(c.order_nsu), event_type: 'refunded' };
    const r = await f.chamar(estorno, { aviso: true });
    assert.deepEqual([r.status, r.json.registrado], [200, true]);
    assert.deepEqual(
      [f.banco.t.assinaturas[0].status, f.banco.t.cobrancas[0].status, f.banco.t.empresas[0].is_pagante],
      ['ativa', 'paga', true],
      'nada é desfeito sozinho'
    );
    assert.equal(f.reg.emails.length, 1);
    assert.ok(
      f.reg.emails[0].assunto.startsWith('ATENÇÃO: O InfinitePay informou um ESTORNO') &&
        f.reg.emails[0].html.includes('ainda não verificada')
    );
    await f.chamar(estorno, { aviso: true }); // o mesmo aviso de novo
    assert.equal(f.reg.emails.length, 1, 'não repete o alerta');
    const cancel = await f.chamar(
      { ...AVISO_PAGO(c.order_nsu), event_type: 'canceled', transaction_nsu: 'T-CANC' },
      { aviso: true }
    );
    assert.equal(cancel.json.registrado, true);
    assert.deepEqual(
      f.banco.t.assinaturas_eventos.filter((e) => /informado$/.test(e.tipo)).map((e) => e.tipo),
      ['estorno_informado', 'cancelamento_informado']
    );
  }
);

test(
  'limite de avisos por endereço: passou de 600 em uma hora, responde 429 (sem consultar o InfinitePay)',
  opcoes,
  async () => {
    const f = montarFuncao({ seed: comPrimeira() });
    for (let i = 0; i < 600; i++)
      f.banco.t.rate_limit_log.push({
        chave: '198.51.100.9',
        acao: 'cobranca_aviso',
        criado_em: new Date(AGORA).toISOString(),
      });
    const r = await f.chamar(AVISO_PAGO('ins-99999999-9999-4999-8999-999999999999'), {
      aviso: true,
      ip: '198.51.100.9',
    });
    assert.equal(r.status, 429);
    assert.equal(
      (await f.chamar(AVISO_PAGO('ins-99999999-9999-4999-8999-999999999999'), { aviso: true, ip: '198.51.100.10' }))
        .status,
      200,
      'outro endereço não é afetado'
    );
  }
);

test('cobrança DESLIGADA: o aviso é recusado (403) e nada é consultado nem alterado', opcoes, async () => {
  const f = montarFuncao({ seed: comPrimeira(), ativa: false });
  const r = await f.chamar(AVISO_PAGO('ins-99999999-9999-4999-8999-999999999999'), { aviso: true });
  assert.equal(r.status, 403);
  assert.deepEqual([f.reg.verificacoes.length, nasceu(f)], [0, 0]);
});

// ======================= o retorno do cliente =======================
const RETORNO = (c, extra = {}) => ({
  action: 'retorno',
  order_nsu: c.order_nsu,
  transaction_nsu: 'T-0001-aaaa-bbbb',
  slug: 'INV123XYZ',
  receipt_url: 'https://comprovante.infinitepay.io/123',
  ...extra,
});
test(
  'RETORNO do cliente (sem login): confere no InfinitePay do mesmo jeito, confirma, e responde só "confirmado" (sem expor dados da empresa)',
  opcoes,
  async () => {
    const f = montarFuncao({ seed: comPrimeira() });
    const c = await criarCobranca(f);
    f.pagamentos['T-0001-aaaa-bbbb'] = VERIFICADO();
    const r = await f.chamar(RETORNO(c));
    assert.deepEqual([r.status, r.json], [200, { estado: 'confirmado' }]);
    assert.deepEqual(
      [f.banco.t.cobrancas[0].origem_confirmacao, f.banco.t.assinaturas[0].status],
      ['retorno', 'ativa']
    );
    const de = await f.chamar(RETORNO(c));
    assert.deepEqual(de.json, { estado: 'confirmado' });
    assert.equal(f.reg.verificacoes.length, 1, 'o segundo retorno nem consulta de novo');
    assert.equal(f.reg.emails.filter((e) => e.para === 'equipe@x.com').length, 1);
  }
);

test(
  'RETORNO depois do aviso (o aviso chegou primeiro) ou antes dele: o resultado é o mesmo e confirma uma só vez',
  opcoes,
  async () => {
    const f = montarFuncao({ seed: comPrimeira() });
    const c = await criarCobranca(f);
    f.pagamentos['T-0001-aaaa-bbbb'] = VERIFICADO();
    await f.chamar(AVISO_PAGO(c.order_nsu), { aviso: true });
    assert.deepEqual((await f.chamar(RETORNO(c))).json, { estado: 'confirmado' });
    assert.equal(f.banco.t.assinaturas_eventos.filter((e) => e.tipo === 'pagamento_confirmado').length, 1);
    assert.equal(f.banco.t.cobrancas[0].origem_confirmacao, 'aviso');
  }
);

test(
  'RETORNO: ainda não pago = "pendente"; divergente = "divergente"; dados faltando, estranhos ou de pedido que não existe = "desconhecido" e nenhuma consulta ao InfinitePay',
  opcoes,
  async () => {
    const f = montarFuncao({ seed: comPrimeira() });
    const c = await criarCobranca(f);
    assert.deepEqual((await f.chamar(RETORNO(c))).json, { estado: 'pendente' });
    f.pagamentos['T-0001-aaaa-bbbb'] = VERIFICADO({ amount: 100, paid_amount: 100 });
    assert.deepEqual((await f.chamar(RETORNO(c))).json, { estado: 'divergente' });
    const antes = f.reg.verificacoes.length;
    for (const extra of [
      { order_nsu: 'PED-1' },
      { order_nsu: 'ins-99999999-9999-4999-8999-999999999999' },
      { transaction_nsu: '' },
      { transaction_nsu: "x'; drop--" },
      { slug: '' },
      { slug: '<script>' },
    ]) {
      assert.deepEqual((await f.chamar(RETORNO(c, extra))).json, { estado: 'desconhecido' }, JSON.stringify(extra));
    }
    assert.equal(f.reg.verificacoes.length, antes);
    const r = await f.chamar(RETORNO(c, { receipt_url: 'javascript:alert(1)' }));
    assert.notEqual(r.status, 500);
  }
);

test('RETORNO: limite por endereço (120 por hora) e recibo que não é https é descartado', opcoes, async () => {
  const f = montarFuncao({ seed: comPrimeira() });
  const c = await criarCobranca(f);
  f.pagamentos['T-0001-aaaa-bbbb'] = VERIFICADO();
  await f.chamar(RETORNO(c, { receipt_url: 'javascript:alert(1)' }));
  assert.equal(f.banco.t.cobrancas[0].receipt_url, null);
  for (let i = 0; i < 120; i++)
    f.banco.t.rate_limit_log.push({
      chave: '198.51.100.9',
      acao: 'cobranca_retorno',
      criado_em: new Date(AGORA).toISOString(),
    });
  assert.equal((await f.chamar(RETORNO(c), { ip: '198.51.100.9' })).status, 429);
});

// ======================= leitura do código =======================
test(
  'leitura do código: a chave só vai no pedido do link; a verificação leva handle, pedido, transação e fatura; a ação de sistema compara a chave de serviço',
  opcoes,
  () => {
    assert.equal((origem.match(/X-Api-Key/g) || []).length, 1, 'a chave aparece em um único lugar');
    assert.ok(/INFINITEPAY_API\/payment_check|\$\{INFINITEPAY_API\}\/payment_check/.test(origem));
    const verif = origem.slice(
      origem.indexOf('async function verificarNoInfinitePay'),
      origem.indexOf('// Garante a cobrança do ciclo atual')
    );
    assert.ok(!verif.includes('X-Api-Key') && !verif.includes('apiKey'));
    assert.ok(
      verif.includes('handle: cfg.handle') &&
        verif.includes('order_nsu: orderNsu') &&
        verif.includes('transaction_nsu: transactionNsu') &&
        verif.includes('slug')
    );
    assert.ok(!/console\.(log|error|warn)\([^)]*apiKey/.test(origem), 'a chave nunca vai para o log');
    assert.ok(origem.includes("(req.headers.get('Authorization') || '') === `Bearer ${chave}`"));
    assert.ok(origem.includes('acao=aviso') && origem.includes('pagamento-retorno.html'));
    assert.ok(/neq\('status', 'paga'\)/.test(origem), 'a cobrança só é marcada como paga uma vez');
  }
);
