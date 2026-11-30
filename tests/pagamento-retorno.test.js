// =========================================================================
// A página de retorno do pagamento (pagamento-retorno.html): onde o cliente cai depois de pagar no InfinitePay. Ela não decide nada:
// manda os dados da transação ao servidor, que confere no InfinitePay, e mostra o resultado. Roda num DOM simulado.
// =========================================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const html = fs.readFileSync(path.join(__dirname, '..', 'pagamento-retorno.html'), 'utf8');
const ORDER = 'ins-11111111-1111-4111-8111-111111111111';
const COMPLETO = `?order_nsu=${ORDER}&transaction_nsu=550e8400-e29b-41d4-a716-446655440000&slug=INV123XYZ&capture_method=credit_card&receipt_url=${encodeURIComponent('https://comprovante.infinitepay.io/123')}`;

function abrir({ consulta = COMPLETO, respostas = [{ estado: 'confirmado' }], falhaRede = false } = {}) {
  const chamadas = [];
  const dom = new JSDOM(html.replace(/<script src="ambiente\.js"><\/script>/, ''), {
    runScripts: 'dangerously',
    url: `https://sistema.inetris.com.br/pagamento-retorno.html${consulta}`,
    pretendToBeVisual: true,
    virtualConsole: new VirtualConsole(),
    beforeParse(w) {
      w.NORTE_AMBIENTE = { supabaseUrl: 'https://x.supabase.co', anonKey: 'anon-key' };
      w.setTimeout = (fn) => {
        fn();
        return 0;
      }; // sem esperar de verdade entre as tentativas
      w.fetch = async (url, init) => {
        chamadas.push({ url, init, corpo: JSON.parse(init.body) });
        if (falhaRede) throw new Error('rede');
        const r = respostas[Math.min(chamadas.length - 1, respostas.length - 1)];
        return { ok: true, json: async () => r };
      };
    },
  });
  const w = dom.window;
  const doc = w.document;
  return {
    w,
    doc,
    chamadas,
    resultado: () => w.resultadoRetorno,
    titulo: () => doc.getElementById('titulo').textContent,
    texto: () => doc.getElementById('texto').textContent,
    visivel: (id) => !doc.getElementById(id).hidden,
  };
}

test('pagamento confirmado: mostra a confirmação, o botão para entrar e o comprovante; o servidor recebe SÓ os dados da transação', async () => {
  const p = abrir();
  assert.equal(await p.resultado(), 'confirmado');
  assert.equal(p.titulo(), 'Pagamento confirmado!');
  assert.ok(p.texto().includes('o seu acesso está liberado'));
  assert.deepEqual([p.visivel('acoes'), p.visivel('comprovante'), p.visivel('whatsapp')], [true, true, false]);
  assert.equal(p.doc.getElementById('comprovante').getAttribute('href'), 'https://comprovante.infinitepay.io/123');
  assert.equal(p.doc.getElementById('entrar').getAttribute('href'), 'app.html');
  assert.equal(p.doc.getElementById('selo').textContent, '✓');
  assert.equal(p.chamadas.length, 1);
  const [c] = p.chamadas;
  assert.equal(c.url, 'https://x.supabase.co/functions/v1/cobranca');
  assert.deepEqual(
    [c.init.method, c.init.headers.Authorization, c.init.headers.apikey, c.init.headers['Content-Type']],
    ['POST', 'Bearer anon-key', 'anon-key', 'application/json']
  );
  assert.deepEqual(c.corpo, {
    action: 'retorno',
    order_nsu: ORDER,
    transaction_nsu: '550e8400-e29b-41d4-a716-446655440000',
    slug: 'INV123XYZ',
    receipt_url: 'https://comprovante.infinitepay.io/123',
  });
});

test('o InfinitePay às vezes demora: enquanto está pendente a página tenta de novo e, quando confirma, mostra a confirmação', async () => {
  const p = abrir({ respostas: [{ estado: 'pendente' }, { estado: 'pendente' }, { estado: 'confirmado' }] });
  assert.equal(await p.resultado(), 'confirmado');
  assert.equal(p.chamadas.length, 3);
  assert.equal(p.titulo(), 'Pagamento confirmado!');
});

test('sempre pendente (ou a rede falhando): depois de 6 tentativas diz que está em análise, que o sistema confirma sozinho e avisa por e-mail', async () => {
  for (const opcoes of [{ respostas: [{ estado: 'pendente' }] }, { falhaRede: true }]) {
    const p = abrir(opcoes);
    assert.equal(await p.resultado(), 'pendente');
    assert.equal(p.chamadas.length, 6);
    assert.equal(p.titulo(), 'Pagamento em análise');
    assert.ok(p.texto().includes('o sistema confirma sozinho e avisamos por e-mail'));
    assert.deepEqual([p.visivel('acoes'), p.visivel('whatsapp')], [true, true]);
  }
});

test('divergente: não promete nada, diz que a equipe foi avisada e oferece o WhatsApp', async () => {
  const p = abrir({ respostas: [{ estado: 'divergente' }] });
  assert.equal(await p.resultado(), 'divergente');
  assert.equal(p.titulo(), 'Precisamos conferir o seu pagamento');
  assert.ok(p.texto().includes('Nossa equipe já foi avisada'));
  assert.equal(p.doc.getElementById('selo').textContent, '!');
  assert.ok(
    p.visivel('whatsapp') &&
      p.doc.getElementById('whatsapp').getAttribute('href').startsWith('https://wa.me/558999857062')
  );
  assert.equal(p.chamadas.length, 1, 'divergente não insiste');
});

test('endereço incompleto (sem pedido, transação ou fatura) ou pedido desconhecido: mensagem tranquila, e NENHUMA chamada ao servidor quando faltam dados', async () => {
  for (const consulta of [
    '',
    `?order_nsu=${ORDER}`,
    `?order_nsu=${ORDER}&transaction_nsu=x`,
    `?transaction_nsu=abc&slug=INV`,
  ]) {
    const p = abrir({ consulta });
    assert.equal(await p.resultado(), 'desconhecido', consulta);
    assert.equal(p.chamadas.length, 0, consulta);
    assert.equal(p.titulo(), 'Não encontramos este pagamento');
    assert.ok(p.texto().includes('confirmado sozinho em alguns minutos'));
  }
  const p = abrir({ respostas: [{ estado: 'desconhecido' }] });
  assert.equal(await p.resultado(), 'desconhecido');
  assert.equal(p.chamadas.length, 1);
});

test('texto malicioso no endereço nunca vira HTML nem link: comprovante só se for https, e nada do endereço é escrito na página', async () => {
  const ruim = encodeURIComponent('<img src=x onerror=alert(1)>');
  for (const recibo of [
    'javascript:alert(1)',
    'http://inseguro.com/a',
    'https://x.com/"><script>1</script>',
    'data:text/html,<script>1</script>',
  ]) {
    const p = abrir({
      consulta: `?order_nsu=${ORDER}&transaction_nsu=${ruim}&slug=${ruim}&receipt_url=${encodeURIComponent(recibo)}`,
    });
    await p.resultado();
    assert.equal(p.doc.querySelector('img'), null, recibo);
    assert.equal(p.doc.querySelector('script[src]'), null);
    assert.equal(p.doc.getElementById('comprovante').hidden, true, `${recibo}: sem link do comprovante`);
    assert.ok(!p.doc.body.innerHTML.includes('onerror'), recibo);
    assert.equal(p.chamadas[0].corpo.receipt_url, '', `${recibo}: o recibo estranho nem vai ao servidor`);
  }
});

test('leitura da página: fora dos buscadores, sem innerHTML, sem armazenamento no navegador e sem dado pessoal', () => {
  assert.ok(html.includes('<meta name="robots" content="noindex, nofollow" />'));
  const script = html.slice(html.indexOf('<script>', html.indexOf('</main>')));
  assert.ok(
    !/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/.test(script),
    'a página não escreve HTML a partir do endereço'
  );
  assert.ok(!/localStorage|sessionStorage|cookie/.test(script));
  assert.ok(html.includes('noopener noreferrer'));
});
