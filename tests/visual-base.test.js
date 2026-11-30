// =========================================================================
// Base visual "Estrela-guia" (v0.132.0): trava as decisões de desenho que já deram problema ou que são fáceis de desfazer
// sem querer. O azul-norte é a base, o dourado só marca o "próximo passo" e a tela atual, títulos com serifa.
// =========================================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const raiz = path.join(__dirname, '..');
const ler = (f) => fs.readFileSync(path.join(raiz, f), 'utf8');
const css = ler('css/style.css');
// a camada começa depois do comentário de abertura (senão o recorte começaria no meio do comentário)
const camada = css.slice(css.indexOf('*/', css.indexOf('ESTRELA-GUIA')) + 2);
// blocos "seletor { corpo }" (sem os de dentro de @media, que são tratados à parte)
const blocos = (texto) =>
  [...texto.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}@]+)\{([^{}]*)\}/g)].map((m) => ({
    sel: m[1].trim(),
    corpo: m[2],
  }));

test("a marca d'água não fica por cima do conteúdo (desligada na interface)", () => {
  assert.ok(camada, 'a camada Estrela-guia existe no fim do CSS');
  assert.ok(blocos(camada).some((b) => b.sel === 'body::before' && /display:\s*none/.test(b.corpo)));
});

test('o texto branco e o selo do logo valem SÓ dentro do menu lateral (a tela de entrada usa os mesmos nomes sobre fundo branco)', () => {
  const brancos = blocos(camada).filter((b) => /color:\s*(#fff\b|#ffffff|rgba\(255,\s*255,\s*255)/i.test(b.corpo));
  const soltos = brancos
    .flatMap((b) => b.sel.split(',').map((s) => s.trim()))
    .filter((s) => /\.brand|\.role-label|\.step-group|\.footer-note/.test(s) && !s.startsWith('.sidebar'));
  assert.deepEqual(soltos, [], 'regra de texto branco fora do menu: o título da tela de entrada sumiria');
  assert.ok(
    /\.sidebar \.brand \.compass-wrap\s*\{[^}]*background:\s*#fff/.test(camada),
    'o logo azul-norte fica num selo branco no menu azul-norte'
  );
});

test('as cores da marca: azul-norte como principal (o antigo --gold, que tinha virado azul genérico) e o dourado-estrela à parte', () => {
  assert.match(css, /--primaria:\s*#092646/);
  assert.match(css, /--estrela:\s*#cba228/);
  assert.match(css, /--gold:\s*var\(--primaria\)/);
  assert.ok(!/--gold:\s*#2563eb/i.test(css), 'o azul genérico voltou');
  // (o tom #1d4ed8 continua existindo de propósito: é a cor da dimensão O do N·O·R·T·E, não da marca)
  assert.match(
    css,
    /\.btn-primary:hover\s*\{[^}]*background:\s*var\(--primaria-hover\)/,
    'o botão principal sob o mouse usa o azul-norte'
  );
});

test('títulos com serifa (Source Serif 4): a fonte é carregada pela página e usada pela variável dos títulos', () => {
  assert.match(css, /--serif-display:\s*'Source Serif 4'/);
  assert.ok(ler('app.html').includes('family=Source+Serif+4'), 'app.html carrega a Source Serif 4 do Google Fonts');
  assert.ok(!ler('app.html').includes('Space+Grotesk'), 'a Space Grotesk não é mais usada: não precisa ser baixada');
});

test('etiquetas, rótulos do menu e cabeçalhos de tabela sem letra de código e sem caixa-alta forçada', () => {
  const b = blocos(camada);
  const de = (sel) => b.find((x) => x.sel === sel);
  assert.match(de('.pill').corpo, /font-family:\s*var\(--body\)/);
  assert.match(de('.eyebrow').corpo, /text-transform:\s*none/);
  assert.match(de('th').corpo, /text-transform:\s*none/);
  assert.match(de('.step-btn .num').corpo, /display:\s*none/, 'os números internos do menu (09, 11...) não aparecem');
});

test('um sininho só: no computador o do topo da página, no celular o da barra de cima', () => {
  assert.ok(
    ler('js/25-notificacoes.js').includes('<div class="sino-notificacoes"'),
    'o sininho tem nome para o CSS achar'
  );
  assert.ok(blocos(camada).some((x) => x.sel === '.sidebar .sino-notificacoes' && /display:\s*none/.test(x.corpo)));
  const celular = camada.slice(camada.indexOf('@media (max-width: 880px)'));
  assert.match(celular, /\.topo-pagina-acoes \.sino-notificacoes\s*\{\s*display:\s*none/);
  assert.match(celular, /\.sidebar \.sino-notificacoes\s*\{\s*display:\s*block/);
});

test('o botão "Voltar" não aparece na tela inicial (não há para onde voltar)', () => {
  const nav = ler('js/05-navigation.js');
  assert.match(
    nav,
    /const mostrarVoltar = state\.route && state\.route !== 'dashboard_role' && state\.route !== 'dashboard'/
  );
});

test('o dourado marca só o próximo passo; as faixas azuis repetidas nos cartões saíram', () => {
  const pp = ler('js/52-primeiros-passos.js');
  assert.ok(pp.includes('class="passo-proximo"') && pp.includes('pill pill-estrela">próximo passo<'));
  for (const f of fs.readdirSync(path.join(raiz, 'js')).filter((x) => x.endsWith('.js')))
    assert.ok(
      !/border-left:\s*3px solid var\(--gold\)/.test(ler(`js/${f}`)),
      `js/${f} voltou a usar a faixa azul repetida`
    );
});

test('foco visível pelo teclado em botões, links e campos (contorno dourado com contraste)', () => {
  assert.match(camada, /\.btn:focus-visible[\s\S]*?outline:\s*2px solid var\(--estrela-forte\)/);
});
