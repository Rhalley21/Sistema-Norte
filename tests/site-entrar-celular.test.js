// O botão "Entrar" da página inicial tem de aparecer também no celular (antes duas regras de tela pequena o escondiam).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

test('o link Entrar existe no topo e leva ao sistema', () => {
  assert.match(html, /<a class="ghost entrar" href="app\.html">[\s\S]*?Entrar\s*<\/a>/);
});

test('nenhuma regra de tela pequena esconde o Entrar', () => {
  const regras = html.match(/@media \(max-width: \d+px\) \{[\s\S]*?\n {6}\}/g) || [];
  for (const r of regras) {
    assert.ok(!/\.links a\.ghost \{\s*display: none;/.test(r), 'a.ghost escondido no celular');
    assert.ok(!/\.links a:not\(\.btn\) \{\s*display: none;/.test(r), 'regra que esconde todos os links menos o botão');
    assert.ok(!/\.entrar \{\s*display: none;/.test(r));
  }
});
