// =========================================================================
// v0.144.0 — Tablet: foto não passa (prova de vida), batida mais rápida, e batida pelo celular marcada
// =========================================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { criarContextoBase } = require('./helpers/carregar-arquivos.js');

const raiz = path.join(__dirname, '..');
const ler = (f) => fs.readFileSync(path.join(raiz, f), 'utf8');
const plano = (x) => JSON.parse(JSON.stringify(x));
const SERVIDOR = ler('supabase/functions/ponto/index.ts');
const acao = (nome) => {
  const i = SERVIDOR.indexOf(`if (action === '${nome}') {`);
  return SERVIDOR.slice(i, SERVIDOR.indexOf('\n    if (action === ', i + 10));
};

function montar({ papel = 'owner', perfil = 'dono' } = {}) {
  const ctx = criarContextoBase({});
  vm.runInContext(
    `var empresaIdAtual = 'e'; var meuPerfilId = '${perfil}'; var meuPapelReal = '${papel}'; var pontoHabilitado = true; var somentePonto = false;`,
    ctx
  );
  for (const f of [
    'js/02-core-helpers.js',
    'js/63-tablet-ponto.js',
    'js/67-filiais.js',
    'js/32-page-conferencia-ponto.js',
  ])
    vm.runInContext(ler(f), ctx, { filename: f });
  vm.runInContext('TABLET_PEDIR_GIRO = true;', ctx); // estes testes são da prova de vida com o giro (desligada no 0.144.9)
  const reg = { chamadas: [], toasts: [], confirmar: true };
  Object.assign(ctx, {
    showToast: (m) => reg.toasts.push(m),
    render: () => {},
    confirm: () => reg.confirmar,
    registrarAuditoria: () => {},
    renderSecaoAprovacaoJustificativas: () => '',
    renderSecaoSubstituto: () => '',
    renderSecaoCompetencias: () => '',
    renderRostoPendentes: () => '',
    renderCardEspelhoPonto: () => '',
    dataLocalISO: (d) => d.toISOString().slice(0, 10),
  });
  ctx.sb = { functions: { invoke: async (_n, { body }) => (reg.chamadas.push(plano(body)), { data: {} }) } };
  return {
    ctx,
    reg,
    run: (c) => vm.runInContext(c, ctx),
    runA: (c) => vm.runInContext(`(async () => { ${c} })()`, ctx),
  };
}

// Um "rosto" de 128 números: a mesma pessoa varia pouco; outra pessoa, muito.
const rosto = (base, ruido = 0) =>
  Array.from({ length: 128 }, (_, i) => Math.sin(i * base) * 0.1 + ruido * Math.cos(i));
const ANA = rosto(1.1);
const ANA_VIRADA = rosto(1.1, 0.01);
const BRUNO = rosto(2.7);
// 68 pontos com o nariz (30) numa posição entre os olhos (36 e 45): 0,5 = de frente
const pontos = (razao) => {
  const p = Array.from({ length: 68 }, () => ({ x: 0, y: 0 }));
  p[36] = { x: 100, y: 100 };
  p[45] = { x: 200, y: 100 };
  p[30] = { x: 100 + razao * 100, y: 150 };
  return p;
};

test('prova de vida: o giro do rosto é medido pelo nariz entre os olhos', () => {
  const m = montar();
  assert.equal(m.run(`razaoGiroRosto(${JSON.stringify(pontos(0.5))})`), 0.5);
  assert.equal(m.run(`razaoGiroRosto(${JSON.stringify(pontos(0.7))})`), 0.7);
  assert.equal(m.run('razaoGiroRosto(null)'), null);
  assert.equal(m.run('razaoGiroRosto([])'), null);
});

test('prova de vida: rosto de frente + rosto virado da mesma pessoa = manda (com a foto de frente)', () => {
  const m = montar();
  const passo = (estado, lido) => plano(m.run(`passoProvaDeVida(${JSON.stringify(estado)}, ${JSON.stringify(lido)})`));
  let p = passo(null, { descritor: ANA, foto: 'FRENTE', razao: 0.52 });
  assert.equal(p.enviar, undefined);
  assert.match(p.msg, /vire o rosto devagar/);
  p = passo(p.estado, { descritor: ANA, foto: 'QUASE', razao: 0.58 }); // virou pouco: ainda não
  assert.equal(p.enviar, undefined);
  p = passo(p.estado, { descritor: ANA_VIRADA, foto: 'VIRADA', razao: 0.68 });
  assert.equal(p.enviar.foto, 'FRENTE', 'vai a foto de frente');
  assert.deepEqual(p.enviar.descritor, ANA);
  assert.deepEqual(p.estado, { frontal: null, virado: null }, 'recomeça depois de mandar');
  // também ao contrário (virou primeiro, depois olhou de frente), e virando para o outro lado
  p = passo(null, { descritor: ANA_VIRADA, foto: 'V', razao: 0.3 });
  assert.match(p.msg, /olhe de frente/);
  p = passo(p.estado, { descritor: ANA, foto: 'F', razao: 0.49 });
  assert.equal(p.enviar.foto, 'F');
});

test('prova de vida: uma FOTO (sempre de frente, por mais que se gire o papel) nunca é mandada', () => {
  const m = montar();
  let estado = null;
  for (const razao of [0.5, 0.52, 0.48, 0.55, 0.45, 0.51, 0.53, 0.47, 0.5, 0.56, 0.44]) {
    const p = plano(
      m.run(`passoProvaDeVida(${JSON.stringify(estado)}, ${JSON.stringify({ descritor: ANA, foto: 'FOTO', razao })})`)
    );
    assert.equal(p.enviar, undefined, `razão ${razao}`);
    estado = p.estado;
  }
});

test('prova de vida: foto de uma pessoa + rosto virado de OUTRA não passa (e recomeça)', () => {
  const m = montar();
  let p = plano(
    m.run(`passoProvaDeVida(null, ${JSON.stringify({ descritor: ANA, foto: 'FOTO DA ANA', razao: 0.5 })})`)
  );
  p = plano(
    m.run(
      `passoProvaDeVida(${JSON.stringify(p.estado)}, ${JSON.stringify({ descritor: BRUNO, foto: 'BRUNO', razao: 0.75 })})`
    )
  );
  assert.equal(p.enviar, undefined);
  assert.deepEqual(p.estado, { frontal: null, virado: null });
  assert.match(p.msg, /Só uma pessoa/);
  // avisos da câmera passam direto
  const a = plano(m.run(`passoProvaDeVida(null, { aviso: 'Chegue um pouco mais perto.' })`));
  assert.equal(a.msg, 'Chegue um pouco mais perto.');
});

test('prova de vida: o tablet usa o passo em cada leitura; a leitura devolve o giro; a tela explica', () => {
  const t = ler('js/63-tablet-ponto.js');
  assert.match(
    t,
    /const passo = passoProvaDeVida\(_tab\.vivo, lido\);\s*_tab\.vivo = passo\.estado;\s*if \(passo\.enviar\) await enviarBatidaTablet\(passo\.enviar\);/
  );
  assert.doesNotMatch(t, /else await enviarBatidaTablet\(lido\);/, 'não manda mais a primeira leitura direto');
  assert.match(t, /const razao = razaoGiroRosto\(rostos\[0\]\.landmarks && rostos\[0\]\.landmarks\.positions\);/);
  assert.match(t, /_tab\.vivo = null; \/\/ prova de vida/);
  const m = montar();
  m.run("_tab.pessoa = { perfilId: 'p', nome: 'Ana' }; _tab.marcacao = 'entrada'; _tab.tela = 'camera';");
  assert.doesNotMatch(m.run('renderTelaTablet()'), /tab-passos-vivo/);
  m.run("_tab.tela = 'falhou'; _tab.falha = 'nao_leu';");
  assert.match(m.run('renderTelaTablet()'), /foto não vale/);
});

test('mais rápido: aquece o reconhecimento logo que carrega; mantém a função acordada', () => {
  const t = ler('js/63-tablet-ponto.js');
  assert.match(t, /await aquecerFaceApi\(fa\);\s*return fa;/);
  const a = t.slice(t.indexOf('async function aquecerFaceApi'));
  for (const f of ['detectAllFaces', 'detectFaceLandmarks', 'computeFaceDescriptor'])
    assert.ok(a.slice(0, 700).includes(f), f);
  const s = ler('js/68-tablet-sem-internet.js');
  assert.match(s, /const PING_TABLET_MS = 4 \* 60000;/);
  assert.match(s, /sb\.functions\.invoke\('ponto', \{ body: \{ action: 'ping' \} \}\)/);
  assert.match(s, /enviarFilaTablet\(\);\s*manterFuncaoAcordada\(\);/);
});

test('mais rápido (servidor): ping sem banco; lê só a lista de pessoas; consultas ao mesmo tempo', () => {
  const iPing = SERVIDOR.indexOf("espiar.action === 'ping'");
  assert.ok(
    iPing > 0 && iPing < SERVIDOR.indexOf('principal.auth.getUser()'),
    'o ping responde antes do login e do banco'
  );
  const colabs = SERVIDOR.slice(
    SERVIDOR.indexOf('function colaboradoresDaEmpresa'),
    SERVIDOR.indexOf('async function membrosDaFilial')
  );
  assert.match(colabs, /\.from\('dados_sistema'\)\s*\.select\('colaboradores:payload->colaboradores'\)/);
  const membros = SERVIDOR.slice(
    SERVIDOR.indexOf('async function membrosDaFilial'),
    SERVIDOR.indexOf('async function escopoPonto')
  );
  const daPessoa = SERVIDOR.slice(
    SERVIDOR.indexOf('async function filialAtivaDaPessoa'),
    SERVIDOR.indexOf('const podeCuidarDe')
  );
  for (const f of [membros, daPessoa]) {
    assert.doesNotMatch(f, /select\('payload'\)/, 'não lê mais o documento inteiro');
    assert.match(f, /colaboradoresDaEmpresa\(\)/);
  }
  const t = acao('tablet_bater');
  assert.match(t, /await Promise\.all\(\[escopoPonto\(\), pessoaDaEmpresa\(body\.perfilId\)\]\)/);
  assert.match(t, /await Promise\.all\(\[filialDoPedido\(esc\), filialAtivaDaPessoa\(pessoa\.id\)\]\)/);
  // o rosto e as batidas de hoje começam a ser buscados logo depois de conferir a pessoa (antes do PIN, da filial...)
  const iPessoa = t.indexOf('if (!podeCuidarDe(esc, pessoa.id))');
  assert.ok(
    iPessoa > 0 &&
      iPessoa < t.indexOf('const pCadastro') &&
      t.indexOf('const pCadastro') < t.indexOf("'filialId' in body")
  );
  assert.ok(t.indexOf('const pHoje') < t.indexOf("'filialId' in body"));
  assert.match(t, /await pCadastro;/);
  assert.match(t, /await pHoje;/);
  // a conferência do escopo continua antes de qualquer coisa ser usada
  assert.ok(t.indexOf('if (!esc)') < t.indexOf('const pCadastro'));
  // a batida sem internet continua com a consulta dela
  const off = SERVIDOR.slice(
    SERVIDOR.indexOf('async function baterSemInternet'),
    SERVIDOR.indexOf("    if (action === 'tablet_bater')")
  );
  assert.match(off, /from\('rostos_ponto'\)/);
  assert.doesNotMatch(off, /pCadastro/);
});

test('conferência: mostra de onde veio cada batida; a do celular fica em destaque', () => {
  const m = montar({ papel: 'rh' });
  const como = (r) => m.run(`confComoFoiConferida(${JSON.stringify(r)})`);
  assert.match(como({ origem: 'web', rostoStatus: null }), /Celular · rosto não conferido/);
  assert.match(como({ origem: 'tablet', rostoStatus: 'conferido' }), /Tablet · rosto conferido/);
  assert.match(como({ origem: 'tablet', conferencia: 'aprovada' }), /Tablet · confirmada/);
  assert.match(como({ origem: 'tablet', conferencia: 'pendente', semInternet: true }), /a conferir[\s\S]*sem internet/);
  assert.match(como({ origem: 'tablet', conferencia: 'recusada' }), /recusada/);
  const c = acao('conferencia');
  assert.match(c, /origem: r\.origem \|\| null,/);
  assert.match(c, /rostoStatus: r\.rosto_status \|\| null,/);
  assert.match(c, /\.select\('\*'\)/);
});

test('conferência: com o celular liberado, o RH vê o aviso e liga "só no tablet" num clique (mantendo o resto)', async () => {
  const m = montar({ papel: 'rh' });
  vm.runInContext(ler('js/22-page-configuracoes.js'), m.ctx, { filename: 'js/22-page-configuracoes.js' });
  m.run(
    '_confJaCarregou = true; _segurancaPontoCarregada = true; _segurancaPontoUI = { exigeQr: true, exigeSelfie: true, soTablet: false };'
  );
  assert.match(m.run('pageConferenciaPonto()'), /Hoje também dá para bater o ponto pelo celular[\s\S]*Ligar agora/);
  m.reg.confirmar = false;
  await m.runA('await ligarSoTabletPelaConferencia()');
  assert.equal(m.reg.chamadas.length, 0, 'sem confirmar não muda');
  m.reg.confirmar = true;
  await m.runA('await ligarSoTabletPelaConferencia()');
  assert.deepEqual(m.reg.chamadas.at(-1), {
    action: 'seguranca_salvar',
    exigeQr: true,
    exigeSelfie: true,
    soTablet: true,
  });
  assert.doesNotMatch(m.run('pageConferenciaPonto()'), /Hoje também dá para bater/);
  // responsável da filial não vê o aviso (não é ele quem decide)
  const r = montar({ papel: 'colaborador', perfil: 'resp' });
  vm.runInContext(ler('js/22-page-configuracoes.js'), r.ctx);
  r.run(
    "_filiais = [{ id: 'F1', nome: 'Filial', responsavel_perfil_id: 'resp', ativa: true }]; _confJaCarregou = true; _segurancaPontoCarregada = true;"
  );
  assert.doesNotMatch(r.run('pageConferenciaPonto()'), /Hoje também dá para bater/);
});

// ---------------- v0.144.1: câmera mais rápida ----------------
function comCamera() {
  const m = montar();
  const cam = { pedidos: 0, paradas: 0, timers: [] };
  const trilha = () => ({
    readyState: 'live',
    stop() {
      this.readyState = 'ended';
      cam.paradas++;
    },
  });
  m.ctx.navigator = {
    onLine: true,
    mediaDevices: {
      getUserMedia: async () => {
        cam.pedidos++;
        const t = trilha();
        return { getTracks: () => [t] };
      },
    },
  };
  m.ctx.setTimeout = (fn, ms) => (cam.timers.push({ fn, ms }), cam.timers.length);
  m.ctx.clearTimeout = () => {};
  m.ctx.setInterval = () => 0;
  m.ctx.clearInterval = () => {};
  const video = { srcObject: null, play: async () => {}, videoWidth: 640 };
  m.ctx.document.getElementById = (id) => (id === 'tab-video' ? video : null);
  m.run("state.colaboradores = [{ id: 'c1', nome: 'Ana', perfilId: 'p-ana' }]; _filiais = [];");
  return { m, cam, video };
}

test('câmera: começa a ligar quando a pessoa toca no nome (antes de escolher a marcação)', async () => {
  const { m, cam } = comCamera();
  m.run("escolherPessoaTablet('p-ana')");
  assert.equal(cam.pedidos, 1, 'já pediu a câmera');
  assert.equal(m.run('_tab.tela'), 'escolher', 'ainda escolhendo a marcação');
  await m.runA('await prepararCameraTablet()');
  assert.equal(cam.pedidos, 1, 'não pede duas vezes');
  // ao abrir a tela da câmera, usa a que já está ligada
  m.run("_tab.tela = 'camera'");
  await m.runA('await ligarCameraTablet()');
  assert.equal(cam.pedidos, 1);
});

test('câmera: fica pronta 2 minutos depois da batida (a próxima pessoa não espera) e então desliga', async () => {
  const { m, cam } = comCamera();
  await m.runA('await prepararCameraTablet()');
  m.run('pararCameraTablet()');
  assert.equal(cam.paradas, 0, 'não desligou na hora');
  const t = cam.timers.at(-1);
  assert.equal(t.ms, 2 * 60000);
  // a próxima pessoa dentro dos 2 minutos: usa a mesma câmera
  await m.runA('await prepararCameraTablet()');
  assert.equal(cam.pedidos, 1);
  // passaram os 2 minutos: desliga (luz apaga)
  m.run('pararCameraTablet()');
  cam.timers.at(-1).fn();
  assert.equal(cam.paradas, 1);
  assert.equal(m.run('cameraTabletViva()'), false);
  await m.runA('await prepararCameraTablet()');
  assert.equal(cam.pedidos, 2, 'depois de desligada, liga de novo quando precisar');
});

test('câmera: desliga na hora ao sair do modo tablet e quando a tela sai da frente', async () => {
  const { m, cam } = comCamera();
  await m.runA('await prepararCameraTablet()');
  m.run('desligarCameraTablet()');
  assert.equal(cam.paradas, 1);
  const t = ler('js/63-tablet-ponto.js');
  assert.match(t, /function sairDoModoTablet\(\) \{\s*desligarCameraTablet\(\);/);
  assert.match(t, /visibilitychange[\s\S]{0,80}if \(document\.hidden\) desligarCameraTablet\(\);/);
  assert.match(
    t,
    /_tabLaco = setInterval\(lerAgora, 450\);\s*lerAgora\(\);/,
    'a primeira leitura não espera o intervalo'
  );
});

test('0.144.4 sem exigência de enquadramento: basta achar o rosto (perto, longe ou de lado)', () => {
  const t = ler('js/63-tablet-ponto.js');
  assert.doesNotMatch(t, /avisoDeEnquadramento|Chegue um pouco mais perto|Afaste um pouco/);
  assert.match(t, /if \(rostos\.length > 1\) return \{ aviso: 'Só uma pessoa/);
});

test('0.144.5 Tirar foto: aparece logo, manda a foto com fotoAssim e mostra que o RH confere', async () => {
  const m = montar();
  Object.assign(m.ctx, { clearInterval: () => {}, clearTimeout: () => {}, setTimeout: () => 0 });
  assert.equal(m.run('TABLET_BOTAO_FOTO_MS'), 0);
  m.run(
    "_tab.pessoa = { perfilId: 'p1', nome: 'Ana' }; _tab.marcacao = 'entrada'; _tab.tela = 'camera'; _tab.botaoFoto = false;"
  );
  assert.doesNotMatch(m.run('renderTelaTablet()'), /id="tab-btn-foto"[^>]*hidden/);
  assert.match(m.run('renderTelaTablet()'), />Tirar foto</);
  m.run('_tab.botaoFoto = true;');
  assert.doesNotMatch(m.run('renderTelaTablet()'), /id="tab-btn-foto"[^>]*hidden/);
  // na tela de falha, com a foto guardada, registra com ela
  m.ctx.sb = {
    functions: {
      invoke: async (_n, { body }) => (
        m.reg.chamadas.push(plano(body)),
        {
          data: {
            registrado: true,
            pendente: true,
            registro: { tipo: 'entrada', registrado_em: '2026-12-22T11:00:00Z' },
            nome: 'Ana',
          },
        }
      ),
    },
  };
  m.run(
    "_tab.tela = 'falhou'; _tab.falha = 'nao_leu'; _tab.ultimaFoto = 'data:image/jpeg;base64,AAA'; _tab.ultimoDescritor = null;"
  );
  assert.match(m.run('renderTelaTablet()'), /Registrar com esta foto/);
  await m.runA('await baterComFotoAssim();');
  const c = m.reg.chamadas.at(-1);
  assert.equal(c.action, 'tablet_bater');
  assert.equal(c.fotoAssim, true);
  assert.equal(c.fotoBase64, 'data:image/jpeg;base64,AAA');
  assert.equal(m.run('_tab.tela'), 'resultado');
  assert.match(m.run('renderTelaTablet()'), /O RH vai conferir/);
  // fora de ordem não oferece (a marcação está errada, não o rosto)
  m.run("_tab.tela = 'falhou'; _tab.falha = 'fora_de_ordem'; _tab.esperado = 'saida';");
  assert.doesNotMatch(m.run('renderTelaTablet()'), /Registrar com esta foto/);
});

test('0.144.4 servidor: foto assim exige a foto, entra sempre pendente para o RH e não passa sem o tablet do RH', () => {
  const a = acao('tablet_bater');
  assert.match(a, /const fotoAssim = body\.fotoAssim === true && !confirmadoRh;/);
  assert.match(a, /if \(!foto && !confirmadoRh\) return jsonResponse/);
  assert.match(
    a,
    /conferencia_rosto: confirmadoRh \? 'aprovada' : fotoAssim && 'pendente' in decisao && decisao\.pendente \? 'pendente' : null/
  );
  assert.ok(a.indexOf('if (!esc)') < a.indexOf('fotoAssim'), 'só depois de conferir que o tablet é do Admin/RH/filial');
  assert.match(SERVIDOR, /function decidirFotoAssim[\s\S]{0,300}pendente: d\.status !== 'conferido'/);
});

test('0.144.3 prova de vida: guarda a melhor foto de frente e foto parada continua sem passar', () => {
  const m = montar();
  const passo = (e, l) => plano(m.run(`passoProvaDeVida(${JSON.stringify(e)}, ${JSON.stringify(l)})`));
  let p = passo(null, { descritor: ANA, foto: 'BORRADA', razao: 0.5, nota: 0.5 });
  p = passo(p.estado, { descritor: ANA, foto: 'NITIDA', razao: 0.51, nota: 0.9 });
  p = passo(p.estado, { descritor: ANA, foto: 'PIOR', razao: 0.49, nota: 0.6 });
  assert.equal(p.estado.frontal.foto, 'NITIDA');
  p = passo(p.estado, { descritor: ANA_VIRADA, foto: 'VIRADA', razao: 0.63 }); // 0,13: já conta como virou
  assert.equal(p.enviar.foto, 'NITIDA');
  let e = null;
  for (const razao of [0.5, 0.56, 0.44, 0.53, 0.47, 0.55, 0.45]) {
    const q = passo(e, { descritor: ANA, foto: 'FOTO', razao, nota: 0.8 });
    assert.equal(q.enviar, undefined, `foto parada com razão ${razao}`);
    e = q.estado;
  }
});

test('0.144.3 tela da câmera: passos 1 e 2, círculo com id e seta de virar', () => {
  const m = montar();
  m.run("_tab.pessoa = { perfilId: 'p', nome: 'Ana' }; _tab.marcacao = 'entrada'; _tab.tela = 'camera';");
  const h = m.run('renderTelaTablet()');
  assert.doesNotMatch(h, /tab-passos-vivo|Olhe para a câmera<\/span>/); // v0.144.6: sem os passos 1 e 2 na tela
  assert.match(h, /id="tab-oval"/);
  assert.match(h, /id="tab-seta-virar"/);
  assert.equal(m.run("classeDoCirculo('Agora vire o rosto devagar para o lado.')"), 'tab-oval-ok');
  assert.equal(m.run("classeDoCirculo('Chegue um pouco mais perto.')"), 'tab-oval-ajuste');
  assert.equal(m.run("classeDoCirculo('Está escuro: fique de frente para a luz.')"), 'tab-oval-ajuste');
});

test('0.144.5 erro do servidor: o tablet mostra o motivo verdadeiro (não "confira a internet")', async () => {
  const m = montar();
  Object.assign(m.ctx, { clearInterval: () => {}, clearTimeout: () => {}, setTimeout: () => 0 });
  const erroHttp = (corpo) => ({
    context: { json: async () => corpo },
    message: 'Edge Function returned a non-2xx status code',
  });
  m.ctx.sb = {
    functions: { invoke: async () => ({ data: null, error: erroHttp({ error: 'Esta pessoa não é da sua filial.' }) }) },
  };
  m.run("_tab.pessoa = { perfilId: 'p1', nome: 'Ana' }; _tab.marcacao = 'entrada'; _tab.tela = 'camera';");
  await m.runA("await enviarBatidaTablet({ descritor: null, foto: 'data:image/jpeg;base64,AAA' });");
  assert.equal(m.run('_tab.msg'), 'Esta pessoa não é da sua filial.');
  // sem_rosto (HTTP 400) continua na câmera pedindo para olhar
  m.ctx.sb = {
    functions: { invoke: async () => ({ data: null, error: erroHttp({ error: 'x', codigo: 'sem_rosto' }) }) },
  };
  m.run("_tab.tela = 'camera';");
  await m.runA("await enviarBatidaTablet({ descritor: null, foto: 'data:image/jpeg;base64,AAA' });");
  assert.equal(m.run('_tab.tela'), 'camera');
  assert.equal(m.run('_tab.msg'), 'Olhe para a câmera.');
});

test('0.144.5 PIN errado (HTTP 4xx) mostra o motivo do servidor', async () => {
  const m = montar();
  m.ctx.sb = {
    functions: {
      invoke: async () => ({
        data: null,
        error: { context: { json: async () => ({ error: 'PIN errado. Restam 2 tentativas.', codigo: 'pin_errado' }) } },
      }),
    },
  };
  const r = await m.runA('return await pinConfereNoServidor("1234");');
  assert.equal(r.erro, 'PIN errado. Restam 2 tentativas.');
});

test('0.144.7 uma batida por vez: tocar em Tirar foto durante um envio não manda outra', async () => {
  const m = montar();
  Object.assign(m.ctx, { clearInterval: () => {}, clearTimeout: () => {}, setTimeout: () => 0 });
  let soltar;
  const espera = new Promise((r) => (soltar = r));
  let chamadas = 0;
  m.ctx.sb = {
    functions: {
      invoke: async () => {
        chamadas++;
        await espera;
        return {
          data: { registrado: true, registro: { tipo: 'entrada', registrado_em: '2026-12-22T11:00:00Z' }, nome: 'Ana' },
        };
      },
    },
  };
  m.run(
    "_tab.pessoa = { perfilId: 'p1', nome: 'Ana' }; _tab.marcacao = 'entrada'; _tab.tela = 'falhou'; _tab.ultimaFoto = 'data:image/jpeg;base64,AAA';"
  );
  const primeira = m.runA("await enviarBatidaTablet({ descritor: null, foto: 'data:image/jpeg;base64,AAA' });");
  await m.runA('await baterComFotoAssim();');
  await m.runA("await enviarBatidaTablet({ descritor: null, foto: 'data:image/jpeg;base64,BBB' });");
  soltar();
  await primeira;
  assert.equal(chamadas, 1);
  assert.equal(m.run('_tab.tela'), 'resultado');
  assert.equal(m.run('_tab.enviando'), false);
});

test('0.144.9 sem pedir o giro: o primeiro rosto lido já é mandado; o servidor decide', () => {
  const m = montar();
  m.run('TABLET_PEDIR_GIRO = false;');
  const passo = (l) => plano(m.run(`passoProvaDeVida(null, ${JSON.stringify(l)})`));
  assert.equal(passo({ aviso: 'Só uma pessoa na frente da câmera, por favor.' }).enviar, undefined);
  assert.equal(passo(null).msg, 'Olhe para a câmera.');
  assert.equal(passo({ descritor: [1, 2], foto: 'F', nota: 0.45 }).enviar, undefined); // borrado: espera
  const p = passo({ descritor: [1, 2], foto: 'F', razao: 0.7, nota: 0.6 });
  assert.deepEqual(p.enviar, { descritor: [1, 2], foto: 'F' });
  assert.equal(ler('js/63-tablet-ponto.js').match(/let TABLET_PEDIR_GIRO = (\w+);/)[1], 'false');
});

test('0.144.9 servidor: Tirar foto com o rosto que confere entra direto; sem conferir vai para o RH', () => {
  const ini = SERVIDOR.indexOf('function decidirRosto(');
  const fim = SERVIDOR.indexOf('\n}\n', SERVIDOR.indexOf('function decidirFotoAssim(')) + 3;
  const nodeModule = require('node:module');
  if (typeof nodeModule.stripTypeScriptTypes !== 'function') return;
  const consts = (SERVIDOR.match(/const ROSTO_LIMIAR = [^;]+;/) || [''])[0];
  const ctx = vm.createContext({});
  vm.runInContext(nodeModule.stripTypeScriptTypes(consts.replace('const', 'var') + SERVIDOR.slice(ini, fim)), ctx);
  assert.equal(ctx.decidirFotoAssim(true, 0.3).pendente, false);
  assert.equal(ctx.decidirFotoAssim(true, 0.3).status, 'conferido');
  assert.equal(ctx.decidirFotoAssim(true, 0.9).pendente, true);
  assert.equal(ctx.decidirFotoAssim(false, null).pendente, true);
  assert.equal(ctx.decidirFotoAssim(true, null).pendente, true);
});

test('0.144.10 Tirar foto: foto e rosto do mesmo instante; na tela de erro vai só a foto', async () => {
  const m = montar();
  Object.assign(m.ctx, { clearInterval: () => {}, clearTimeout: () => {}, setTimeout: () => 0 });
  const enviados = [];
  m.ctx.sb = {
    functions: {
      invoke: async (_n, { body }) => {
        enviados.push(plano(body));
        return {
          data: { registrado: true, registro: { tipo: 'entrada', registrado_em: '2026-12-22T11:00:00Z' }, nome: 'Ana' },
        };
      },
    },
  };
  m.ctx.document = { getElementById: (id) => (id === 'tab-video' ? { videoWidth: 640 } : null) };
  m.ctx.lerRostoTablet = async () => ({ descritor: [9, 9], foto: 'data:image/jpeg;base64,AGORA' });
  m.run(
    "_tab.pessoa = { perfilId: 'p1', nome: 'Ana' }; _tab.marcacao = 'entrada'; _tab.tela = 'camera'; _tab.ultimoDescritor = [1, 1];"
  );
  await m.runA('await baterComFotoAssim();');
  assert.deepEqual(enviados[0].descritor, [9, 9]);
  assert.equal(enviados[0].fotoBase64, 'data:image/jpeg;base64,AGORA');
  // tela de erro: câmera desligada -> só a foto guardada, sem rosto antigo
  m.run(
    "_tab.tela = 'falhou'; _tab.falha = 'nao_leu'; _tab.ultimaFoto = 'data:image/jpeg;base64,ANTES'; _tab.ultimoDescritor = [1, 1];"
  );
  await m.runA('await baterComFotoAssim();');
  assert.equal(enviados[1].descritor, null);
  assert.equal(enviados[1].fotoAssim, true);
});

test('0.144.10 depois de "rosto não confere" o tempo de espera volta a contar', async () => {
  const m = montar();
  const timers = [];
  Object.assign(m.ctx, {
    clearInterval: () => {},
    clearTimeout: () => {},
    setTimeout: (f, ms) => (timers.push(ms), ms === 1200 && f(), 0),
  });
  m.ctx.sb = { functions: { invoke: async () => ({ data: { registrado: false, motivo: 'rosto_diferente' } }) } };
  m.run(
    "_tab.pessoa = { perfilId: 'p1', nome: 'Ana' }; _tab.marcacao = 'entrada'; _tab.tela = 'camera'; _tab.tentativas = 0;"
  );
  await m.runA("await enviarBatidaTablet({ descritor: [1], foto: 'data:image/jpeg;base64,A' });");
  assert.equal(m.run('_tab.tela'), 'camera');
  assert.ok(timers.includes(m.run('TABLET_ESPERA_ROSTO_MS')), 'rearmou a espera');
});
