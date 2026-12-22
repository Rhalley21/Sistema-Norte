// =========================================================================
// TABLET DE PONTO COM CONFERÊNCIA DE ROSTO (v0.138.0)
// -------------------------------------------------------------------------
// A empresa deixa um tablet na entrada, aberto com a conta do Administrador ou do RH, em "modo tablet": o menu some e a
// tela mostra só os nomes. A pessoa toca no próprio nome, olha para a câmera e o rosto é conferido com o rosto
// cadastrado dela. A comparação é feita no SERVIDOR (Edge Function "ponto", ação tablet_bater): o tablet só calcula o
// "código" do rosto de agora (128 números) e manda junto com a foto. O rosto guardado nunca sai do servidor.
//
// - Rosto não bateu: NÃO registra (dá erro). Depois de 3 tentativas, ou se a câmera não ler o rosto de jeito nenhum,
//   aparece "RH confirmar entrada/saída": o RH digita o PIN do tablet e a batida entra, marcada como confirmada pelo RH.
// - Pessoa sem rosto cadastrado: também não registra; só com a confirmação do RH (ou depois de cadastrar o rosto).
// - Cadastro do rosto: só o Administrador ou o RH, no tablet, com a pessoa presente e depois de ela aceitar o termo.
// - Sair do modo tablet e abrir o cadastro de rostos pedem o PIN escolhido na ativação.
// Biblioteca de rosto: vendor/face-api (MIT), carregada só nesta tela.
// =========================================================================

const TABLET_CHAVE = 'norteTabletPonto';
// As 4 opções de batida (no banco: entrada/saida; o servidor confere a ordem das batidas de hoje).
const MARCACOES_TABLET = [
  { id: 'entrada', rotulo: 'Entrada', tipo: 'entrada' },
  { id: 'saida_almoco', rotulo: 'Saída para o almoço', tipo: 'saida' },
  { id: 'volta_almoco', rotulo: 'Volta do almoço', tipo: 'entrada' },
  { id: 'saida', rotulo: 'Saída', tipo: 'saida' },
];
const marcacaoTablet = (id) => MARCACOES_TABLET.find((m) => m.id === id) || null;
const TABLET_TENTATIVAS = 3;
const TABLET_ESPERA_ROSTO_MS = 40000; // v0.144.3: 25 s era pouco para quem está aprendendo a se posicionar
const FACE_API_BASE = 'vendor/face-api';
// ---- Prova de vida (v0.144.0): uma foto (impressa ou na tela de outro celular) não passa ----
// A pessoa olha de frente e depois vira o rosto um pouco para o lado. Num rosto de verdade, o nariz sai do meio dos
// olhos quando a cabeça gira; numa foto, por mais que se gire o papel ou o celular, o nariz continua no meio.
// Medida: onde o nariz está entre os cantos de fora dos olhos (0,5 = de frente).
// v0.144.3: um pouco mais fácil (de frente até 0,09; virou a partir de 0,12). Uma foto treme no máximo ~0,06, então
// continua sem passar.
// v0.144.9: o tablet não pede mais para virar o rosto (o cliente achava que não lia). A foto de uma foto da MESMA pessoa
// passaria; a de outra pessoa continua barrada pela comparação com o cadastro no servidor.
let TABLET_PEDIR_GIRO = false;
const VIVO_FRONTAL = 0.09;
const VIVO_VIROU = 0.12;
// v0.144.4: sem exigência de enquadramento (perto, longe, no meio): basta o tablet achar o rosto. E se a pessoa não
// conseguir, toca em "Tirar foto" (v0.144.5: o botão aparece logo que a câmera abre): a foto é tirada como estiver e a batida entra
// como "a conferir", para o RH olhar a foto. A foto continua obrigatória; ninguém fica sem bater o ponto.
const TABLET_BOTAO_FOTO_MS = 0; // v0.144.5: sem espera
const LUZ_MINIMA = 55; // brilho médio da imagem (0 a 255) abaixo disso: escuro demais
const VIVO_MESMA_PESSOA = 0.6; // o rosto de frente e o virado têm de ser da mesma pessoa (distância até 0,6)
const TERMO_ROSTO = [
  'Autorizo a empresa a usar a imagem do meu rosto para registrar o meu ponto neste tablet.',
  'Fica guardado um código numérico do meu rosto (que não permite montar a foto de volta), uma foto de referência e a foto de cada batida, só para conferir que fui eu quem bateu o ponto.',
  'Esses dados são vistos apenas pelo Administrador e pelo RH da empresa, não são usados para nenhuma outra finalidade e são apagados quando eu sair da empresa ou quando eu pedir.',
  'Se eu não concordar, combino com o RH outra forma de registrar o meu ponto.',
];

let _tab = novoEstadoTablet();
function novoEstadoTablet() {
  return {
    tela: 'lista', // lista | camera | resultado | pin | cadastro_lista | cadastro_termo | cadastro_camera | cadastro_ok
    busca: '',
    pessoa: null, // { perfilId, nome }
    tentativas: 0,
    msg: '',
    resultado: null,
    ocupado: false,
    pinPara: null, // 'sair' | 'cadastro'
    pin: '',
    rostos: null, // Set de perfilId com rosto cadastrado (cadastro)
    amostras: [],
    fotoCadastro: null,
  };
}

// ---------- modo tablet ----------
// O PIN é DA EMPRESA (sql/51): o Administrador cria em Configurações (ou aqui, na primeira ativação) e todos os
// tablets da empresa usam o mesmo. Fica só no servidor (resumo com sal); o tablet guarda apenas que está ativado.
// 5 PINs errados seguidos bloqueiam por 5 minutos.
function tabletConfig() {
  try {
    const c = JSON.parse(localStorage.getItem(TABLET_CHAVE) || 'null');
    return c && c.empresaId && c.empresaId === empresaIdAtual && (c.ativo || c.pinHash) ? c : null;
  } catch (e) {
    return null;
  }
}
function modoTabletAtivo() {
  const podeTablet =
    ['owner', 'rh'].includes(meuPapelReal) || (typeof souResponsavelFilial === 'function' && souResponsavelFilial());
  return !!tabletConfig() && pontoHabilitado && podeTablet;
}
// Filiais (js/67): de qual filial é este tablet. Responsável: sempre a filial dele. Administrador/RH: a escolhida na
// ativação (ou a matriz, null = só quem não é de filial).
let _tabFilialEscolhida = null;
function filialDoTabletAtual() {
  if (typeof souResponsavelFilial === 'function' && souResponsavelFilial()) return minhaFilial().id;
  const cfg = tabletConfig();
  if (cfg) return cfg.filialId || null;
  return _tabFilialEscolhida || null;
}
let _tabPinStatus = null; // { temPin, definidoEm, faltaSql }
async function carregarPinStatusTablet() {
  const { data } = await sb.functions.invoke('ponto', {
    body: { action: 'tablet_pin_status', filialId: filialDoTabletAtual() },
  });
  _tabPinStatus = data && !data.error ? data : { temPin: false, erro: true };
  render();
}
async function pinConfereNoServidor(pin) {
  const resp = await sb.functions.invoke('ponto', {
    body: { action: 'tablet_pin_conferir', pin, filialId: filialDoTabletAtual() },
  });
  const error = resp.error;
  // v0.144.5: PIN errado chega como erro HTTP (data = null): o motivo e o código vêm no corpo do erro
  const data = resp.data || (error ? await corpoDoErroPonto(error) : null);
  if (data && data.ok) return { ok: true };
  // Tablet ativado antes do PIN da empresa (v0.138/0.139): enquanto o Administrador não cria o PIN da empresa (ou o
  // SQL 51 não rodou), vale o PIN antigo guardado neste aparelho, para ninguém ficar preso no modo tablet.
  const cfg = tabletConfig();
  if (data && ['sem_pin', 'falta_sql_51'].includes(data.codigo) && cfg && cfg.pinHash)
    return (await hashPinLegadoTablet(pin)) === cfg.pinHash ? { ok: true } : { erro: 'PIN errado.' };
  return {
    erro: (data && data.error) || 'Não foi possível conferir o PIN. Confira a internet.',
  };
}
async function hashPinLegadoTablet(pin) {
  const dig = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${empresaIdAtual}:${pin}`));
  return Array.from(new Uint8Array(dig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
// Cria (ou troca) o PIN da empresa. Só o Administrador; o servidor confere de novo.
async function definirPinTablet(pin, pin2, filialId = filialDoTabletAtual()) {
  if (!/^\d{4,8}$/.test(pin)) return { erro: 'O PIN precisa ter de 4 a 8 números.' };
  if (pin !== pin2) return { erro: 'Os dois PINs não são iguais.' };
  const { data, error } = await sb.functions.invoke('ponto', { body: { action: 'tablet_pin_definir', pin, filialId } });
  if (!data || !data.ok)
    return { erro: (await mensagemDeErroFuncao(error, data, '')) || 'Não foi possível salvar o PIN.' };
  registrarAuditoria('ponto.tablet_pin_definido', { filialId: filialId || null });
  if ((filialId || null) === filialDoTabletAtual())
    _tabPinStatus = { temPin: true, definidoEm: new Date().toISOString() };
  return { ok: true };
}
async function ativarModoTablet() {
  const pin = document.getElementById('tab_pin')?.value || '';
  if (!_tabPinStatus) return showToast('Aguarde um instante e tente de novo.');
  if (!_tabPinStatus.temPin) {
    if (meuPapelReal !== 'owner')
      return showToast('O Administrador da empresa precisa criar o PIN do tablet primeiro.');
    const r = await definirPinTablet(pin, document.getElementById('tab_pin2')?.value || '');
    if (r.erro) return showToast(r.erro);
  } else {
    const r = await pinConfereNoServidor(pin);
    if (r.erro) return showToast(r.erro);
  }
  try {
    localStorage.setItem(
      TABLET_CHAVE,
      JSON.stringify({ empresaId: empresaIdAtual, ativo: true, filialId: filialDoTabletAtual() })
    );
  } catch (e) {
    return showToast('Este navegador não deixou gravar o modo tablet. Saia da janela anônima e tente de novo.');
  }
  registrarAuditoria('ponto.tablet_ativado', {});
  _tab = novoEstadoTablet();
  state.route = 'tablet_ponto';
  render();
}
function pedirPinTablet(para) {
  if (typeof semInternetAgora === 'function' && semInternetAgora()) {
    // o PIN só é conferido no servidor: sem internet não abre Mais opções nem a confirmação do RH
    pararCameraTablet();
    _tab.tela = 'lista';
    _tab.msg =
      para === 'confirmar'
        ? 'Sem internet: a confirmação do RH volta quando a internet voltar. A pessoa pode tentar o rosto de novo.'
        : 'Sem internet: Mais opções volta quando a internet voltar. Bater o ponto continua funcionando.';
    return render();
  }
  pararCameraTablet();
  _tab.tela = 'pin';
  _tab.pinPara = para;
  _tab.pin = '';
  _tab.msg = '';
  render();
}
function digitarPinTablet(d) {
  if (d === 'apagar') _tab.pin = _tab.pin.slice(0, -1);
  else if (_tab.pin.length < 8) _tab.pin += String(d);
  render();
}
async function confirmarPinTablet() {
  if (_tab.ocupadoPin) return;
  const pin = _tab.pin;
  if (!pin) return;
  _tab.ocupadoPin = true;
  try {
    // RH confirmando uma batida: o próprio registro confere o PIN no servidor.
    if (_tab.pinPara === 'confirmar') return await confirmarBatidaPeloRh(pin);
    const r = await pinConfereNoServidor(pin);
    if (r.erro) {
      _tab.pin = '';
      _tab.msg = r.erro;
      return render();
    }
    if (_tab.pinPara === 'sair') return sairDoModoTablet();
    if (_tab.pinPara === 'gestao') return abrirGestaoTablet();
    abrirCadastroRostos();
  } finally {
    _tab.ocupadoPin = false;
  }
}
function sairDoModoTablet() {
  desligarCameraTablet();
  try {
    localStorage.removeItem(TABLET_CHAVE);
  } catch (e) {
    /* nada a fazer */
  }
  registrarAuditoria('ponto.tablet_desativado', {});
  _tab = novoEstadoTablet();
  _gestaoAte = 0;
  state.route = 'dashboard';
  render();
}

// ---------- "Mais opções" do tablet (depois do PIN) ----------
// Abre, dentro do próprio tablet, as telas de quem cuida do ponto: cadastrar rostos, justificativas, motoristas em
// rota, espelho de ponto e (Administrador/RH) filiais. Fica liberado enquanto alguém mexe; 5 minutos parado e o
// tablet volta sozinho para a lista de nomes (e pede o PIN de novo).
const GESTAO_TABLET_MIN = 5;
let _gestaoAte = 0;
let _gestaoTimer = null;
function gestaoTabletLiberada() {
  return _gestaoAte > Date.now();
}
function opcoesGestaoTablet() {
  const rh = ['owner', 'rh'].includes(meuPapelReal);
  return [
    { id: 'rostos', rotulo: 'Cadastrar rostos', frase: 'Rosto de cada pessoa, com o termo' },
    { id: 'conferencia', rotulo: 'Conferência de ponto', frase: 'Batidas com foto e pendências' },
    { id: 'justificativas', rotulo: 'Justificativas', frase: 'Médico, falta, atraso, esqueceu de bater' },
    { id: 'em_rota', rotulo: 'Motoristas em rota', frase: 'Quem está viajando' },
    { id: 'espelho', rotulo: 'Espelho de ponto', frase: 'Imprimir o mês' },
    ...(rh && typeof pageFiliais === 'function'
      ? [{ id: 'filiais', rotulo: 'Filiais', frase: 'Responsáveis, pessoas e PIN' }]
      : []),
  ];
}
function abrirGestaoTablet() {
  pararCameraTablet();
  _gestaoAte = Date.now() + GESTAO_TABLET_MIN * 60000;
  if (!_gestaoTimer)
    _gestaoTimer = setInterval(() => {
      if (
        _gestaoAte &&
        !gestaoTabletLiberada() &&
        ['gestao', 'gestao_pagina', 'cadastro_lista', 'cadastro_termo', 'cadastro_ok'].includes(_tab.tela)
      ) {
        _gestaoAte = 0;
        voltarListaTablet();
      }
    }, 30000);
  _tab = { ...novoEstadoTablet(), tela: 'gestao' };
  render();
}
function abrirOpcaoGestaoTablet(id) {
  if (!gestaoTabletLiberada()) return pedirPinTablet('gestao');
  _gestaoAte = Date.now() + GESTAO_TABLET_MIN * 60000;
  if (id === 'rostos') return abrirCadastroRostos();
  if (!opcoesGestaoTablet().some((o) => o.id === id)) return;
  _tab = { ...novoEstadoTablet(), tela: 'gestao_pagina', pagina: id };
  render();
}
function paginaGestaoTablet(id) {
  if (id === 'conferencia' && typeof pageConferenciaPonto === 'function') return pageConferenciaPonto();
  if (id === 'justificativas') return pageJustificativasRh();
  if (id === 'em_rota') return pageEmRota();
  if (id === 'espelho') return pageEspelhoPonto();
  if (id === 'filiais' && ['owner', 'rh'].includes(meuPapelReal)) return pageFiliais();
  return '';
}
// qualquer toque nas telas de gestão renova os 5 minutos
function renovarGestaoTablet() {
  if (gestaoTabletLiberada()) _gestaoAte = Date.now() + GESTAO_TABLET_MIN * 60000;
}

function voltarListaTablet() {
  pararCameraTablet();
  const rostos = _tab.rostos;
  _tab = novoEstadoTablet();
  _tab.rostos = rostos;
  render();
}

// ---------- pessoas ----------
// v0.142.4: o tablet da matriz mostra só quem é da matriz (sem filial ativa), como o tablet de cada filial.
function filialDaPessoaNoTablet(c) {
  return typeof filialAtivaDaPessoa === 'function' ? filialAtivaDaPessoa(c) : null;
}
// Para o cadastro de rostos: TODAS as pessoas ativas, mesmo sem acesso ao sistema (o acesso é criado na hora,
// automaticamente, só para o ponto: ver garantirAcessoParaTablet).
function pessoasParaCadastro() {
  return (state.colaboradores || [])
    .filter((c) => !c.inativo && !c.anonimizado)
    .filter((c) => filialDaPessoaNoTablet(c) === filialDoTabletAtual()) // filial: só a filial; matriz: só a matriz
    .map((c) => ({ colabId: c.id, perfilId: c.perfilId || null, nome: c.nome || 'Sem nome' }))
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}
async function garantirAcessoParaTablet(pessoa) {
  const colab = (state.colaboradores || []).find((c) => c.id === pessoa.colabId);
  if (!colab) return { erro: 'Pessoa não encontrada.' };
  return criarAcessoAutomatico(colab); // js/60: login automático, só para o ponto
}

function pessoasDoTablet() {
  return (state.colaboradores || [])
    .filter((c) => !c.inativo && !c.anonimizado && c.perfilId)
    .filter((c) => filialDaPessoaNoTablet(c) === filialDoTabletAtual())
    .map((c) => ({ perfilId: c.perfilId, nome: c.nome || 'Sem nome' }))
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}
const semAcento = (t) => String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
function filtrarPessoasTablet(busca) {
  const b = semAcento(busca || '').trim();
  return pessoasDoTablet().filter((p) => !b || semAcento(p.nome).includes(b));
}
function iniciaisTablet(nome) {
  const partes = String(nome).trim().split(/\s+/);
  return (
    ((partes[0] || '')[0] || '').toUpperCase() +
    ((partes.length > 1 ? partes[partes.length - 1][0] : '') || '').toUpperCase()
  );
}
function buscarNoTablet(valor) {
  _tab.busca = valor;
  const alvo = document.getElementById('tab-nomes');
  if (alvo) alvo.innerHTML = renderNomesTablet(); // só a lista: o campo de busca não perde o foco
}
function renderNomesTablet() {
  const lista = filtrarPessoasTablet(_tab.busca);
  if (!lista.length) {
    if (!pessoasDoTablet().length)
      return '<div class="empty">Ainda não tem ninguém no tablet. O Administrador ou o RH toca em <b>Cadastrar rostos</b> (lá em cima) e cadastra a equipe; depois disso os nomes aparecem aqui.</div>';
    return '<div class="empty">Ninguém com esse nome.</div>';
  }
  return lista
    .map(
      (p) => `<button class="tab-nome" onclick="escolherPessoaTablet('${p.perfilId}')">
        <span class="tab-avatar" aria-hidden="true">${escaparHtml(iniciaisTablet(p.nome))}</span><span>${escaparHtml(p.nome)}</span></button>`
    )
    .join('');
}

// ---------- biblioteca de rosto e câmera ----------
let _faceApiPronta = null;
function garantirFaceApi() {
  if (!_faceApiPronta) {
    _faceApiPronta = (async () => {
      if (!window.faceapi) await carregarScript(`${FACE_API_BASE}/face-api.js`);
      const fa = window.faceapi;
      const modelos = `${FACE_API_BASE}/model`;
      await Promise.all([
        fa.nets.tinyFaceDetector.loadFromUri(modelos),
        fa.nets.faceLandmark68Net.loadFromUri(modelos),
        fa.nets.faceRecognitionNet.loadFromUri(modelos),
      ]);
      await aquecerFaceApi(fa);
      return fa;
    })().catch((e) => {
      _faceApiPronta = null;
      throw e;
    });
  }
  return _faceApiPronta;
}
// v0.144.0: a primeira leitura de rosto num aparelho é lenta (a placa de vídeo prepara os cálculos na primeira vez).
// Faz essa primeira vez com uma imagem em branco assim que a biblioteca carrega, antes de alguém bater o ponto.
async function aquecerFaceApi(fa) {
  try {
    const c = document.createElement('canvas');
    c.width = 160;
    c.height = 160;
    await fa.detectAllFaces(c, new fa.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.5 }));
    await fa.detectFaceLandmarks(c);
    await fa.computeFaceDescriptor(c);
  } catch (e) {
    console.warn('Tablet: aquecimento do reconhecimento', e);
  }
}
let _tabStream = null;
let _tabStreamP = null; // a câmera está ligando (promessa)
let _tabDesligar = null;
let _tabLaco = null;
let _tabLimite = null;
let _tabBotaoFoto = null; // v0.144.4: mostra "Tirar a foto assim" depois de alguns segundos
// v0.144.1: ligar a câmera leva 1–2 segundos em muitos tablets. Agora ela começa a ligar quando a pessoa toca no
// nome (enquanto escolhe a marcação) e fica pronta por 2 minutos depois de cada batida (fila na troca de turno).
// Nada é lido nem guardado nesse tempo: a leitura do rosto só acontece na tela da câmera.
const CAMERA_PRONTA_MS = 2 * 60000;
function cameraTabletViva() {
  return !!_tabStream && _tabStream.getTracks().some((t) => t.readyState === 'live');
}
function prepararCameraTablet() {
  clearTimeout(_tabDesligar);
  _tabDesligar = null;
  if (cameraTabletViva()) return Promise.resolve(_tabStream);
  if (_tabStreamP) return _tabStreamP;
  if (typeof navigator === 'undefined' || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia)
    return Promise.reject(new Error('Este aparelho não tem câmera disponível.'));
  _tabStreamP = navigator.mediaDevices
    .getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false })
    .then((stream) => {
      _tabStream = stream;
      return stream;
    })
    .finally(() => {
      _tabStreamP = null;
    });
  return _tabStreamP;
}
async function ligarCameraTablet() {
  const video = document.getElementById('tab-video');
  if (!video) return null;
  const stream = await prepararCameraTablet();
  if (video.srcObject !== stream) video.srcObject = stream;
  await video.play();
  return video;
}
// Para a leitura; a câmera fica pronta por mais 2 minutos e então desliga sozinha.
function pararCameraTablet() {
  clearInterval(_tabLaco);
  clearTimeout(_tabLimite);
  clearTimeout(_tabBotaoFoto);
  _tabLaco = null;
  _tabLimite = null;
  if (_tabStream || _tabStreamP) {
    clearTimeout(_tabDesligar);
    _tabDesligar = setTimeout(desligarCameraTablet, CAMERA_PRONTA_MS);
  }
}
// Desliga de verdade (luz da câmera apaga): depois dos 2 minutos, ao sair do modo tablet ou se a tela sair da frente.
function desligarCameraTablet() {
  clearInterval(_tabLaco);
  clearTimeout(_tabLimite);
  clearTimeout(_tabDesligar);
  _tabLaco = null;
  _tabLimite = null;
  _tabDesligar = null;
  if (_tabStream) _tabStream.getTracks().forEach((t) => t.stop());
  _tabStream = null;
}
if (typeof document !== 'undefined' && document.addEventListener)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) desligarCameraTablet();
  });
function fotoDoVideo(video) {
  const canvas = document.createElement('canvas');
  const largura = Math.min(640, video.videoWidth || 640);
  canvas.width = largura;
  canvas.height = Math.round(largura * ((video.videoHeight || 480) / (video.videoWidth || 640)));
  canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.8);
}
// Giro do rosto pelos 68 pontos: 30 = ponta do nariz, 36 e 45 = cantos de fora dos olhos. 0,5 = de frente.
function razaoGiroRosto(pontos) {
  const nariz = pontos && pontos[30];
  const a = pontos && pontos[36];
  const b = pontos && pontos[45];
  if (!nariz || !a || !b) return null;
  const largura = b.x - a.x;
  if (!largura) return null;
  return (nariz.x - a.x) / largura;
}
function distanciaRostos(a, b) {
  if (!a || !b || a.length !== b.length) return Infinity;
  let soma = 0;
  for (let i = 0; i < a.length; i++) soma += (a[i] - b[i]) ** 2;
  return Math.sqrt(soma);
}
// Um passo da prova de vida, a cada leitura da câmera. Guarda o rosto de frente (é ele que vai para o servidor, com a
// foto) e espera o rosto virado (ou o contrário). Só manda quando tem os dois e eles são da mesma pessoa.
function passoProvaDeVida(estado, lido) {
  // v0.144.9: sem pedir para virar o rosto. Rosto lido no círculo -> manda; o servidor compara com o cadastro e, se
  // conferir, registra direto. (Para voltar a pedir o giro, TABLET_PEDIR_GIRO = true.)
  if (!TABLET_PEDIR_GIRO) {
    if (!lido || lido.aviso || !lido.descritor)
      return { estado: null, msg: (lido && lido.aviso) || 'Olhe para a câmera.' };
    // leitura fraca (rosto ainda se mexendo, borrado): espera a próxima, para não gastar uma tentativa à toa
    if (typeof lido.nota === 'number' && lido.nota < 0.6)
      return { estado: null, msg: 'Fique parado olhando para a câmera.' };
    return { estado: null, enviar: { descritor: lido.descritor, foto: lido.foto } };
  }
  const e = { frontal: (estado && estado.frontal) || null, virado: (estado && estado.virado) || null };
  if (!lido || lido.aviso) return { estado: e, msg: (lido && lido.aviso) || 'Olhe para a câmera.' };
  if (typeof lido.razao !== 'number') return { estado: e, msg: 'Olhe para a câmera.' };
  const desvio = Math.abs(lido.razao - 0.5);
  // v0.144.3: de frente, guarda a melhor leitura (a mais nítida) enquanto a pessoa ainda não virou o rosto
  if (desvio <= VIVO_FRONTAL && !e.virado && (!e.frontal || (lido.nota || 0) > (e.frontal.nota || 0)))
    e.frontal = { descritor: lido.descritor, foto: lido.foto, nota: lido.nota || 0 };
  else if (desvio <= VIVO_FRONTAL && !e.frontal)
    e.frontal = { descritor: lido.descritor, foto: lido.foto, nota: lido.nota || 0 };
  else if (desvio >= VIVO_VIROU && !e.virado) e.virado = { descritor: lido.descritor };
  if (e.frontal && e.virado) {
    if (distanciaRostos(e.frontal.descritor, e.virado.descritor) > VIVO_MESMA_PESSOA)
      return { estado: { frontal: null, virado: null }, msg: 'Só uma pessoa na frente da câmera. Olhe de frente.' };
    return {
      estado: { frontal: null, virado: null },
      enviar: { descritor: e.frontal.descritor, foto: e.frontal.foto },
    };
  }
  if (!e.frontal) return { estado: e, msg: 'Agora olhe de frente para a câmera.' };
  return { estado: e, msg: 'Agora vire o rosto devagar para o lado.' };
}

// Lê o rosto do vídeo agora. Devolve { descritor, foto } ou { aviso } (nenhum rosto, mais de um, longe demais).
async function lerRostoTablet(video) {
  const fa = await garantirFaceApi();
  const rostos = await fa
    .detectAllFaces(video, new fa.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.4 }))
    .withFaceLandmarks()
    .withFaceDescriptors();
  if (!rostos.length)
    return { aviso: brilhoDoVideo(video) < LUZ_MINIMA ? AVISO_ESCURO : 'Coloque o rosto dentro do círculo.' };
  if (rostos.length > 1) return { aviso: 'Só uma pessoa na frente da câmera, por favor.' };
  const razao = razaoGiroRosto(rostos[0].landmarks && rostos[0].landmarks.positions);
  return {
    descritor: Array.from(rostos[0].descriptor),
    foto: fotoDoVideo(video),
    razao,
    nota: rostos[0].detection.score || 0,
  };
}
const AVISO_ESCURO = 'Está escuro: fique de frente para a luz.';
// Brilho médio da imagem (0 a 255), numa cópia bem pequena: rápido.
let _tabCanvasLuz = null;
function brilhoDoVideo(video) {
  try {
    if (!_tabCanvasLuz) _tabCanvasLuz = document.createElement('canvas');
    _tabCanvasLuz.width = 32;
    _tabCanvasLuz.height = 24;
    const g = _tabCanvasLuz.getContext('2d', { willReadFrequently: true });
    g.drawImage(video, 0, 0, 32, 24);
    const d = g.getImageData(0, 0, 32, 24).data;
    let soma = 0;
    for (let i = 0; i < d.length; i += 4) soma += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    return soma / (d.length / 4);
  } catch (e) {
    return 255; // sem como medir: não acusa escuro
  }
}
function mensagemCameraTablet(msg) {
  _tab.msg = msg;
  if (typeof document === 'undefined') return;
  const alvo = document.getElementById('tab-msg');
  if (alvo) alvo.textContent = msg;
  // v0.144.3: o círculo fica verde quando o rosto está bem posicionado, e os passos marcam o que já foi feito
  const oval = document.getElementById('tab-oval');
  if (oval) oval.className = 'tab-oval ' + classeDoCirculo(msg);
  const v = _tab.vivo || {};
  const p1 = document.getElementById('tab-passo-frente');
  const p2 = document.getElementById('tab-passo-virar');
  if (p1) p1.className = 'tab-passo' + (v.frontal || v.virado ? ' feito' : ' agora');
  if (p2) p2.className = 'tab-passo' + (v.virado ? ' feito' : v.frontal ? ' agora' : '');
  const seta = document.getElementById('tab-seta-virar');
  if (seta) seta.hidden = !(v.frontal && !v.virado);
}
function classeDoCirculo(msg) {
  if (/vire o rosto|Conferindo|olhe de frente/i.test(msg || '')) return 'tab-oval-ok';
  if (/perto|Afaste|meio do círculo|dentro do círculo|escuro|Só uma pessoa/i.test(msg || '')) return 'tab-oval-ajuste';
  return '';
}
function erroCameraTablet(e) {
  const nome = String((e && (e.name || e.message)) || e);
  if (/NotAllowed|Permission/i.test(nome))
    return 'O tablet não deu permissão para a câmera. Libere a câmera para este site.';
  if (/NotFound|Devices/i.test(nome)) return 'Nenhuma câmera encontrada neste aparelho.';
  if (/carregar|load|fetch/i.test(nome))
    return 'Não foi possível carregar o reconhecimento de rosto. Confira a internet e tente de novo.';
  return 'Não foi possível abrir a câmera. Tente de novo.';
}

// ---------- bater o ponto ----------
function escolherPessoaTablet(perfilId) {
  const pessoa = pessoasDoTablet().find((p) => p.perfilId === perfilId);
  if (!pessoa) return;
  _tab.pessoa = pessoa;
  _tab.tela = 'escolher';
  _tab.marcacao = null;
  _tab.msg = '';
  render();
  prepararCameraTablet().catch(() => {}); // já começa a ligar a câmera enquanto a pessoa escolhe a marcação
}
// Depois do nome, a pessoa escolhe: entrada, saída para o almoço, volta do almoço ou saída. Aí abre a câmera.
function escolherMarcacaoTablet(id) {
  if (!marcacaoTablet(id) || !_tab.pessoa) return;
  _tab.marcacao = id;
  _tab.tela = 'camera';
  _tab.tentativas = 0;
  _tab.ultimaFoto = null;
  _tab.vivo = null; // prova de vida: rosto de frente + rosto virado
  _tab.botaoFoto = false;
  _tab.ultimoDescritor = null;
  _tab.msg = 'Preparando a câmera…';
  render();
  setTimeout(iniciarLeituraTablet, 60);
}
async function iniciarLeituraTablet() {
  let video;
  try {
    [, video] = await Promise.all([garantirFaceApi(), ligarCameraTablet()]);
  } catch (e) {
    console.error('Tablet: câmera ou reconhecimento', e);
    pararCameraTablet();
    _tab.tela = 'lista';
    _tab.msg = erroCameraTablet(e);
    return render();
  }
  if (!video) return;
  mensagemCameraTablet('Olhe de frente para a câmera.');
  armarEsperaRostoTablet();
  const lerAgora = async () => {
    if (_tab.ocupado || _tab.enviandoFotoAssim || _tab.tela !== 'camera') return;
    _tab.ocupado = true;
    try {
      const lido = await lerRostoTablet(video);
      if (_tab.enviando || _tab.enviandoFotoAssim || _tab.tela !== 'camera') return; // tocaram em "Tirar foto" durante a leitura
      if (lido && lido.descritor) _tab.ultimoDescritor = lido.descritor; // para "Tirar a foto assim"
      const passo = passoProvaDeVida(_tab.vivo, lido);
      _tab.vivo = passo.estado;
      if (passo.enviar) await enviarBatidaTablet(passo.enviar);
      else mensagemCameraTablet(passo.msg);
    } catch (e) {
      console.error('Tablet: leitura do rosto', e);
    } finally {
      _tab.ocupado = false;
    }
  };
  _tabBotaoFoto = setTimeout(mostrarBotaoFotoAssim, TABLET_BOTAO_FOTO_MS);
  _tabLaco = setInterval(lerAgora, 450);
  lerAgora(); // a primeira leitura já, sem esperar o primeiro intervalo
}
// Tempo máximo na câmera sem conseguir registrar. v0.144.10: volta a contar depois de um "rosto não confere" (antes
// ficava desligado e, se a pessoa saísse da frente, a câmera ficava aberta com o nome dela para sempre).
function armarEsperaRostoTablet() {
  clearTimeout(_tabLimite);
  _tabLimite = setTimeout(() => {
    if (_tab.tela === 'camera' && !_tab.enviando) irParaFalhaTablet('nao_leu');
  }, TABLET_ESPERA_ROSTO_MS);
}
function mostrarBotaoFotoAssim() {
  if (_tab.tela !== 'camera' || typeof document === 'undefined') return;
  _tab.botaoFoto = true;
  const b = document.getElementById('tab-btn-foto');
  if (b) b.hidden = false;
}
// v0.144.4: a pessoa não conseguiu (enquadrar, virar o rosto, ou o rosto não conferiu): tira a foto como estiver e
// registra a batida "a conferir". O RH vê a foto em "Fotos do ponto a conferir" e aprova ou recusa.
async function baterComFotoAssim() {
  if (!_tab.pessoa || _tab.enviandoFotoAssim || _tab.enviando) return;
  _tab.enviandoFotoAssim = true;
  // v0.144.10: a foto e o rosto saem do MESMO instante (antes o rosto podia ser de uma leitura anterior, de outra
  // pessoa que estava na frente, e a batida entrava como "rosto confere" sem o RH ver). Na tela de erro (câmera já
  // desligada) vai só a foto, e o RH confere.
  let foto = _tab.ultimaFoto || null;
  let descritor = null;
  const video = typeof document !== 'undefined' ? document.getElementById('tab-video') : null;
  try {
    if (_tab.tela === 'camera' && video && video.videoWidth) {
      clearInterval(_tabLaco);
      let lido = null;
      try {
        lido = await lerRostoTablet(video);
      } catch (e) {
        lido = null;
      }
      if (lido && lido.descritor && lido.foto) {
        foto = lido.foto;
        descritor = lido.descritor;
      } else foto = fotoDoVideo(video);
    }
  } catch (e) {
    /* fica com a última foto */
  }
  if (!foto) {
    _tab.enviandoFotoAssim = false;
    if (_tab.tela === 'camera') return mensagemCameraTablet('Espere a câmera abrir e toque de novo em Tirar foto.');
    _tab.tela = 'lista';
    _tab.msg = 'A câmera não mandou a foto. Tente de novo.';
    return render();
  }
  clearInterval(_tabLaco);
  clearTimeout(_tabLimite);
  clearTimeout(_tabBotaoFoto);
  try {
    await enviarBatidaTablet({ descritor, foto, assim: true });
  } finally {
    _tab.enviandoFotoAssim = false;
  }
}
// v0.144.5: o corpo da resposta de erro da função ponto ({ error, codigo }), venha em data ou no erro HTTP.
async function corpoDoErroPonto(error) {
  try {
    if (error && error.context && typeof error.context.json === 'function') {
      const corpo = await error.context.json();
      if (corpo && typeof corpo === 'object') return corpo;
    }
  } catch (e) {
    /* sem corpo legível */
  }
  return {};
}
// v0.144.7: uma batida por vez. Sem isso, tocar em "Tirar foto" enquanto a leitura automática do rosto terminava
// mandava duas batidas (a segunda voltava "fora de ordem" e trocava a tela de "registrada" pela de erro).
async function enviarBatidaTablet(dados) {
  if (_tab.enviando) return;
  _tab.enviando = true;
  clearTimeout(_tabLimite); // já está enviando: o tempo de espera do rosto não vale mais
  try {
    return await enviarBatidaTabletAgora(dados);
  } finally {
    _tab.enviando = false;
    if (_tab.tela === 'camera' && !_tab.enviandoFotoAssim) armarEsperaRostoTablet(); // continua lendo: volta a contar
  }
}
async function enviarBatidaTabletAgora({ descritor, foto, assim = false }) {
  _tab.ultimaFoto = foto;
  // v0.143.0: sem internet, o rosto já foi lido aqui no tablet; a batida fica guardada e vai quando a internet voltar
  if (typeof semInternetAgora === 'function' && semInternetAgora())
    return guardarBatidaSemInternet({ descritor, foto });
  mensagemCameraTablet('Conferindo…');
  const { data, error } = await sb.functions.invoke('ponto', {
    body: {
      action: 'tablet_bater',
      perfilId: _tab.pessoa.perfilId,
      filialId: filialDoTabletAtual(), // o servidor confere se a pessoa é deste tablet (matriz ou filial)
      marcacao: _tab.marcacao,
      descritor,
      fotoBase64: foto,
      ...(assim ? { fotoAssim: true } : {}),
    },
  });
  if (error && typeof erroDeRede === 'function' && erroDeRede(error))
    return guardarBatidaSemInternet({ descritor, foto });
  if (error || data?.error) {
    // v0.144.5: com erro HTTP (400, 403…) o supabase devolve data = null e o motivo vem no corpo do erro. Antes o
    // tablet mostrava "Confira a internet" para qualquer recusa do servidor.
    const corpo = data && data.error ? data : await corpoDoErroPonto(error);
    if (corpo.codigo === 'sem_rosto' && !assim) return mensagemCameraTablet('Olhe para a câmera.');
    pararCameraTablet();
    _tab.tela = 'lista';
    _tab.msg = corpo.error || 'Não foi possível registrar. Confira a internet e tente de novo.';
    return render();
  }
  if (!data.registrado) {
    if (data.motivo === 'sem_cadastro') return irParaFalhaTablet('sem_cadastro');
    if (data.motivo === 'fora_de_ordem') {
      _tab.esperado = data.esperado;
      _tab.ultimaHoje = data.ultima || null;
      return irParaFalhaTablet('fora_de_ordem');
    }
    _tab.tentativas++;
    if (_tab.tentativas >= TABLET_TENTATIVAS) return irParaFalhaTablet('rosto_diferente');
    mensagemCameraTablet(`O rosto não confere. Tente de novo (${_tab.tentativas + 1} de ${TABLET_TENTATIVAS}).`);
    await new Promise((r) => setTimeout(r, 1200));
    return;
  }
  mostrarResultadoTablet(data);
}
function mostrarResultadoTablet(data) {
  pararCameraTablet();
  _tab.tela = 'resultado';
  _tab.resultado = {
    tipo: data.registro.tipo,
    hora: data.registro.registrado_em,
    nome: data.nome || _tab.pessoa.nome,
    confirmadoRh: !!data.confirmadoRh,
    rotulo: (marcacaoTablet(_tab.marcacao) || {}).rotulo || (data.registro.tipo === 'entrada' ? 'Entrada' : 'Saída'),
    aConferir: !!data.pendente,
  };
  registrarAuditoria(data.confirmadoRh ? 'ponto.tablet_batida_confirmada_rh' : 'ponto.tablet_batida', {
    perfilId: _tab.pessoa.perfilId,
    tipo: data.registro.tipo,
    rosto: data.rostoStatus,
  });
  render();
  setTimeout(() => {
    if (_tab.tela === 'resultado') voltarListaTablet();
  }, 4500);
  if (typeof enviarFilaTablet === 'function' && _filaTabletQtd) enviarFilaTablet(); // a internet está boa: manda o que estava guardado
}
// Não deu para registrar pelo rosto: guarda uma foto do momento (se a câmera estiver aberta), desliga a câmera e mostra
// o erro com a opção de o RH confirmar.
function irParaFalhaTablet(motivo) {
  const video = document.getElementById('tab-video');
  try {
    if (video && video.videoWidth && !_tab.ultimaFoto) _tab.ultimaFoto = fotoDoVideo(video);
  } catch (e) {
    /* sem foto */
  }
  pararCameraTablet();
  _tab.tela = 'falhou';
  _tab.falha = motivo;
  render();
}
function tentarDeNovoTablet() {
  if (_tab.pessoa && _tab.marcacao) escolherMarcacaoTablet(_tab.marcacao);
}
function escolherDeNovoTablet() {
  if (_tab.pessoa) escolherPessoaTablet(_tab.pessoa.perfilId);
}
// O RH, presente, confirma a batida (já digitou o PIN do tablet). A batida entra sem a conferência do rosto, marcada
// como confirmada pelo RH, com a foto do momento quando houver.
async function confirmarBatidaPeloRh(pin) {
  _tab.msg = 'Registrando…';
  render();
  const { data, error } = await sb.functions.invoke('ponto', {
    body: {
      action: 'tablet_bater',
      perfilId: _tab.pessoa.perfilId,
      confirmadoRh: true,
      pin,
      filialId: filialDoTabletAtual(),
      marcacao: _tab.marcacao,
      fotoBase64: _tab.ultimaFoto || null,
    },
  });
  const corpoErro = error ? await corpoDoErroPonto(error) : data || {};
  if (/^pin_/.test(corpoErro.codigo || '')) {
    _tab.pin = ''; // PIN errado ou bloqueado: continua na tela do PIN
    _tab.msg = corpoErro.error;
    return render();
  }
  if (error || data?.error || !data?.registrado) {
    _tab.tela = 'lista';
    _tab.msg = corpoErro.error || 'Não foi possível registrar. Confira a internet e tente de novo.';
    return render();
  }
  mostrarResultadoTablet(data);
}

// ---------- cadastro de rostos ----------
async function abrirCadastroRostos() {
  _tab = { ...novoEstadoTablet(), tela: 'cadastro_lista' };
  render();
  const { data } = await sb.functions.invoke('ponto', { body: { action: 'rosto_lista' } });
  _tab.rostos = new Set(((data && data.rostos) || []).map((r) => r.perfilId));
  if (data && data.faltaSql)
    _tab.msg = 'O banco de ponto ainda não tem a tabela de rostos: rode o 07-rosto-tablet.sql do banco de ponto.';
  if (_tab.tela === 'cadastro_lista') render();
}
function iniciarCadastroRosto(colabId) {
  const pessoa = pessoasParaCadastro().find((p) => p.colabId === colabId);
  if (!pessoa) return;
  _tab.pessoa = pessoa;
  _tab.tela = 'cadastro_termo';
  _tab.msg = '';
  render();
}
function recusarTermoRosto() {
  registrarAuditoria('ponto.rosto_termo_recusado', { perfilId: _tab.pessoa?.perfilId });
  _tab.tela = 'cadastro_lista';
  _tab.msg = `${_tab.pessoa?.nome || 'A pessoa'} não concordou. Combine outra forma de registro do ponto com ela.`;
  render();
}
const PASSOS_CADASTRO = [
  'Olhe de frente para a câmera.',
  'Vire o rosto um pouco para a esquerda.',
  'Agora um pouco para a direita.',
];
async function aceitarTermoRosto() {
  // Quem nunca teve acesso ao sistema ganha um agora, automático, só para o ponto.
  if (!_tab.pessoa.perfilId) {
    _tab.msg = 'Preparando…';
    render();
    const r = await garantirAcessoParaTablet(_tab.pessoa);
    if (r.erro) {
      _tab.tela = 'cadastro_lista';
      _tab.msg = r.erro;
      return render();
    }
    _tab.pessoa.perfilId = r.perfilId;
  }
  _tab.tela = 'cadastro_camera';
  _tab.amostras = [];
  _tab.fotoCadastro = null;
  _tab.msg = 'Preparando a câmera…';
  render();
  setTimeout(iniciarCapturaCadastro, 60);
}
async function iniciarCapturaCadastro() {
  let video;
  try {
    [, video] = await Promise.all([garantirFaceApi(), ligarCameraTablet()]);
  } catch (e) {
    pararCameraTablet();
    _tab.tela = 'cadastro_lista';
    _tab.msg = erroCameraTablet(e);
    return render();
  }
  if (!video) return;
  mensagemCameraTablet(PASSOS_CADASTRO[0]);
  let esperaAte = Date.now() + 1200;
  _tabLaco = setInterval(async () => {
    if (_tab.ocupado || _tab.tela !== 'cadastro_camera' || Date.now() < esperaAte) return;
    _tab.ocupado = true;
    try {
      const lido = await lerRostoTablet(video);
      if (lido.aviso) return mensagemCameraTablet(lido.aviso);
      _tab.amostras.push(lido.descritor);
      if (!_tab.fotoCadastro) _tab.fotoCadastro = lido.foto; // a de frente fica como referência
      const feitas = _tab.amostras.length;
      const barra = document.getElementById('tab-passos');
      if (barra) barra.textContent = `${feitas} de ${PASSOS_CADASTRO.length}`;
      if (feitas >= PASSOS_CADASTRO.length) {
        pararCameraTablet();
        await enviarCadastroRosto();
      } else {
        mensagemCameraTablet(PASSOS_CADASTRO[feitas]);
        esperaAte = Date.now() + 1500;
      }
    } catch (e) {
      console.error('Cadastro de rosto', e);
    } finally {
      _tab.ocupado = false;
    }
  }, 450);
}
async function enviarCadastroRosto() {
  mensagemCameraTablet('Guardando…');
  const { data, error } = await sb.functions.invoke('ponto', {
    body: {
      action: 'rosto_cadastrar',
      perfilId: _tab.pessoa.perfilId,
      amostras: _tab.amostras,
      fotoBase64: _tab.fotoCadastro,
      consentimento: true,
    },
  });
  if (error || data?.error) {
    _tab.tela = 'cadastro_lista';
    _tab.msg = (await mensagemDeErroFuncao(error, data, '')) || 'Não foi possível guardar o rosto. Tente de novo.';
    return render();
  }
  registrarAuditoria('ponto.rosto_cadastrado', { perfilId: _tab.pessoa.perfilId, termo: true });
  if (_tab.rostos) _tab.rostos.add(_tab.pessoa.perfilId);
  _tab.tela = 'cadastro_ok';
  render();
}
async function apagarRostoTablet(perfilId) {
  const pessoa = pessoasDoTablet().find((p) => p.perfilId === perfilId);
  if (
    !pessoa ||
    !confirm(
      `Apagar o rosto cadastrado de ${pessoa.nome}? Ela vai precisar cadastrar de novo para o rosto ser conferido.`
    )
  )
    return;
  const { data, error } = await sb.functions.invoke('ponto', { body: { action: 'rosto_apagar', perfilId } });
  if (error || data?.error)
    return showToast((await mensagemDeErroFuncao(error, data, '')) || 'Não foi possível apagar o rosto.');
  registrarAuditoria('ponto.rosto_apagado', { perfilId });
  if (_tab.rostos) _tab.rostos.delete(perfilId);
  showToast(`Rosto de ${pessoa.nome} apagado.`);
  render();
}
// Chamado ao desligar ou anonimizar alguém: o rosto (dado biométrico) não fica guardado. Melhor esforço.
function apagarRostoDoPonto(perfilId) {
  if (!perfilId || !pontoHabilitado) return;
  sb.functions.invoke('ponto', { body: { action: 'rosto_apagar', perfilId } }).catch(() => {});
}

function horaCurtaTablet(iso) {
  return new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

// ---------- telas ----------
function pageTabletPonto() {
  if (!modoTabletAtivo()) return renderAtivarTablet();
  const agora = new Date();
  const topo = `
    <div class="tab-topo">
      <div><div class="tab-empresa">${escaparHtml(state.empresa?.nomeFantasia || state.empresa?.nome || 'Ponto')}${filialDoTabletAtual() && typeof nomeFilial === 'function' ? ` · ${escaparHtml(nomeFilial(filialDoTabletAtual()))}` : ''}</div>
        <div class="tab-relogio">${agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} · ${(() => {
          const d = agora.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' });
          return d.charAt(0).toUpperCase() + d.slice(1);
        })()}</div></div>
      ${
        ['lista', 'resultado'].includes(_tab.tela)
          ? `<div class="tab-acoes"><button class="btn btn-ghost btn-sm" onclick="pedirPinTablet('gestao')">Mais opções</button></div>`
          : ''
      }
    </div>`;
  if (typeof salvarCacheTablet === 'function' && _tab.tela === 'lista') {
    salvarCacheTablet(); // lista de nomes guardada para abrir sem internet
    prepararTabletParaSemInternet(); // telas e biblioteca do rosto guardadas no aparelho (uma vez por abertura)
  }
  const aviso = typeof renderAvisoFilaTablet === 'function' ? renderAvisoFilaTablet() : '';
  return `<div class="tablet-ponto">${topo}${aviso}${renderTelaTablet()}</div>`;
}
function renderTelaTablet() {
  const t = _tab;
  if (t.tela === 'camera' || t.tela === 'cadastro_camera') {
    const cadastro = t.tela === 'cadastro_camera';
    return `
      <div class="tab-camera">
        <h2>${escaparHtml(t.pessoa?.nome || '')}</h2>
        ${!cadastro && marcacaoTablet(t.marcacao) ? `<div class="tab-marcacao-escolhida">${escaparHtml(marcacaoTablet(t.marcacao).rotulo)}</div>` : ''}
        ${cadastro ? `<div class="small-muted">Cadastro do rosto · <span id="tab-passos">${t.amostras.length} de ${PASSOS_CADASTRO.length}</span></div>` : ''}
        <div class="tab-video-moldura"><video id="tab-video" playsinline muted autoplay></video><div id="tab-oval" class="tab-oval" aria-hidden="true"></div>${!cadastro ? '<div id="tab-seta-virar" class="tab-seta-virar" aria-hidden="true" hidden>⟷</div>' : ''}</div>
        <div id="tab-msg" class="tab-msg" role="status" aria-live="polite">${escaparHtml(t.msg)}</div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center;">
          ${!cadastro ? `<button id="tab-btn-foto" class="btn btn-primary btn-lg" onclick="baterComFotoAssim()"${t.botaoFoto || !TABLET_BOTAO_FOTO_MS ? '' : ' hidden'}>Tirar foto</button>` : ''}
          <button class="btn btn-ghost" onclick="${cadastro ? 'abrirCadastroRostos()' : 'voltarListaTablet()'}">Cancelar</button>
        </div>
      </div>`;
  }
  if (t.tela === 'resultado') {
    const r = t.resultado;
    const hora = new Date(r.hora).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    return `
      <div class="tab-resultado ${r.confirmadoRh ? 'tab-resultado-conferir' : ''}" role="status">
        <div class="tab-check" aria-hidden="true">✓</div>
        <h2>${escaparHtml(r.rotulo)}: ${r.guardada ? 'guardada' : 'registrada'} às ${hora}</h2>
        <p>${escaparHtml(r.nome)}</p>
        ${r.confirmadoRh ? '<p class="small-muted">Confirmada pelo RH.</p>' : ''}
        ${r.aConferir ? '<p class="small-muted">Registrada com a foto. O RH vai conferir.</p>' : ''}
        ${r.guardada ? '<p class="small-muted">Sem internet agora: a batida ficou guardada no tablet e vai sozinha quando a internet voltar.</p>' : ''}
        <button class="btn btn-primary" onclick="voltarListaTablet()">Pronto</button>
      </div>`;
  }
  if (t.tela === 'gestao') {
    return `
      <div class="tab-gestao">
        <div class="tab-gestao-barra"><h2 style="margin:0;">Mais opções</h2><button class="btn btn-primary" onclick="_gestaoAte=0;voltarListaTablet()">Voltar ao início</button></div>
        <div class="tab-gestao-opcoes">${opcoesGestaoTablet()
          .map(
            (o) =>
              `<button class="tab-gestao-opcao" onclick="abrirOpcaoGestaoTablet('${o.id}')"><b>${escaparHtml(o.rotulo)}</b><small>${escaparHtml(o.frase)}</small></button>`
          )
          .join('')}</div>
        <p class="small-muted">Fica liberado enquanto você mexe. Depois de ${GESTAO_TABLET_MIN} minutos parado, o tablet volta para a lista de nomes.</p>
        ${typeof renderInstalarAppTablet === 'function' ? renderInstalarAppTablet() : ''}
        ${typeof renderNaoEnviadasTablet === 'function' ? renderNaoEnviadasTablet() : ''}
        <div class="tab-gestao-saidas">
          <button class="btn btn-primary" onclick="_gestaoAte=0;voltarListaTablet()">Voltar ao início</button>
          <button class="btn btn-ghost" onclick="sairDoModoTablet()">Sair do modo tablet</button>
        </div>
      </div>`;
  }
  if (t.tela === 'gestao_pagina') {
    if (!gestaoTabletLiberada()) {
      setTimeout(voltarListaTablet, 0);
      return '';
    }
    renovarGestaoTablet();
    return `
      <div class="tab-gestao-pagina">
        <div class="tab-gestao-barra"><button class="btn btn-ghost btn-sm" onclick="abrirGestaoTablet()">← Mais opções</button><button class="btn btn-primary btn-sm" onclick="_gestaoAte=0;voltarListaTablet()">Voltar ao início</button></div>
        ${paginaGestaoTablet(t.pagina)}
      </div>`;
  }
  if (t.tela === 'escolher') {
    return `
      <div class="tab-escolher">
        <h2>${escaparHtml(t.pessoa?.nome || '')}</h2>
        <p class="small-muted">O que você vai registrar?</p>
        <div class="tab-marcacoes">${MARCACOES_TABLET.map(
          (m) =>
            `<button class="tab-marcacao tab-marcacao-${m.tipo}" onclick="escolherMarcacaoTablet('${m.id}')">${escaparHtml(m.rotulo)}</button>`
        ).join('')}</div>
        <button class="btn btn-ghost" onclick="voltarListaTablet()">Voltar</button>
      </div>`;
  }
  if (t.tela === 'falhou') {
    const textos = {
      rosto_diferente: [
        'O rosto não confere',
        `Este rosto não é o cadastrado para ${t.pessoa?.nome || 'esta pessoa'}. A batida NÃO foi registrada.`,
      ],
      sem_cadastro: [
        'Rosto não cadastrado',
        `${t.pessoa?.nome || 'Esta pessoa'} ainda não tem o rosto cadastrado. A batida NÃO foi registrada.`,
      ],
      nao_leu: [
        'Não consegui confirmar o rosto',
        'Olhe de frente e depois vire o rosto devagar para o lado (foto de foto não vale). A batida ainda NÃO foi registrada: tente de novo ou registre com esta foto para o RH conferir.',
      ],
      fora_de_ordem: [
        'Marcação fora da ordem',
        `${t.ultimaHoje ? `A última batida de hoje foi ${t.ultimaHoje.tipo === 'entrada' ? 'uma entrada' : 'uma saída'}, às ${horaCurtaTablet(t.ultimaHoje.registradoEm)}. ` : 'Ainda não tem batida hoje. '}Agora a próxima é ${t.esperado === 'entrada' ? 'uma ENTRADA (Entrada ou Volta do almoço)' : 'uma SAÍDA (Saída para o almoço ou Saída)'}. A batida NÃO foi registrada.`,
      ],
    }[t.falha] || ['Não registrado', 'A batida não foi registrada.'];
    return `
      <div class="tab-resultado tab-resultado-erro" role="alert">
        <div class="tab-check" aria-hidden="true">✕</div>
        <h2>${escaparHtml(textos[0])}</h2>
        <p>${escaparHtml(textos[1])}</p>
        <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center;">
          ${
            t.falha === 'fora_de_ordem'
              ? '<button class="btn btn-primary" onclick="escolherDeNovoTablet()">Escolher de novo</button>'
              : t.falha === 'sem_cadastro'
                ? ''
                : '<button class="btn btn-primary" onclick="tentarDeNovoTablet()">Tentar de novo</button>'
          }
          ${t.falha !== 'fora_de_ordem' && t.ultimaFoto ? '<button class="btn btn-primary" onclick="baterComFotoAssim()">Registrar com esta foto</button>' : ''}
          <button class="btn btn-ghost" onclick="pedirPinTablet('confirmar')">RH confirmar ${t.falha === 'sem_cadastro' ? 'a batida' : 'entrada/saída'}</button>
          <button class="btn btn-ghost" onclick="voltarListaTablet()">Voltar</button>
        </div>
      </div>`;
  }
  if (t.tela === 'pin') {
    const teclas = [1, 2, 3, 4, 5, 6, 7, 8, 9, 'apagar', 0, 'ok'];
    return `
      <div class="tab-pin">
        <h2>${t.pinPara === 'sair' ? 'Sair do modo tablet' : t.pinPara === 'confirmar' ? `RH: confirmar a batida de ${escaparHtml(t.pessoa?.nome || '')}` : t.pinPara === 'gestao' ? 'Mais opções' : 'Cadastrar rostos'}</h2>
        <p class="small-muted">${t.pinPara === 'confirmar' ? 'Só o RH ou o Administrador, com a pessoa presente. Digite o PIN do tablet.' : 'Digite o PIN do tablet.'}</p>
        <div class="tab-pin-pontos" aria-label="${t.pin.length} números digitados">${'●'.repeat(t.pin.length) || '&nbsp;'}</div>
        ${t.msg ? `<div class="tab-msg tab-msg-erro">${escaparHtml(t.msg)}</div>` : ''}
        <div class="tab-teclado">${teclas
          .map((k) =>
            k === 'ok'
              ? `<button class="btn btn-primary" onclick="confirmarPinTablet()">OK</button>`
              : k === 'apagar'
                ? `<button class="btn btn-ghost" aria-label="Apagar" onclick="digitarPinTablet('apagar')">⌫</button>`
                : `<button class="btn btn-ghost" onclick="digitarPinTablet(${k})">${k}</button>`
          )
          .join('')}</div>
        <button class="btn btn-ghost btn-sm" onclick="voltarListaTablet()">Voltar</button>
      </div>`;
  }
  if (t.tela === 'cadastro_lista') {
    const pessoas = pessoasParaCadastro();
    const com = t.rostos ? pessoas.filter((p) => t.rostos.has(p.perfilId)).length : 0;
    return `
      <div class="tab-cadastro">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
          <h2 style="margin:0;">Cadastrar rostos</h2>
          <span style="display:flex;gap:8px;">${gestaoTabletLiberada() ? '<button class="btn btn-ghost btn-sm" onclick="abrirGestaoTablet()">← Mais opções</button>' : ''}<button class="btn btn-primary btn-sm" onclick="_gestaoAte=0;voltarListaTablet()">Voltar ao início</button></span>
        </div>
        <p class="small-muted">Com a pessoa presente. Ela lê e aceita o termo no tablet antes da foto. ${t.rostos ? `${com} de ${pessoas.length} com rosto cadastrado.` : 'Carregando…'}</p>
        ${t.msg ? `<div class="notice info">${escaparHtml(t.msg)}</div>` : ''}
        <ul class="lista-escala">${pessoas
          .map((p) => {
            const tem = !!(p.perfilId && t.rostos && t.rostos.has(p.perfilId));
            return `<li><span><b>${escaparHtml(p.nome)}</b> · <span class="${tem ? '' : 'small-muted'}">${tem ? 'rosto cadastrado' : 'sem rosto'}</span></span>
              <span style="display:flex;gap:6px;">
                <button class="btn ${tem ? 'btn-ghost' : 'btn-primary'} btn-sm" onclick="iniciarCadastroRosto('${p.colabId}')">${tem ? 'Refazer' : 'Cadastrar'}</button>
                ${tem ? `<button class="btn btn-ghost btn-sm" aria-label="Apagar o rosto de ${escaparHtml(p.nome)}" onclick="apagarRostoTablet('${p.perfilId}')">Apagar</button>` : ''}
              </span></li>`;
          })
          .join('')}</ul>
      </div>`;
  }
  if (t.tela === 'cadastro_termo') {
    return `
      <div class="tab-cadastro tab-termo">
        <h2>${escaparHtml(t.pessoa.nome)}, antes da foto</h2>
        ${TERMO_ROSTO.map((p) => `<p>${escaparHtml(p)}</p>`).join('')}
        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:18px;">
          <button class="btn btn-primary" onclick="aceitarTermoRosto()">Li e concordo</button>
          <button class="btn btn-ghost" onclick="recusarTermoRosto()">Não concordo</button>
        </div>
      </div>`;
  }
  if (t.tela === 'cadastro_ok') {
    return `
      <div class="tab-resultado" role="status">
        <div class="tab-check" aria-hidden="true">✓</div>
        <h2>Rosto de ${escaparHtml(t.pessoa.nome)} cadastrado</h2>
        <p class="small-muted">A partir de agora, é só tocar no nome e olhar para a câmera.</p>
        <button class="btn btn-primary" onclick="abrirCadastroRostos()">Cadastrar outra pessoa</button>
      </div>`;
  }
  // lista
  return `
    <div class="tab-lista">
      <h2>Toque no seu nome</h2>
      ${t.msg ? `<div class="notice info" role="status">${escaparHtml(t.msg)}</div>` : ''}
      <input id="tab-busca" class="tab-busca" type="search" placeholder="Buscar nome" aria-label="Buscar nome" value="${escaparHtml(t.busca)}" oninput="buscarNoTablet(this.value)" />
      <div id="tab-nomes" class="tab-nomes">${renderNomesTablet()}</div>
    </div>`;
}
function escolherFilialTablet(id) {
  _tabFilialEscolhida = id || null;
  _tabPinStatus = null; // o PIN muda com a filial
  render();
}
function renderAtivarTablet() {
  if (!_tabPinStatus) setTimeout(carregarPinStatusTablet, 0);
  const st = _tabPinStatus;
  let ativar;
  if (!st) ativar = '<p class="small-muted">Carregando…</p>';
  else if (st.faltaSql)
    ativar = '<div class="notice info">Falta rodar o SQL 51 no banco principal para usar o PIN da empresa.</div>';
  else if (st.temPin)
    ativar = `
        <p class="small-muted">Digite o PIN do tablet da empresa (criado pelo Administrador). O menu some e a tela fica só com os nomes.</p>
        <div class="field" style="max-width:260px;"><label for="tab_pin">PIN do tablet</label><input id="tab_pin" type="password" inputmode="numeric" maxlength="8" autocomplete="off" /></div>
        <button class="btn btn-primary" onclick="ativarModoTablet()">Ativar modo tablet</button>`;
  else if (meuPapelReal === 'owner')
    ativar = `
        <p class="small-muted">A empresa ainda não tem PIN do tablet. Crie agora: ele vale para todos os tablets da empresa e serve para sair do modo tablet, cadastrar rostos e o RH confirmar uma batida. Dá para trocar em Configurações.</p>
        <div class="grid2">
          <div class="field"><label for="tab_pin">Novo PIN (4 a 8 números)</label><input id="tab_pin" type="password" inputmode="numeric" maxlength="8" autocomplete="new-password" /></div>
          <div class="field"><label for="tab_pin2">Repita o PIN</label><input id="tab_pin2" type="password" inputmode="numeric" maxlength="8" autocomplete="new-password" /></div>
        </div>
        <button class="btn btn-primary" onclick="ativarModoTablet()">Criar PIN e ativar</button>`;
  else
    ativar =
      '<div class="notice info">O Administrador da empresa precisa criar o PIN do tablet (em Configurações) antes de ativar.</div>';
  const filiaisAtivas = typeof _filiais !== 'undefined' ? _filiais.filter((f) => f.ativa) : [];
  const escolhaFilial =
    ['owner', 'rh'].includes(meuPapelReal) && filiaisAtivas.length
      ? `<div class="field" style="max-width:320px;"><label for="tab_filial">Tablet de</label><select id="tab_filial" onchange="escolherFilialTablet(this.value)"><option value="">Matriz (só quem não é de filial)</option>${filiaisAtivas
          .map(
            (f) =>
              `<option value="${f.id}" ${_tabFilialEscolhida === f.id ? 'selected' : ''}>${escaparHtml(f.nome)}</option>`
          )
          .join('')}</select></div>`
      : typeof souResponsavelFilial === 'function' && souResponsavelFilial()
        ? `<p><b>Tablet da filial ${escaparHtml(minhaFilial().nome)}</b>: aparecem só as pessoas da sua filial, e vale o PIN da filial.</p>`
        : '';
  ativar = escolhaFilial + ativar;
  return `
    ${cabecalhoTela({ grupo: 'Ponto', titulo: 'Tablet de ponto', frase: 'Um tablet na entrada: a pessoa toca no nome, olha para a câmera e o rosto é conferido.' })}
    <div class="grid2" style="align-items:start;">
      <div class="card">
        <h3>Ativar neste aparelho</h3>
        ${ativar}
        ${typeof renderInstalarAppTablet === 'function' ? `<div style="margin-top:16px;">${renderInstalarAppTablet()}</div>` : ''}
      </div>
      <div class="card">
        <h3>Como fica</h3>
        <ol class="tab-passos-lista">
          <li>Primeiro, cadastre o rosto de cada pessoa (no tablet, em "Cadastrar rostos"). Ela aceita o termo na hora.</li>
          <li>Para bater o ponto, a pessoa toca no nome, escolhe Entrada, Saída para o almoço, Volta do almoço ou Saída, e olha para a câmera.</li>
          <li>Se o rosto não for o cadastrado, dá erro e a batida não entra. Se não ler de jeito nenhum, o RH toca em "RH confirmar" e digita o PIN.</li>
          <li>Para o ponto valer só no tablet, ligue "Bater ponto só no tablet" em Configurações.</li>
          <li>Se a internet cair, o ponto continua: as batidas ficam guardadas no tablet e vão sozinhas quando ela voltar.</li>
        </ol>
        <p class="small-muted">Dica: fixe a tela do navegador no tablet (Android: "Fixar app"; iPad: "Acesso Guiado") para ninguém sair do sistema.</p>
      </div>
    </div>`;
}

// Configurações (js/22): o Administrador cria ou troca o PIN do tablet da empresa.
let _pinEmpresaStatus = null; // PIN da EMPRESA (Configurações), separado do PIN do tablet em uso
async function carregarPinEmpresaStatus() {
  const { data } = await sb.functions.invoke('ponto', { body: { action: 'tablet_pin_status', filialId: null } });
  _pinEmpresaStatus = data && !data.error ? data : { temPin: false, erro: true };
  render();
}
function renderPinTabletConfig() {
  if (meuPapelReal !== 'owner') return '';
  if (!_pinEmpresaStatus) setTimeout(carregarPinEmpresaStatus, 0);
  const st = _pinEmpresaStatus;
  const situacao = !st
    ? 'Carregando…'
    : st.faltaSql
      ? 'Falta rodar o SQL 51 no banco principal.'
      : st.temPin
        ? `PIN criado${st.definidoEm ? ` em ${new Date(st.definidoEm).toLocaleDateString('pt-BR')}` : ''}. Trocar o PIN vale na hora para todos os tablets.`
        : 'A empresa ainda não tem PIN do tablet.';
  return `
      <div style="margin-top:18px;padding-top:14px;border-top:1px solid var(--line);">
        <h4 style="margin:0 0 6px;font-size:14px;">PIN do tablet de ponto <small class="small-muted">(só o Administrador vê e troca)</small></h4>
        <p class="small-muted" style="margin:0 0 10px;">${escaparHtml(situacao)} Use 4 a 8 números, sem sequências (1234) nem repetidos (1111).</p>
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;">
          <div class="field" style="margin:0;"><label for="cfg_pin_tablet">${st && st.temPin ? 'Novo PIN' : 'PIN'}</label><input id="cfg_pin_tablet" type="password" inputmode="numeric" maxlength="8" autocomplete="new-password" /></div>
          <div class="field" style="margin:0;"><label for="cfg_pin_tablet2">Repita o PIN</label><input id="cfg_pin_tablet2" type="password" inputmode="numeric" maxlength="8" autocomplete="new-password" /></div>
          <button class="btn btn-ghost" onclick="salvarPinTabletConfig()">${st && st.temPin ? 'Trocar PIN' : 'Criar PIN'}</button>
        </div>
      </div>`;
}
async function salvarPinTabletConfig() {
  const r = await definirPinTablet(
    document.getElementById('cfg_pin_tablet')?.value || '',
    document.getElementById('cfg_pin_tablet2')?.value || '',
    null // Configurações: sempre o PIN da EMPRESA (o das filiais fica em Filiais)
  );
  if (r.erro) return showToast(r.erro);
  _pinEmpresaStatus = { temPin: true, definidoEm: new Date().toISOString() };
  showToast('PIN do tablet salvo. Vale para todos os tablets da empresa.');
  render();
}

// ---------- Conferência de Ponto: batidas do tablet que esperam o RH ----------
let _rostoPendentes = null;
let _rostoPendentesCarregando = false;
async function carregarRostoPendentes() {
  if (_rostoPendentesCarregando) return;
  _rostoPendentesCarregando = true;
  const { data } = await sb.functions.invoke('ponto', { body: { action: 'rosto_pendentes' } });
  _rostoPendentesCarregando = false;
  _rostoPendentes = (data && data.pendentes) || [];
  render();
}
// v0.144.5: com o botão "Tirar foto", muitas batidas chegam para conferir com o rosto que já bate com o cadastro.
// Aprova todas essas de uma vez (uma de cada vez no servidor); as outras continuam para olhar uma a uma.
async function aprovarPendentesComRostoConferido() {
  const lista = (_rostoPendentes || []).filter((p) => p.rostoStatus === 'conferido');
  if (!lista.length) return;
  if (!confirm(`Aprovar ${lista.length} batidas em que o rosto confere com o cadastro?`)) return;
  let certas = 0;
  for (const p of lista) {
    const { data, error } = await sb.functions.invoke('ponto', {
      body: { action: 'rosto_decidir', registroId: p.id, decisao: 'aprovar' },
    });
    if (error || data?.error) continue;
    certas++;
    _rostoPendentes = _rostoPendentes.filter((x) => x.id !== p.id);
    registrarAuditoria('ponto.tablet_batida_aprovada', { registroId: p.id, perfilId: p.perfilId, emLote: true });
  }
  showToast(
    certas === lista.length
      ? `${certas} batidas aprovadas.`
      : `${certas} de ${lista.length} aprovadas. Tente de novo as que ficaram.`,
    certas === lista.length ? 'success' : 'error'
  );
  render();
}
async function decidirBatidaTablet(registroId, decisao) {
  const p = (_rostoPendentes || []).find((x) => x.id === registroId);
  if (!p) return;
  if (
    decisao === 'recusar' &&
    !confirm(`Recusar a batida de ${p.nome}? Ela sai do cálculo de horas (a foto continua guardada).`)
  )
    return;
  const { data, error } = await sb.functions.invoke('ponto', {
    body: { action: 'rosto_decidir', registroId, decisao },
  });
  if (error || data?.error)
    return showToast((await mensagemDeErroFuncao(error, data, '')) || 'Não foi possível salvar a decisão.');
  registrarAuditoria(decisao === 'aprovar' ? 'ponto.tablet_batida_aprovada' : 'ponto.tablet_batida_recusada', {
    registroId,
    perfilId: p.perfilId,
  });
  _rostoPendentes = _rostoPendentes.filter((x) => x.id !== registroId);
  showToast(decisao === 'aprovar' ? 'Batida aprovada.' : 'Batida recusada.');
  render();
}
function renderRostoPendentes() {
  if (_rostoPendentes === null) {
    setTimeout(carregarRostoPendentes, 0);
    return '';
  }
  if (!_rostoPendentes.length) return '';
  const foto = (url, rotulo) =>
    url
      ? `<figure><img src="${escaparHtml(url)}" alt="${rotulo}" loading="lazy" /><figcaption>${rotulo}</figcaption></figure>`
      : `<figure class="tab-sem-foto"><div>sem foto</div><figcaption>${rotulo}</figcaption></figure>`;
  return `
    <div class="card">
      <h3>Batidas do tablet para conferir <small>${_rostoPendentes.length} esperando</small></h3>
      <p class="small-muted">O rosto não foi confirmado, a pessoa ainda não tem rosto cadastrado, ou a batida foi feita sem internet e precisa de conferência. Compare as fotos e decida.</p>
      ${
        _rostoPendentes.filter((p) => p.rostoStatus === 'conferido').length > 1
          ? `<div style="margin-bottom:10px;"><button class="btn btn-primary btn-sm" onclick="aprovarPendentesComRostoConferido()">Aprovar as ${_rostoPendentes.filter((p) => p.rostoStatus === 'conferido').length} em que o rosto confere com o cadastro</button></div>`
          : ''
      }
      <div class="tab-pendentes">${_rostoPendentes
        .map(
          (p) => `<div class="tab-pendente">
            <div><b>${escaparHtml(p.nome)}</b> · ${p.tipo === 'entrada' ? 'Entrada' : 'Saída'} · ${escaparHtml(new Date(p.registradoEm).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }))}
              <div class="small-muted">${p.semInternet ? (p.rostoStatus === 'conferido' ? 'Feita sem internet: rosto confirmado, mas a hora ou a ordem precisa da sua conferência' : `Feita sem internet: ${p.rostoStatus === 'sem_cadastro' ? 'sem rosto cadastrado' : 'rosto não confirmado'}`) : p.rostoStatus === 'sem_cadastro' ? 'Sem rosto cadastrado' : p.rostoStatus === 'conferido' ? 'Foto tirada sem virar o rosto: o rosto parece o mesmo, confira a foto' : 'Rosto não confirmado: confira a foto'}</div></div>
            <div class="tab-fotos">${foto(p.fotoUrl, 'Na batida')}${foto(p.referenciaUrl, 'Cadastro')}</div>
            <div style="display:flex;gap:8px;"><button class="btn btn-primary btn-sm" onclick="decidirBatidaTablet('${p.id}', 'aprovar')">Aprovar</button>
              <button class="btn btn-ghost btn-sm" onclick="decidirBatidaTablet('${p.id}', 'recusar')">Recusar</button></div>
          </div>`
        )
        .join('')}</div>
    </div>`;
}
