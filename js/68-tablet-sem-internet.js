// =========================================================================
// Tablet de ponto sem internet e como aplicativo (v0.143.0)
// =========================================================================
// 1) Fila de batidas: sem internet, o tablet lê o rosto normalmente (a biblioteca roda no próprio aparelho), guarda a
//    batida (pessoa, marcação, código do rosto, foto e hora do aparelho) e envia sozinho quando a internet volta. O
//    servidor confere o rosto, corrige a hora pelo relógio dele e não duplica (cada batida tem um código: idLocal).
//    O que não conferir vai para a Conferência de ponto do RH; nada se perde.
// 2) Abrir sem internet: o tablet guarda a lista de nomes (só nome e código, sem rosto) e, se abrir sem internet,
//    mostra a lista guardada. Quando a internet volta, recarrega sozinho e envia a fila.
// 3) Aplicativo: o service worker (sw.js) guarda as telas e a biblioteca do rosto no aparelho; o botão "Instalar
//    como aplicativo" aparece onde o navegador permite.
// A confirmação do RH com PIN e o "Mais opções" precisam de internet (o PIN só é conferido no servidor).
// =========================================================================

const TABLET_CACHE_CHAVE = 'norteTabletCache'; // lista de nomes para abrir sem internet
const FILA_TABLET_BANCO = 'norte-tablet';
const FILA_TABLET_LOJA = 'batidas';
const FILA_TABLET_LS = 'norteTabletFila'; // reserva, quando o navegador não tem IndexedDB
const FILA_ENVIO_INTERVALO_MS = 60000;

let _tabletSemInternet = false; // abriu sem internet (com a lista guardada)
let _filaTabletQtd = 0; // batidas esperando envio (para o aviso no topo)
let _filaTabletNaoEnviadas = []; // recusadas pelo servidor (mês fechado, muito antiga...): o RH vê em Mais opções
let _filaEnviando = false;
let _filaMotivoEspera = ''; // v0.144.2: por que a fila ainda não foi (falta SQL, login...), mostrado no aviso do topo

// ---------- guardar no aparelho (IndexedDB; reserva: localStorage) ----------
let _filaDbP = null;
function filaDb() {
  if (typeof indexedDB === 'undefined' || !indexedDB) return Promise.resolve(null);
  if (!_filaDbP) {
    _filaDbP = new Promise((ok) => {
      try {
        const req = indexedDB.open(FILA_TABLET_BANCO, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(FILA_TABLET_LOJA, { keyPath: 'idLocal' });
        req.onsuccess = () => ok(req.result);
        req.onerror = () => ok(null);
      } catch (e) {
        ok(null);
      }
    });
  }
  return _filaDbP;
}
function filaLsLer() {
  try {
    return JSON.parse(localStorage.getItem(FILA_TABLET_LS) || '[]') || [];
  } catch (e) {
    return [];
  }
}
function filaLsGravar(lista) {
  localStorage.setItem(FILA_TABLET_LS, JSON.stringify(lista));
}
async function filaTabletListar() {
  const db = await filaDb();
  if (!db) return filaLsLer();
  return new Promise((ok) => {
    try {
      const r = db.transaction(FILA_TABLET_LOJA, 'readonly').objectStore(FILA_TABLET_LOJA).getAll();
      r.onsuccess = () => ok(r.result || []);
      r.onerror = () => ok([]);
    } catch (e) {
      ok([]);
    }
  });
}
async function filaTabletGravar(item) {
  const db = await filaDb();
  if (!db) {
    const lista = filaLsLer().filter((x) => x.idLocal !== item.idLocal);
    lista.push(item);
    filaLsGravar(lista); // se não couber, o erro sobe e a tela avisa
    return;
  }
  await new Promise((ok, falha) => {
    const tx = db.transaction(FILA_TABLET_LOJA, 'readwrite');
    tx.objectStore(FILA_TABLET_LOJA).put(item);
    tx.oncomplete = () => ok();
    tx.onerror = () => falha(tx.error);
    tx.onabort = () => falha(tx.error);
  });
}
async function filaTabletApagar(idLocal) {
  const db = await filaDb();
  if (!db) return filaLsGravar(filaLsLer().filter((x) => x.idLocal !== idLocal));
  await new Promise((ok) => {
    const tx = db.transaction(FILA_TABLET_LOJA, 'readwrite');
    tx.objectStore(FILA_TABLET_LOJA).delete(idLocal);
    tx.oncomplete = () => ok();
    tx.onerror = () => ok();
  });
}
async function atualizarContagemFilaTablet() {
  const lista = await filaTabletListar();
  _filaTabletNaoEnviadas = lista.filter((x) => x.recusada);
  const antes = _filaTabletQtd;
  _filaTabletQtd = lista.filter((x) => !x.recusada).length;
  return antes !== _filaTabletQtd;
}

function novoIdLocal() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `t${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

// ---------- está sem internet? ----------
function semInternetAgora() {
  return _tabletSemInternet || (typeof navigator !== 'undefined' && navigator.onLine === false);
}
// O supabase-js devolve FunctionsFetchError quando o pedido nem chegou ao servidor (sem rede).
function erroDeRede(error) {
  if (!error) return false;
  const nome = String(error.name || '');
  const msg = String(error.message || '');
  return nome === 'FunctionsFetchError' || /Failed to send|Failed to fetch|NetworkError|Load failed/i.test(msg);
}

// ---------- guardar a batida ----------
async function guardarBatidaSemInternet({ descritor, foto }) {
  const item = {
    idLocal: novoIdLocal(),
    horario: new Date().toISOString(), // hora do aparelho; o servidor corrige pelo relógio dele no envio
    perfilId: _tab.pessoa.perfilId,
    nome: _tab.pessoa.nome,
    filialId: filialDoTabletAtual(),
    marcacao: _tab.marcacao,
    descritor,
    fotoBase64: foto,
  };
  try {
    await filaTabletGravar(item);
  } catch (e) {
    console.error('Tablet: não coube a batida no aparelho', e);
    pararCameraTablet();
    _tab.tela = 'lista';
    _tab.msg = 'Sem internet e sem espaço no tablet para guardar a batida. Avise o RH.';
    return render();
  }
  await atualizarContagemFilaTablet();
  pararCameraTablet();
  _tab.tela = 'resultado';
  _tab.resultado = {
    tipo: (marcacaoTablet(_tab.marcacao) || {}).tipo || 'entrada',
    hora: item.horario,
    nome: _tab.pessoa.nome,
    guardada: true,
    rotulo: (marcacaoTablet(_tab.marcacao) || {}).rotulo || 'Batida',
  };
  render();
  setTimeout(() => {
    if (_tab.tela === 'resultado') voltarListaTablet();
  }, 4500);
}

// ---------- enviar a fila ----------
// Uma de cada vez, na ordem em que foram feitas. Sem rede ou erro do servidor: para e tenta depois.
// Recusada por regra (mês fechado, muito antiga...): fica marcada como "não enviada" para o RH ver.
async function enviarFilaTablet() {
  if (_filaEnviando || _tabletSemInternet || !modoTabletAtivo()) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  _filaEnviando = true;
  try {
    const lista = (await filaTabletListar())
      .filter((x) => !x.recusada)
      .sort((a, b) => (a.horario < b.horario ? -1 : 1));
    for (const item of lista) {
      const { data, error } = await sb.functions.invoke('ponto', {
        body: {
          action: 'tablet_bater',
          perfilId: item.perfilId,
          filialId: item.filialId || null,
          marcacao: item.marcacao,
          descritor: item.descritor,
          fotoBase64: item.fotoBase64,
          offline: { idLocal: item.idLocal, horario: item.horario, agoraDispositivo: new Date().toISOString() },
        },
      });
      if (!error && data && data.registrado) {
        await filaTabletApagar(item.idLocal);
        _filaMotivoEspera = '';
        continue;
      }
      if (erroDeRede(error)) {
        _filaMotivoEspera = 'o tablet ainda não alcança o servidor';
        break; // a internet caiu de novo
      }
      const status = error && error.context && error.context.status;
      const motivo = await mensagemDeErroFuncao(error, data, 'O servidor não aceitou a batida.');
      if (status && status >= 400 && status < 500 && status !== 401 && status !== 429) {
        // regra do servidor: não adianta tentar de novo; o RH decide (e pode descartar em Mais opções)
        await filaTabletGravar({ ...item, recusada: true, motivo, descritor: null });
        continue;
      }
      _filaMotivoEspera = status === 401 ? 'o login do tablet venceu: feche e abra o sistema e entre de novo' : motivo;
      break; // 401 (login), 429, 5xx (falta SQL, servidor fora): mantém e tenta depois
    }
  } catch (e) {
    console.error('Tablet: envio da fila', e);
  } finally {
    _filaEnviando = false;
  }
  if (await atualizarContagemFilaTablet()) render();
}
async function enviarFilaTabletAgora() {
  _filaMotivoEspera = '';
  render();
  await enviarFilaTablet();
  render();
}
async function descartarBatidaNaoEnviada(idLocal) {
  if (!confirm('Descartar esta batida? Ela não vai para o ponto. Se for o caso, lance pelo RH como justificativa.'))
    return;
  await filaTabletApagar(idLocal);
  await atualizarContagemFilaTablet();
  render();
}
async function tentarDeNovoNaoEnviada(idLocal) {
  const item = (await filaTabletListar()).find((x) => x.idLocal === idLocal);
  if (!item) return;
  await filaTabletGravar({ ...item, recusada: false, motivo: null });
  await atualizarContagemFilaTablet();
  render();
  enviarFilaTablet();
}

// ---------- aviso no topo do tablet ----------
function renderAvisoFilaTablet() {
  if (semInternetAgora())
    return `<div class="tab-aviso-rede tab-aviso-sem" role="status"><b>Sem internet.</b> O ponto continua funcionando: as batidas ficam guardadas no tablet${_filaTabletQtd ? ` (${_filaTabletQtd === 1 ? '1 guardada' : `${_filaTabletQtd} guardadas`})` : ''} e vão sozinhas quando a internet voltar.</div>`;
  if (_filaTabletQtd)
    return `<div class="tab-aviso-rede${_filaMotivoEspera ? ' tab-aviso-sem' : ''}" role="status">${
      _filaMotivoEspera
        ? `<b>${_filaTabletQtd === 1 ? '1 batida feita sem internet ainda não foi enviada' : `${_filaTabletQtd} batidas feitas sem internet ainda não foram enviadas`}.</b> Motivo: ${escaparHtml(_filaMotivoEspera)}. Ela fica guardada no tablet e o sistema tenta de novo a cada minuto. <button class="btn btn-sm btn-primary" onclick="enviarFilaTabletAgora()">Tentar agora</button>`
        : `Enviando ${_filaTabletQtd === 1 ? '1 batida guardada' : `${_filaTabletQtd} batidas guardadas`} sem internet…`
    }</div>`;
  return '';
}
function renderNaoEnviadasTablet() {
  if (!_filaTabletNaoEnviadas.length) return '';
  return `<div class="card" style="margin-top:16px;">
      <h3>Batidas feitas sem internet que o servidor não aceitou</h3>
      <p class="small-muted">Confira o motivo. Você pode tentar enviar de novo ou descartar e lançar pelo RH como justificativa.</p>
      ${_filaTabletNaoEnviadas
        .map(
          (
            x
          ) => `<div class="tab-pendente"><div><b>${escaparHtml(x.nome || '')}</b> · ${escaparHtml((marcacaoTablet(x.marcacao) || {}).rotulo || '')} · ${escaparHtml(new Date(x.horario).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }))}
            <div class="small-muted">${escaparHtml(x.motivo || '')}</div></div>
            <div style="display:flex;gap:8px;"><button class="btn btn-ghost btn-sm" onclick="tentarDeNovoNaoEnviada('${escaparHtml(x.idLocal)}')">Tentar de novo</button>
            <button class="btn btn-ghost btn-sm" onclick="descartarBatidaNaoEnviada('${escaparHtml(x.idLocal)}')">Descartar</button></div></div>`
        )
        .join('')}
    </div>`;
}

// ---------- lista guardada para abrir sem internet ----------
// Só o necessário para mostrar os nomes e bater o ponto: nome, código e filial. Sem rosto, sem e-mail, sem salário.
function salvarCacheTablet() {
  if (_tabletSemInternet || !modoTabletAtivo()) return;
  const cfg = tabletConfig();
  const cache = {
    versao: 1,
    empresaId: empresaIdAtual,
    empresaNome: state.empresa?.nomeFantasia || state.empresa?.nome || 'Ponto',
    perfilId: meuPerfilId,
    papel: meuPapelReal,
    tablet: cfg,
    filiais: (typeof _filiais !== 'undefined' ? _filiais : []).map((f) => ({
      id: f.id,
      nome: f.nome,
      ativa: f.ativa,
      responsavel_perfil_id: f.responsavel_perfil_id,
    })),
    pessoas: (state.colaboradores || [])
      .filter((c) => !c.inativo && !c.anonimizado && c.perfilId)
      .map((c) => ({ id: c.id, nome: c.nome, perfilId: c.perfilId, filialId: c.filialId || null })),
  };
  const texto = JSON.stringify(cache);
  try {
    if (localStorage.getItem(TABLET_CACHE_CHAVE) !== texto) localStorage.setItem(TABLET_CACHE_CHAVE, texto);
  } catch (e) {
    /* sem espaço: o tablet só não abre sem internet */
  }
}
function lerCacheTablet() {
  try {
    const c = JSON.parse(localStorage.getItem(TABLET_CACHE_CHAVE) || 'null');
    const ativo = JSON.parse(localStorage.getItem(TABLET_CHAVE) || 'null');
    if (!c || c.versao !== 1 || !c.empresaId || !Array.isArray(c.pessoas)) return null;
    if (!ativo || !ativo.ativo || ativo.empresaId !== c.empresaId) return null; // o modo tablet foi desligado
    return c;
  } catch (e) {
    return null;
  }
}
function podeAbrirTabletSemInternet() {
  return !!lerCacheTablet();
}
// Abre o tablet com a lista guardada. Nada é salvo no servidor neste modo (_cargaInicialOk continua falso).
function abrirTabletSemInternet() {
  const c = lerCacheTablet();
  if (!c) return false;
  _tabletSemInternet = true;
  empresaIdAtual = c.empresaId;
  meuPerfilId = c.perfilId;
  meuPapelReal = c.papel;
  pontoHabilitado = true;
  seed();
  state.empresa = { ...(state.empresa || {}), nome: c.empresaNome, nomeFantasia: c.empresaNome };
  state.colaboradores = c.pessoas.map((p) => ({ ...p }));
  if (typeof _filiais !== 'undefined') _filiais = c.filiais || [];
  state.role = 'admin';
  state.route = 'tablet_ponto';
  _tab = novoEstadoTablet();
  atualizarContagemFilaTablet().then(render);
  render();
  return true;
}

// ---------- quando a internet volta ----------
function quandoInternetVoltar() {
  if (_tabletSemInternet) {
    // abriu sem internet: recarrega para entrar normalmente (login, lista nova) e então envia a fila
    setTimeout(() => location.reload(), 1500);
    return;
  }
  enviarFilaTablet();
}
// v0.144.2: o tablet que abriu sem internet (ou num wi-fi sem internet) testa o servidor a cada 30 s. Se o wi-fi já
// estava "ligado", o navegador nunca avisa que a internet voltou, e a fila ficava presa no tablet.
const TESTE_SERVIDOR_MS = 30000;
let _ultimoTesteServidor = 0;
async function testarServidorNoModoSemInternet() {
  if (!_tabletSemInternet || Date.now() - _ultimoTesteServidor < TESTE_SERVIDOR_MS - 1000) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  _ultimoTesteServidor = Date.now();
  try {
    const { data, error } = await sb.functions.invoke('ponto', { body: { action: 'ping' } });
    if (!error && data && data.ok) quandoInternetVoltar();
  } catch (e) {
    /* continua sem internet */
  }
}
function quandoInternetCair() {
  if (modoTabletAtivo()) render();
}
// v0.144.0: mantém a função do ponto "acordada" enquanto o tablet está ligado. Parada por alguns minutos, a primeira
// batida espera 1–2 segundos a função acordar; um "ping" a cada 4 minutos evita isso (não toca no banco).
const PING_TABLET_MS = 4 * 60000;
let _ultimoPingTablet = 0;
function manterFuncaoAcordada() {
  if (_tabletSemInternet || !modoTabletAtivo()) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  if (Date.now() - _ultimoPingTablet < PING_TABLET_MS - 5000) return;
  _ultimoPingTablet = Date.now();
  sb.functions.invoke('ponto', { body: { action: 'ping' } }).catch(() => {});
}
if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('online', quandoInternetVoltar);
  window.addEventListener('offline', quandoInternetCair);
  setInterval(() => {
    if (typeof modoTabletAtivo === 'function' && modoTabletAtivo()) {
      enviarFilaTablet();
      manterFuncaoAcordada();
    }
  }, FILA_ENVIO_INTERVALO_MS);
  setInterval(testarServidorNoModoSemInternet, TESTE_SERVIDOR_MS);
}

// ---------- aplicativo: guardar as telas no aparelho e instalar ----------
// Pede ao service worker para guardar agora tudo o que o tablet precisa para abrir e ler rostos sem internet.
function arquivosDoTabletParaGuardar() {
  const urls = new Set(['app.html', 'manifest.json', 'icons/icon-192.png', 'icons/icon-512.png']);
  document.querySelectorAll('script[src]').forEach((s) => urls.add(s.getAttribute('src')));
  document.querySelectorAll('link[rel="stylesheet"][href]').forEach((l) => urls.add(l.getAttribute('href')));
  const base = typeof FACE_API_BASE !== 'undefined' ? FACE_API_BASE : 'vendor/face-api';
  urls.add(`${base}/face-api.js`);
  for (const m of ['tiny_face_detector_model', 'face_landmark_68_model', 'face_recognition_model']) {
    urls.add(`${base}/model/${m}-weights_manifest.json`);
    urls.add(`${base}/model/${m}.bin`);
  }
  return [...urls].filter(Boolean);
}
let _guardouArquivosTablet = false;
function prepararTabletParaSemInternet() {
  if (_guardouArquivosTablet || _tabletSemInternet) return;
  _guardouArquivosTablet = true;
  try {
    if (navigator.serviceWorker && navigator.serviceWorker.ready)
      navigator.serviceWorker.ready.then((reg) =>
        reg.active?.postMessage({ tipo: 'guardar', urls: arquivosDoTabletParaGuardar() })
      );
  } catch (e) {
    /* sem service worker: só não abre sem internet */
  }
  if (typeof garantirFaceApi === 'function') garantirFaceApi().catch(() => {}); // já deixa o rosto pronto (e aquecido)
  manterFuncaoAcordada();
}
let _pedidoInstalar = null;
let _comoInstalarAberto = false;
// O sistema (menu ou tablet) está na tela? Antes do login, quem desenha é a tela de entrada, e render() não pode rodar.
function sistemaNaTela() {
  if (typeof render !== 'function') return false;
  if (_tabletSemInternet) return true;
  return !!empresaIdAtual && typeof _cargaInicialOk !== 'undefined' && _cargaInicialOk === true;
}
if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    _pedidoInstalar = e;
    // o navegador avisa logo que a página abre: só redesenha se já entrou no sistema (antes disso a tela é o login)
    if (sistemaNaTela()) render();
  });
  window.addEventListener('appinstalled', () => {
    _pedidoInstalar = null;
    _comoInstalarAberto = false;
    showToast('Aplicativo instalado. Daqui em diante, abra pelo ícone INETRIS.');
    if (sistemaNaTela()) render();
  });
}
function appInstalado() {
  try {
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      window.matchMedia('(display-mode: fullscreen)').matches ||
      navigator.standalone === true
    );
  } catch (e) {
    return false;
  }
}
async function instalarAppTablet() {
  if (!_pedidoInstalar) return;
  _pedidoInstalar.prompt();
  try {
    await _pedidoInstalar.userChoice;
  } catch (e) {
    /* nada */
  }
  _pedidoInstalar = null;
  redesenharInstalar(); // na tela de login não pode chamar render() (desenharia o sistema)
}
function renderInstalarAppTablet() {
  if (appInstalado()) return '<p class="small-muted">Aberto como aplicativo.</p>';
  const ios =
    /iPad|iPhone|iPod/.test(navigator.userAgent || '') ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (_pedidoInstalar)
    return `<div class="tab-instalar"><div><b>Instalar como aplicativo</b><div class="small-muted">Abre em tela cheia, sem a barra do navegador, e funciona sem internet.</div></div>
      <button class="btn btn-primary" onclick="instalarAppTablet()">Instalar</button></div>`;
  if (ios)
    return `<div class="tab-instalar"><div><b>Instalar como aplicativo (iPad)</b><div class="small-muted">No Safari, toque em <b>Compartilhar</b> (quadrado com a seta) e depois em <b>Adicionar à Tela de Início</b>.</div></div></div>`;
  return `<div class="tab-instalar"><div><b>Instalar como aplicativo</b><div class="small-muted">No Chrome, abra o menu (⋮) e toque em <b>Instalar app</b> ou <b>Adicionar à tela inicial</b>.</div></div></div>`;
}
// Tela cheia no primeiro toque (no Android esconde também a barra de cima; o iPad não deixa, e tudo bem).
let _pediuTelaCheia = false;
function pedirTelaCheiaTablet() {
  if (_pediuTelaCheia || !modoTabletAtivo()) return;
  _pediuTelaCheia = true;
  try {
    const el = document.documentElement;
    if (!document.fullscreenElement && el.requestFullscreen) el.requestFullscreen().catch(() => {});
  } catch (e) {
    /* sem tela cheia */
  }
}
if (typeof document !== 'undefined' && document.addEventListener)
  document.addEventListener('pointerdown', pedirTelaCheiaTablet, { passive: true });

// ---------- "Instalar o app" para todos (v0.143.1 e v0.143.2) ----------
// Fica no menu (acima de Sair) e na tela de login. Cada aparelho tem um caminho diferente; o botão reconhece onde a
// pessoa está e mostra o caminho certo. Onde dá, um clique abre a janela de instalação do próprio navegador.
// Onde não dá para instalar ali (dentro do WhatsApp/Instagram/Facebook, Firefox no computador, iPhone antigo fora do
// Safari), oferece "Abrir no Chrome"/"Abrir no Safari" e "Copiar o link". Para todos sobra o caminho: o sistema
// sempre funciona pelo navegador, instalado ou não.
function enderecoDoSistema() {
  try {
    return `${location.origin}/app.html`;
  } catch (e) {
    return 'https://sistema.inetris.com.br/app.html';
  }
}
// iOS: versão do sistema pelo "OS 16_4" do navegador (iPad novo se apresenta como Mac: aí é 13 ou mais)
function versaoIos(ua) {
  const m = /OS (\d+)[_.](\d+)/.exec(ua || '');
  return m ? Number(m[1]) + Number(m[2]) / 100 : null;
}
function aparelhoParaInstalar() {
  const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
  const ipadComoMac = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  const ios = /iPad|iPhone|iPod/.test(ua) || ipadComoMac;
  const android = /Android/i.test(ua);
  // navegador "de dentro" de outro app (não instala): WhatsApp, Instagram, Facebook, Messenger, LinkedIn, TikTok,
  // Snapchat, X/Twitter, Line, app do Google no iPhone, e o WebView do Android ("; wv)")
  const dentroDeApp =
    /FBAN|FBAV|FB_IAB|FBIOS|Instagram|WhatsApp|LinkedInApp|musical_ly|TikTok|BytedanceWebview|Snapchat|Twitter|Line\/|GSA\//.test(
      ua
    ) ||
    (android && /; wv\)/.test(ua));
  if (dentroDeApp) return ios ? 'app-ios' : 'app-android';
  if (ios) {
    const outroNavegador = /CriOS|FxiOS|EdgiOS|OPiOS|OPT\//.test(ua);
    if (!outroNavegador) return 'ios';
    const v = versaoIos(ua);
    return v !== null && v < 16.4 ? 'ios-antigo-outro' : 'ios-outro';
  }
  if (android) {
    if (/SamsungBrowser/i.test(ua)) return 'samsung';
    if (/Firefox\//.test(ua)) return 'firefox-android';
    if (/EdgA\//.test(ua)) return 'edge-android';
    if (/OPR\/|Opera/.test(ua)) return 'opera-android';
    return 'android';
  }
  if (/Edg\//.test(ua)) return 'edge';
  if (/Firefox\//.test(ua)) return 'firefox';
  if (/Safari\//.test(ua) && !/Chrome\/|Chromium\//.test(ua)) return 'mac-safari';
  if (/Chrome\//.test(ua)) return 'chrome';
  return 'outro';
}
// Para cada aparelho: o texto do caminho e os botões extras (abrir em outro navegador, copiar o link).
function comoInstalarNoAparelho() {
  const caso = aparelhoParaInstalar();
  const link = enderecoDoSistema();
  const semHttps = link.replace(/^https?:\/\//, '');
  const copiar = { rotulo: 'Copiar o link', acao: 'copiarLinkDoSistema()' };
  const t = {
    'app-android': {
      texto:
        'Você abriu o sistema por dentro de outro aplicativo (WhatsApp, Instagram…), e ele não deixa instalar. Toque em <b>Abrir no Chrome</b>; lá, toque em "Instalar o app" de novo.',
      acoes: [
        {
          rotulo: 'Abrir no Chrome',
          href: `intent://${semHttps}#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(link)};end`,
        },
        copiar,
      ],
      outra:
        'Se não abrir: toque em <b>⋮</b> (no alto) e em <b>Abrir no navegador</b>, ou copie o link e cole no Chrome.',
    },
    'app-ios': {
      texto:
        'Você abriu o sistema por dentro de outro aplicativo (WhatsApp, Instagram…), e ele não deixa instalar. Toque em <b>Abrir no Safari</b>; lá, toque em "Instalar o app" de novo.',
      acoes: [{ rotulo: 'Abrir no Safari', href: `x-safari-${link}` }, copiar],
      outra:
        'Se não abrir: toque em <b>…</b> ou no ícone da bússola e em <b>Abrir no Safari</b>, ou copie o link e cole no Safari. No Safari: Compartilhar → role para baixo → <b>Adicionar à Tela de Início</b>.',
    },
    ios: {
      // v0.143.3: passo a passo completo. No iOS 26 o Compartilhar fica dentro do "…"; a opção fica no fim da lista;
      // e o link aberto pelo WhatsApp/Instagram abre uma janela que parece o Safari, mas não tem a opção.
      texto: `<ol class="instalar-passos">
          <li><b>Esteja no Safari.</b> Se abriu o link pelo WhatsApp, Instagram ou e-mail, toque em <b>Abrir no Safari</b> aqui embaixo (ou no ícone da bússola, no canto da tela).</li>
          <li>Toque em <b>Compartilhar</b> (o quadrado com a seta para cima). Não aparece? Toque nos <b>três pontinhos (…)</b> e depois em <b>Compartilhar</b>.</li>
          <li><b>Role a lista para baixo</b> até <b>Adicionar à Tela de Início</b> e toque.</li>
          <li>Se aparecer <b>Abrir como App Web</b>, deixe ligado. Toque em <b>Adicionar</b>.</li>
        </ol>`,
      acoes: [{ rotulo: 'Abrir no Safari', href: `x-safari-${link}` }, copiar],
      outra:
        'Ainda não aparece no fim da lista? Toque em <b>Editar Ações…</b> (última linha) e ative <b>Adicionar à Tela de Início</b>. No iPad, o Compartilhar fica no alto, ao lado da barra de endereço.',
    },
    'ios-outro': {
      texto: `<ol class="instalar-passos">
          <li>Toque em <b>Compartilhar</b> (o quadrado com a seta; no Chrome fica na barra de endereço, no alto). Não aparece? Toque nos <b>três pontinhos (…)</b> e depois em <b>Compartilhar</b>.</li>
          <li><b>Role a lista para baixo</b> até <b>Adicionar à Tela de Início</b> e toque.</li>
          <li>Toque em <b>Adicionar</b>.</li>
        </ol>`,
      acoes: [{ rotulo: 'Abrir no Safari', href: `x-safari-${link}` }, copiar],
      outra: 'Se a opção não existir neste navegador, toque em <b>Abrir no Safari</b> e siga pelo Safari.',
    },
    'ios-antigo-outro': {
      texto:
        'Nesta versão do iPhone/iPad só o <b>Safari</b> instala. Copie o link, abra o Safari, cole na barra de endereço e toque em "Instalar o app" de novo.',
      acoes: [copiar],
    },
    android: {
      texto: 'No Chrome, toque no menu <b>⋮</b> e depois em <b>Instalar app</b> (ou <b>Adicionar à tela inicial</b>).',
      acoes: [],
      outra: 'Não aparece? Atualize o Chrome pela Play Store e tente de novo.',
    },
    samsung: {
      texto:
        'No navegador Samsung, toque no menu <b>≡</b> e depois em <b>Adicionar página a</b> → <b>Tela de início</b>.',
      acoes: [],
    },
    'firefox-android': {
      texto: 'No Firefox, toque no menu <b>⋮</b> e depois em <b>Instalar</b> (ou <b>Adicionar à tela inicial</b>).',
      acoes: [],
    },
    'edge-android': {
      texto:
        'No Edge, toque no menu <b>…</b> e depois em <b>Adicionar ao telefone</b> (ou <b>Adicionar à tela inicial</b>).',
      acoes: [],
    },
    'opera-android': {
      texto: 'No Opera, toque no menu <b>⋮</b> e depois em <b>Tela inicial</b> (ou <b>Adicionar à tela inicial</b>).',
      acoes: [],
    },
    chrome: {
      texto:
        'No Chrome, clique no ícone de instalar no fim da barra de endereço (um monitor com uma seta) ou no menu <b>⋮</b> → <b>Transmitir, salvar e compartilhar</b> → <b>Instalar página como app</b>.',
      acoes: [],
      outra: 'Não aparece? Atualize o Chrome (menu ⋮ → Ajuda → Sobre o Google Chrome).',
    },
    edge: {
      texto: 'No Edge, abra o menu <b>…</b> → <b>Aplicativos</b> → <b>Instalar este site como aplicativo</b>.',
      acoes: [],
    },
    'mac-safari': {
      texto:
        'No Safari, abra o menu <b>Arquivo</b> → <b>Adicionar ao Dock</b>. Se a opção não existir (Mac antigo), abra o sistema no Chrome ou no Edge.',
      acoes: [copiar],
    },
    firefox: {
      texto:
        'O Firefox do computador não instala aplicativos. Copie o link e abra no <b>Chrome</b> ou no <b>Edge</b>; lá, clique em "Instalar o app" de novo.',
      acoes: [copiar],
    },
    outro: {
      texto:
        'Procure no menu do navegador a opção <b>Instalar</b> ou <b>Adicionar à tela inicial</b>. Se não houver, abra o sistema no Chrome (Android e computador) ou no Safari (iPhone).',
      acoes: [copiar],
    },
  }[caso];
  return { caso, ...t };
}
// Para quem não tem a opção de instalar (celular da empresa com restrição, navegador antigo...): salvar nos
// Favoritos sempre existe; o sistema abre igual pelo navegador.
function semOpcaoDeInstalar(caso) {
  if (/^ios|^app-ios/.test(caso))
    return 'Salve nos Favoritos: no Safari, <b>Compartilhar</b> → <b>Adicionar aos Favoritos</b>. Depois é só abrir o Safari e tocar em INETRIS.';
  if (/android|samsung|opera/.test(caso))
    return 'Salve nos Favoritos: no menu do navegador, toque na <b>estrela ☆</b>. Depois é só abrir o navegador, ir em Favoritos e tocar em INETRIS.';
  return 'Salve nos Favoritos: aperte <b>Ctrl+D</b> (no Mac, <b>⌘+D</b>) ou clique na <b>estrela ☆</b> da barra de endereço.';
}
function textoComoInstalar() {
  return comoInstalarNoAparelho().texto;
}
async function copiarLinkDoSistema() {
  const link = enderecoDoSistema();
  try {
    await navigator.clipboard.writeText(link);
    showToast('Link copiado. Cole no navegador.');
  } catch (e) {
    // navegador sem permissão para copiar: mostra o link para a pessoa copiar à mão
    if (typeof prompt === 'function') prompt('Copie o link do sistema:', link);
  }
}
function redesenharInstalar() {
  if (sistemaNaTela()) return render();
  if (typeof renderLogin === 'function' && document.getElementById && document.getElementById('form-login'))
    return renderLogin();
}
async function clicarInstalarApp() {
  if (_pedidoInstalar) return instalarAppTablet(); // janela de instalação do próprio navegador
  _comoInstalarAberto = !_comoInstalarAberto;
  redesenharInstalar();
}
function renderDicaInstalar() {
  if (!_comoInstalarAberto) return '';
  const c = comoInstalarNoAparelho();
  const botoes = (c.acoes || [])
    .map((a) =>
      a.href
        ? `<a class="btn btn-sm btn-primary" href="${escaparHtml(a.href)}" rel="noopener">${escaparHtml(a.rotulo)}</a>`
        : `<button class="btn btn-sm btn-ghost" onclick="${a.acao}">${escaparHtml(a.rotulo)}</button>`
    )
    .join('');
  return `<div class="instalar-app-dica" role="note" data-caso="${c.caso}">${c.texto}
      ${botoes ? `<div class="instalar-app-acoes">${botoes}</div>` : ''}
      ${c.outra ? `<div class="instalar-app-mais">${c.outra}</div>` : ''}
      <div class="instalar-app-mais">Fica um ícone INETRIS na tela inicial e o sistema abre direto, sem a barra do navegador.</div>
      <div class="instalar-app-sem-opcao"><b>Seu aparelho não tem essa opção?</b> ${semOpcaoDeInstalar(c.caso)} O sistema funciona igual pelo navegador, e o login fica salvo.</div>
    </div>`;
}
function renderBotaoInstalarMenu() {
  if (appInstalado()) return ''; // já está aberto como aplicativo
  return `<button class="step-btn instalar-app-btn" onclick="clicarInstalarApp()" aria-expanded="${_comoInstalarAberto}">
      <span class="num" aria-hidden="true">↓</span>Instalar o app
    </button>
    ${renderDicaInstalar()}`;
}
// Na tela de login: um link discreto embaixo do botão Entrar.
function renderInstalarNoLogin() {
  if (appInstalado()) return '';
  return `<div class="instalar-app-login"><button type="button" class="link-instalar" onclick="clicarInstalarApp()" aria-expanded="${_comoInstalarAberto}">↓ Instalar o app neste aparelho</button>${renderDicaInstalar()}</div>`;
}
