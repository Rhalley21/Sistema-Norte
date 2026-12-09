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
const TABLET_ESPERA_ROSTO_MS = 25000;
const FACE_API_BASE = 'vendor/face-api';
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

// ---------- modo tablet (fica gravado no aparelho) ----------
function tabletConfig() {
  try {
    const c = JSON.parse(localStorage.getItem(TABLET_CHAVE) || 'null');
    return c && c.empresaId && c.empresaId === empresaIdAtual && c.pinHash ? c : null;
  } catch (e) {
    return null;
  }
}
function modoTabletAtivo() {
  return !!tabletConfig() && pontoHabilitado && ['owner', 'rh'].includes(meuPapelReal);
}
async function hashPinTablet(pin) {
  const bytes = new TextEncoder().encode(`${empresaIdAtual}:${pin}`);
  const dig = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(dig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
async function ativarModoTablet() {
  const pin = document.getElementById('tab_pin')?.value || '';
  const pin2 = document.getElementById('tab_pin2')?.value || '';
  if (!/^\d{4,6}$/.test(pin)) return showToast('O PIN precisa ter de 4 a 6 números.');
  if (pin !== pin2) return showToast('Os dois PINs não são iguais.');
  try {
    localStorage.setItem(
      TABLET_CHAVE,
      JSON.stringify({ empresaId: empresaIdAtual, pinHash: await hashPinTablet(pin) })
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
  pararCameraTablet();
  _tab.tela = 'pin';
  _tab.pinPara = para;
  _tab.pin = '';
  _tab.msg = '';
  render();
}
function digitarPinTablet(d) {
  if (d === 'apagar') _tab.pin = _tab.pin.slice(0, -1);
  else if (_tab.pin.length < 6) _tab.pin += String(d);
  render();
}
async function confirmarPinTablet() {
  const cfg = tabletConfig();
  if (!cfg || (await hashPinTablet(_tab.pin)) !== cfg.pinHash) {
    _tab.pin = '';
    _tab.msg = 'PIN errado.';
    return render();
  }
  if (_tab.pinPara === 'sair') {
    try {
      localStorage.removeItem(TABLET_CHAVE);
    } catch (e) {
      /* nada a fazer */
    }
    registrarAuditoria('ponto.tablet_desativado', {});
    _tab = novoEstadoTablet();
    state.route = 'dashboard';
    return render();
  }
  if (_tab.pinPara === 'confirmar') return confirmarBatidaPeloRh();
  abrirCadastroRostos();
}
function voltarListaTablet() {
  pararCameraTablet();
  const rostos = _tab.rostos;
  _tab = novoEstadoTablet();
  _tab.rostos = rostos;
  render();
}

// ---------- pessoas ----------
// Para o cadastro de rostos: TODAS as pessoas ativas, mesmo sem acesso ao sistema (o acesso é criado na hora,
// automaticamente, só para o ponto: ver garantirAcessoParaTablet).
function pessoasParaCadastro() {
  return (state.colaboradores || [])
    .filter((c) => !c.inativo && !c.anonimizado)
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
      return fa;
    })().catch((e) => {
      _faceApiPronta = null;
      throw e;
    });
  }
  return _faceApiPronta;
}
let _tabStream = null;
let _tabLaco = null;
let _tabLimite = null;
async function ligarCameraTablet() {
  const video = document.getElementById('tab-video');
  if (!video) return null;
  _tabStream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
    audio: false,
  });
  video.srcObject = _tabStream;
  await video.play();
  return video;
}
function pararCameraTablet() {
  clearInterval(_tabLaco);
  clearTimeout(_tabLimite);
  _tabLaco = null;
  _tabLimite = null;
  if (_tabStream) _tabStream.getTracks().forEach((t) => t.stop());
  _tabStream = null;
}
function fotoDoVideo(video) {
  const canvas = document.createElement('canvas');
  const largura = Math.min(640, video.videoWidth || 640);
  canvas.width = largura;
  canvas.height = Math.round(largura * ((video.videoHeight || 480) / (video.videoWidth || 640)));
  canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.8);
}
// Lê o rosto do vídeo agora. Devolve { descritor, foto } ou { aviso } (nenhum rosto, mais de um, longe demais).
async function lerRostoTablet(video) {
  const fa = await garantirFaceApi();
  const rostos = await fa
    .detectAllFaces(video, new fa.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.5 }))
    .withFaceLandmarks()
    .withFaceDescriptors();
  if (!rostos.length) return { aviso: 'Olhe para a câmera.' };
  if (rostos.length > 1) return { aviso: 'Só uma pessoa na frente da câmera, por favor.' };
  const caixa = rostos[0].detection.box;
  if (caixa.width < (video.videoWidth || 640) * 0.2) return { aviso: 'Chegue um pouco mais perto.' };
  return { descritor: Array.from(rostos[0].descriptor), foto: fotoDoVideo(video) };
}
function mensagemCameraTablet(msg) {
  _tab.msg = msg;
  const alvo = document.getElementById('tab-msg');
  if (alvo) alvo.textContent = msg;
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
}
// Depois do nome, a pessoa escolhe: entrada, saída para o almoço, volta do almoço ou saída. Aí abre a câmera.
function escolherMarcacaoTablet(id) {
  if (!marcacaoTablet(id) || !_tab.pessoa) return;
  _tab.marcacao = id;
  _tab.tela = 'camera';
  _tab.tentativas = 0;
  _tab.ultimaFoto = null;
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
  mensagemCameraTablet('Olhe para a câmera.');
  _tabLimite = setTimeout(() => {
    if (_tab.tela === 'camera') irParaFalhaTablet('nao_leu');
  }, TABLET_ESPERA_ROSTO_MS);
  _tabLaco = setInterval(async () => {
    if (_tab.ocupado || _tab.tela !== 'camera') return;
    _tab.ocupado = true;
    try {
      const lido = await lerRostoTablet(video);
      if (lido.aviso) mensagemCameraTablet(lido.aviso);
      else await enviarBatidaTablet(lido);
    } catch (e) {
      console.error('Tablet: leitura do rosto', e);
    } finally {
      _tab.ocupado = false;
    }
  }, 450);
}
async function enviarBatidaTablet({ descritor, foto }) {
  mensagemCameraTablet('Conferindo…');
  _tab.ultimaFoto = foto;
  const { data, error } = await sb.functions.invoke('ponto', {
    body: {
      action: 'tablet_bater',
      perfilId: _tab.pessoa.perfilId,
      marcacao: _tab.marcacao,
      descritor,
      fotoBase64: foto,
    },
  });
  if (error || data?.error) {
    if (data?.codigo === 'sem_rosto') return mensagemCameraTablet('Olhe para a câmera.');
    pararCameraTablet();
    _tab.tela = 'lista';
    _tab.msg = (data && data.error) || 'Não foi possível registrar. Confira a internet e tente de novo.';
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
async function confirmarBatidaPeloRh() {
  _tab.tela = 'pin';
  _tab.msg = 'Registrando…';
  render();
  const { data, error } = await sb.functions.invoke('ponto', {
    body: {
      action: 'tablet_bater',
      perfilId: _tab.pessoa.perfilId,
      confirmadoRh: true,
      marcacao: _tab.marcacao,
      fotoBase64: _tab.ultimaFoto || null,
    },
  });
  if (error || data?.error || !data?.registrado) {
    _tab.tela = 'lista';
    _tab.msg = (data && data.error) || 'Não foi possível registrar. Confira a internet e tente de novo.';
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
    _tab.msg = (data && data.error) || 'Não foi possível guardar o rosto. Tente de novo.';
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
  if (error || data?.error) return showToast((data && data.error) || 'Não foi possível apagar o rosto.');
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
      <div><div class="tab-empresa">${escaparHtml(state.empresa?.nomeFantasia || state.empresa?.nome || 'Ponto')}</div>
        <div class="tab-relogio">${agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} · ${(() => {
          const d = agora.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' });
          return d.charAt(0).toUpperCase() + d.slice(1);
        })()}</div></div>
      ${
        ['lista', 'resultado'].includes(_tab.tela)
          ? `<div class="tab-acoes"><button class="btn btn-ghost btn-sm" onclick="pedirPinTablet('cadastro')">Cadastrar rostos</button>
             <button class="btn btn-ghost btn-sm" onclick="pedirPinTablet('sair')">Sair do modo tablet</button></div>`
          : ''
      }
    </div>`;
  return `<div class="tablet-ponto">${topo}${renderTelaTablet()}</div>`;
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
        <div class="tab-video-moldura"><video id="tab-video" playsinline muted autoplay></video><div class="tab-oval" aria-hidden="true"></div></div>
        <div id="tab-msg" class="tab-msg" role="status" aria-live="polite">${escaparHtml(t.msg)}</div>
        <button class="btn btn-ghost" onclick="${cadastro ? 'abrirCadastroRostos()' : 'voltarListaTablet()'}">Cancelar</button>
      </div>`;
  }
  if (t.tela === 'resultado') {
    const r = t.resultado;
    const hora = new Date(r.hora).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    return `
      <div class="tab-resultado ${r.confirmadoRh ? 'tab-resultado-conferir' : ''}" role="status">
        <div class="tab-check" aria-hidden="true">✓</div>
        <h2>${escaparHtml(r.rotulo)}: registrada às ${hora}</h2>
        <p>${escaparHtml(r.nome)}</p>
        ${r.confirmadoRh ? '<p class="small-muted">Confirmada pelo RH.</p>' : ''}
        <button class="btn btn-primary" onclick="voltarListaTablet()">Pronto</button>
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
      nao_leu: ['Não consegui ler o rosto', 'A câmera não conseguiu ver o rosto. A batida NÃO foi registrada.'],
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
          <button class="btn btn-ghost" onclick="pedirPinTablet('confirmar')">RH confirmar ${t.falha === 'sem_cadastro' ? 'a batida' : 'entrada/saída'}</button>
          <button class="btn btn-ghost" onclick="voltarListaTablet()">Voltar</button>
        </div>
      </div>`;
  }
  if (t.tela === 'pin') {
    const teclas = [1, 2, 3, 4, 5, 6, 7, 8, 9, 'apagar', 0, 'ok'];
    return `
      <div class="tab-pin">
        <h2>${t.pinPara === 'sair' ? 'Sair do modo tablet' : t.pinPara === 'confirmar' ? `RH: confirmar a batida de ${escaparHtml(t.pessoa?.nome || '')}` : 'Cadastrar rostos'}</h2>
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
          <button class="btn btn-primary btn-sm" onclick="voltarListaTablet()">Voltar ao ponto</button>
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
function renderAtivarTablet() {
  return `
    ${cabecalhoTela({ grupo: 'Ponto', titulo: 'Tablet de ponto', frase: 'Um tablet na entrada: a pessoa toca no nome, olha para a câmera e o rosto é conferido.' })}
    <div class="grid2" style="align-items:start;">
      <div class="card">
        <h3>Ativar neste aparelho</h3>
        <p class="small-muted">Faça isto no próprio tablet, entrando com a sua conta. O menu some e a tela fica só com os nomes. Para sair do modo tablet ou cadastrar rostos, o tablet pede o PIN que você escolher agora.</p>
        <div class="grid2">
          <div class="field"><label for="tab_pin">PIN (4 a 6 números)</label><input id="tab_pin" type="password" inputmode="numeric" maxlength="6" autocomplete="new-password" /></div>
          <div class="field"><label for="tab_pin2">Repita o PIN</label><input id="tab_pin2" type="password" inputmode="numeric" maxlength="6" autocomplete="new-password" /></div>
        </div>
        <button class="btn btn-primary" onclick="ativarModoTablet()">Ativar modo tablet</button>
      </div>
      <div class="card">
        <h3>Como fica</h3>
        <ol class="tab-passos-lista">
          <li>Primeiro, cadastre o rosto de cada pessoa (no tablet, em "Cadastrar rostos"). Ela aceita o termo na hora.</li>
          <li>Para bater o ponto, a pessoa toca no nome, escolhe Entrada, Saída para o almoço, Volta do almoço ou Saída, e olha para a câmera.</li>
          <li>Se o rosto não for o cadastrado, dá erro e a batida não entra. Se não ler de jeito nenhum, o RH toca em "RH confirmar" e digita o PIN.</li>
          <li>Para o ponto valer só no tablet, ligue "Bater ponto só no tablet" em Configurações.</li>
        </ol>
        <p class="small-muted">Dica: fixe a tela do navegador no tablet (Android: "Fixar app"; iPad: "Acesso Guiado") para ninguém sair do sistema.</p>
      </div>
    </div>`;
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
  if (error || data?.error) return showToast((data && data.error) || 'Não foi possível salvar a decisão.');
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
      <p class="small-muted">O rosto não foi confirmado (ou a pessoa ainda não tem rosto cadastrado). Compare as fotos e decida.</p>
      <div class="tab-pendentes">${_rostoPendentes
        .map(
          (p) => `<div class="tab-pendente">
            <div><b>${escaparHtml(p.nome)}</b> · ${p.tipo === 'entrada' ? 'Entrada' : 'Saída'} · ${escaparHtml(new Date(p.registradoEm).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }))}
              <div class="small-muted">${p.rostoStatus === 'sem_cadastro' ? 'Sem rosto cadastrado' : 'Rosto não confirmado'}</div></div>
            <div class="tab-fotos">${foto(p.fotoUrl, 'Na batida')}${foto(p.referenciaUrl, 'Cadastro')}</div>
            <div style="display:flex;gap:8px;"><button class="btn btn-primary btn-sm" onclick="decidirBatidaTablet('${p.id}', 'aprovar')">Aprovar</button>
              <button class="btn btn-ghost btn-sm" onclick="decidirBatidaTablet('${p.id}', 'recusar')">Recusar</button></div>
          </div>`
        )
        .join('')}</div>
    </div>`;
}
