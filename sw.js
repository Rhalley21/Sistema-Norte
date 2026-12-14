// =========================================================================
// NORTE — Service Worker (v2: tablet de ponto sem internet)
// =========================================================================
// Estratégia: "rede primeiro, cache só como reserva" (network-first). Com internet o app SEMPRE busca a versão mais
// nova (o "?v=" nas URLs continua valendo); sem internet usa a última cópia guardada. Isso evita o problema antigo de
// gente presa numa versão velha.
//
// v2 (v0.143.0):
// - Só guarda arquivos do próprio site e das bibliotecas (jsdelivr, fontes). NUNCA guarda respostas do Supabase
//   (dados das pessoas) nem de outros sites: esses pedidos nem passam por aqui.
// - Internet lenta: se a rede não responder em 8 segundos e houver cópia guardada, usa a cópia.
// - O tablet de ponto pede (mensagem "guardar") para guardar de uma vez as telas e a biblioteca do rosto, para abrir e
//   ler rostos sem internet mesmo na primeira queda.
// O nome do cache muda a cada versão deste arquivo: caches antigos são apagados sozinhos.
// =========================================================================
const CACHE_NOME = 'norte-shell-v2';
const ARQUIVOS_ESSENCIAIS = ['./', './index.html', './app.html', './manifest.json', './ambiente.js'];
const HOSTS_GUARDAVEIS = ['cdn.jsdelivr.net', 'fonts.googleapis.com', 'fonts.gstatic.com', 'browser.sentry-cdn.com'];
const ESPERA_REDE_MS = 8000;

function podeGuardar(url) {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
  if (url.origin === self.location.origin) return true;
  return HOSTS_GUARDAVEIS.includes(url.hostname);
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NOME).then((cache) => Promise.all(ARQUIVOS_ESSENCIAIS.map((u) => cache.add(u).catch(() => null))))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((nomes) => Promise.all(nomes.filter((n) => n !== CACHE_NOME).map((n) => caches.delete(n))))
  );
  self.clients.claim();
});

async function daCopia(request) {
  const cache = await caches.open(CACHE_NOME);
  const exata = await cache.match(request);
  if (exata) return exata;
  if (request.mode === 'navigate') {
    // abriu o app por um endereço com parâmetros (ex.: ícone instalado): usa a tela guardada
    const semParametros = await cache.match(request, { ignoreSearch: true });
    if (semParametros) return semParametros;
    return (await cache.match('./app.html')) || undefined;
  }
  return undefined;
}

async function redePrimeiro(request) {
  const cache = await caches.open(CACHE_NOME);
  const pedidoRede = fetch(request).then((resposta) => {
    if (resposta && (resposta.ok || resposta.type === 'opaque')) cache.put(request, resposta.clone()).catch(() => null);
    return resposta;
  });
  pedidoRede.catch(() => null); // se a cópia já foi usada, a falha da rede não precisa aparecer como erro
  // internet lenta: depois de 8s, se tiver cópia, usa a cópia (a rede continua e atualiza a cópia para a próxima)
  const lenta = new Promise((ok) => setTimeout(ok, ESPERA_REDE_MS)).then(() => daCopia(request));
  try {
    const primeira = await Promise.race([pedidoRede, lenta]);
    if (primeira) return primeira;
    return await pedidoRede;
  } catch (e) {
    const copia = await daCopia(request);
    if (copia) return copia;
    throw e;
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  let url;
  try {
    url = new URL(request.url);
  } catch (e) {
    return;
  }
  if (!podeGuardar(url)) return; // Supabase e outros: direto para a rede, sem guardar nada
  event.respondWith(redePrimeiro(request));
});

// O tablet de ponto manda a lista do que precisa para funcionar sem internet.
self.addEventListener('message', (event) => {
  const msg = event.data || {};
  if (msg.tipo !== 'guardar' || !Array.isArray(msg.urls)) return;
  event.waitUntil(
    caches.open(CACHE_NOME).then((cache) =>
      Promise.all(
        msg.urls.slice(0, 300).map((u) => {
          let url;
          try {
            url = new URL(u, self.location.href);
          } catch (e) {
            return null;
          }
          if (!podeGuardar(url)) return null;
          return cache.match(url.href).then((ja) => (ja ? null : cache.add(url.href).catch(() => null)));
        })
      )
    )
  );
});
