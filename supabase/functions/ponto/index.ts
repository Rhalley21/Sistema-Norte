// =========================================================================
// NORTE — Edge Function "ponto"
// =========================================================================
// O que faz: é a ponte entre o projeto Supabase principal (onde mora o
// login e o resto do sistema) e o projeto Supabase SEPARADO que guarda só
// os registros de ponto (ver sql-ponto-db/01-schema.sql).
//
// Por que uma Edge Function, e não o navegador falando direto com o banco
// de ponto: o front-end só tem a sessão de login do projeto PRINCIPAL —
// ele não tem (e não deve ter) nenhuma chave do projeto de ponto. Esta
// função recebe o pedido já autenticado pelo projeto principal, confere
// aqui dentro (servidor) quem é a pessoa e a que empresa ela pertence, e
// só then usa a service_role key do projeto de ponto — que fica guardada
// como secret aqui, nunca exposta no navegador — pra gravar ou consultar.
//
// Ações aceitas no corpo da requisição (JSON): { action: "bater" | "hoje" | "semana", ... }
//   - "bater": registra a próxima batida (entrada/saída, decidido aqui no
//     servidor, olhando a última batida da pessoa — evita duas abas
//     batendo ao mesmo tempo e gerando duas entradas seguidas).
//   - "hoje": lista as batidas de HOJE da própria pessoa logada.
//   - "semana": lista as batidas da empresa inteira numa semana — só
//     libera se a pessoa logada for "owner" ou "rh" (mesma regra de quem
//     acessa Relatórios no sistema principal).
//
// Como implantar: veja as instruções no final deste arquivo.
// =========================================================================
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

// ---- QR rotativo: assina/valida um token curto baseado em janela de tempo.
// token = "janela.hmac". A janela troca a cada PONTO_QR_PERIODO_S segundos.
// O hmac prova que o token foi gerado por quem conhece o segredo da empresa
// (a Edge Function e o totem via Edge Function) — o funcionário não consegue
// forjar o código do próximo instante. Aceitamos algumas janelas anteriores
// pra tolerar o tempo entre exibir → escanear → enviar.
const PONTO_QR_PERIODO_S = 20;
const PONTO_QR_JANELAS_TOLERADAS = 3; // ~60s de validade efetiva

async function hmacHex(mensagem: string, segredo: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(segredo),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const assinatura = await crypto.subtle.sign('HMAC', key, enc.encode(mensagem));
  return [...new Uint8Array(assinatura)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

async function gerarTokenQr(empresaId: string, segredo: string): Promise<string> {
  const janela = Math.floor(Date.now() / 1000 / PONTO_QR_PERIODO_S);
  return `${janela}.${await hmacHex(`${empresaId}:${janela}`, segredo)}`;
}

async function validarTokenQr(token: string, empresaId: string, segredo: string): Promise<boolean> {
  if (!token || !token.includes('.')) return false;
  const [janelaStr, hmac] = token.split('.');
  const janela = parseInt(janelaStr, 10);
  if (isNaN(janela)) return false;
  const janelaAtual = Math.floor(Date.now() / 1000 / PONTO_QR_PERIODO_S);
  for (let k = 0; k < PONTO_QR_JANELAS_TOLERADAS; k++) {
    const j = janelaAtual - k;
    if (janela === j && hmac === (await hmacHex(`${empresaId}:${j}`, segredo))) return true;
  }
  return false;
}

// ---- Imagens enviadas (selfie, atestado) ----------------------------------
// BUG CORRIGIDO: a selfie e a foto do atestado aceitavam QUALQUER conteúdo, de qualquer
// tamanho, gravado como "image/jpeg". Pior: a regra "selfie obrigatória" só olhava se
// VEIO algum texto no campo — mandando lixo, o upload falhava em silêncio e a batida era
// registrada sem selfie. Agora a imagem é conferida pelos bytes reais (JPEG/PNG/WebP) e
// pelo tamanho; imagem inválida é recusada.
const TAMANHO_MAX_IMAGEM = 5 * 1024 * 1024;
function lerImagemBase64(entrada: unknown): { bytes: Uint8Array; mediaType: string; ext: string } | null {
  const base64 = String(entrada ?? '').split(',').pop() || '';
  if (!base64 || base64.length > Math.ceil((TAMANHO_MAX_IMAGEM * 4) / 3) + 8) return null;
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
  if (bytes.length > TAMANHO_MAX_IMAGEM) return null;
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { bytes, mediaType: 'image/jpeg', ext: 'jpg' };
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length > 8 && png.every((v, i) => bytes[i] === v)) return { bytes, mediaType: 'image/png', ext: 'png' };
  const riff = [0x52, 0x49, 0x46, 0x46];
  const webp = [0x57, 0x45, 0x42, 0x50];
  if (bytes.length > 12 && riff.every((v, i) => bytes[i] === v) && webp.every((v, i) => bytes[8 + i] === v)) {
    return { bytes, mediaType: 'image/webp', ext: 'webp' };
  }
  return null;
}
// ---- fim: imagens enviadas -------------------------------------------------

// ---- Fuso horário (Brasil) ------------------------------------------------
// BUG CORRIGIDO: as Edge Functions rodam em UTC, mas a jornada (08:00–17:00) e os
// "dias" do sistema são do horário de Brasília. Usar getHours()/slice(0,10) direto
// no horário da batida comparava 11:00 (UTC) com 08:00 (local) — o banco de horas
// perdia a tolerância e premiava quem chega cedo — e a batida depois das 21h caía
// no dia seguinte. O Brasil não tem horário de verão desde 2019: UTC−3 fixo.
const FUSO_MIN = -180;
// Dia civil no Brasil (AAAA-MM-DD) de um carimbo de data/hora.
function diaLocal(iso: string): string {
  return new Date(Date.parse(iso) + FUSO_MIN * 60000).toISOString().slice(0, 10);
}
// Minutos desde a meia-noite, no horário do Brasil.
function minutosDoDiaLocal(iso: string): number {
  const d = new Date(Date.parse(iso) + FUSO_MIN * 60000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}
// "Agora" deslocado pro Brasil: use SEMPRE os métodos getUTC* nele.
function agoraBrasil(agora: number = Date.now()): Date {
  return new Date(agora + FUSO_MIN * 60000);
}
// Instante (UTC) em que o relógio do Brasil marca hora:min no dia AAAA-MM-DD.
function localParaUtc(dia: string, hora: number, min = 0): Date {
  const [a, m, d] = dia.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d, hora, min) - FUSO_MIN * 60000);
}
// ---- Jornada do dia (cópia FIEL de js/61-jornada-dia.js; um teste confere que as duas dão o mesmo resultado) ----
type JornadaDia = { trabalha: boolean; motivo: string; entrada?: string; saida?: string; almocoInicio?: string; almocoFim?: string; toleranciaMin: number; nomeFeriado?: string; motivoFolga?: string; emRota?: boolean; obsRota?: string };
type EscalaPonto = { feriados?: { data: string; nome?: string }[]; folgas?: { data: string; perfilId?: string; motivo?: string }[]; rotas?: { perfilId?: string; inicio: string; fim: string; obs?: string }[] } | null | undefined;
function diaDaSemanaISO(diaISO: string): number {
  const [a, m, d] = String(diaISO).slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d)).getUTCDay();
}
function rotaDoDia(escala: EscalaPonto, diaISO: string, perfilId: string | null) {
  const dia = String(diaISO).slice(0, 10);
  return ((escala && escala.rotas) || []).find((r) => r && perfilId && r.perfilId === perfilId && r.inicio <= dia && dia <= r.fim) || null;
}
// deno-lint-ignore no-explicit-any
function jornadaDoDia(jornada: any, diaISO: string, escala: EscalaPonto, perfilId: string | null): JornadaDia | null {
  const jd = jornadaDoDiaBase(jornada, diaISO, escala, perfilId);
  if (!jd) return jd;
  const rota = rotaDoDia(escala, diaISO, perfilId);
  return rota ? { ...jd, emRota: true, obsRota: rota.obs || '' } : jd;
}
// deno-lint-ignore no-explicit-any
function jornadaDoDiaBase(jornada: any, diaISO: string, escala: EscalaPonto, perfilId: string | null): JornadaDia | null {
  if (!jornada) return null;
  const dia = String(diaISO).slice(0, 10);
  const tol = Number(jornada.toleranciaMin) || 0;
  const folgaDo = (motivo: string, extra: Record<string, string> = {}): JornadaDia => ({ trabalha: false, motivo, toleranciaMin: tol, ...extra });
  const feriado = ((escala && escala.feriados) || []).find((f) => f && f.data === dia);
  if (feriado) return folgaDo('feriado', { nomeFeriado: feriado.nome || 'Feriado' });
  const folga = ((escala && escala.folgas) || []).find((f) => f && f.data === dia && perfilId && f.perfilId === perfilId);
  if (folga) return folgaDo('folga', { motivoFolga: folga.motivo || '' });
  if (jornada.semana && typeof jornada.semana === 'object') {
    const doDia = jornada.semana[String(diaDaSemanaISO(dia))];
    if (!doDia || !doDia.entrada || !doDia.saida) return folgaDo('descanso');
    return { trabalha: true, motivo: 'normal', entrada: doDia.entrada, saida: doDia.saida, almocoInicio: doDia.almocoInicio || '', almocoFim: doDia.almocoFim || '', toleranciaMin: tol };
  }
  return { trabalha: true, motivo: 'normal', entrada: jornada.entrada, saida: jornada.saida, almocoInicio: jornada.almocoInicio || '', almocoFim: jornada.almocoFim || '', toleranciaMin: tol };
}
// Minutos entre cada entrada e a saída seguinte (o tempo bruto trabalhado no dia).
function minutosTrabalhadosNoDia(regs: { tipo: string; registrado_em: string }[]): number {
  let total = 0;
  let aberta: number | null = null;
  for (const r of regs) {
    if (r.tipo === 'entrada') aberta = Date.parse(r.registrado_em);
    else if (r.tipo === 'saida' && aberta !== null) {
      total += Math.max(0, (Date.parse(r.registrado_em) - aberta) / 60000);
      aberta = null;
    }
  }
  return Math.round(total);
}
// ---- fim: jornada do dia ----

// Saldo do banco de horas (minutos, + ou −): por dia, atraso na 1ª entrada e hora extra na última saída, ambos depois
// da tolerância, contra o horário DAQUELE dia (sábado com horário próprio). Em dia que a pessoa não trabalha (descanso,
// folga ou feriado) não existe atraso e tudo o que ela trabalhou conta como hora extra. Dia abonado não entra.
// Tudo no horário do Brasil (ver o bloco de fuso acima).
function calcularSaldoBancoHoras(
  registros: { tipo: string; registrado_em: string }[],
  // deno-lint-ignore no-explicit-any
  jornada: any,
  diasAbonados: Set<string>,
  escala: EscalaPonto = null,
  perfilId: string | null = null
): number {
  const porDia: Record<string, { tipo: string; registrado_em: string }[]> = {};
  registros.forEach((r) => {
    const dia = diaLocal(r.registrado_em);
    (porDia[dia] = porDia[dia] || []).push(r);
  });
  const horarioParaMinutos = (h: string) => {
    const [a, b] = h.split(':').map(Number);
    return a * 60 + b;
  };
  let saldoMin = 0;
  Object.entries(porDia).forEach(([dia, regs]) => {
    if (diasAbonados.has(dia)) return; // dia abonado não entra no saldo
    const jd = jornadaDoDia(jornada, dia, escala, perfilId);
    if (!jd) return;
    if (!jd.trabalha) {
      saldoMin += minutosTrabalhadosNoDia(regs);
      return;
    }
    const tol = jd.toleranciaMin || 0;
    const entradas = regs.filter((r) => r.tipo === 'entrada');
    const saidas = regs.filter((r) => r.tipo === 'saida');
    const primeira = entradas[0];
    const ultima = saidas[saidas.length - 1];
    let atraso = 0;
    if (primeira && jd.entrada) {
      atraso = Math.max(0, minutosDoDiaLocal(primeira.registrado_em) - horarioParaMinutos(jd.entrada) - tol);
    }
    let extra = 0;
    if (ultima && jd.saida) {
      extra = Math.max(0, minutosDoDiaLocal(ultima.registrado_em) - horarioParaMinutos(jd.saida) - tol);
    }
    saldoMin += extra - atraso;
  });
  return Math.round(saldoMin);
}
// Texto digitado por usuários (ex.: nome no cadastro) que vai pro HTML de um e-mail.
function escaparHtml(t: unknown): string {
  return String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
// ---- fim: fuso horário -----------------------------------------------------

// ---- Rosto (conferência 1:1 no tablet) --------------------------------------------
// O tablet calcula o "código" do rosto (128 números, face-api) e manda para cá; a comparação com o rosto guardado é
// feita AQUI, no servidor, e o rosto guardado nunca sai daqui. Distância menor = mais parecido.
const ROSTO_LIMIAR = 0.5; // até aqui é a mesma pessoa (o padrão da biblioteca é 0,6; usamos um valor mais rígido)
const ROSTO_LIMIAR_CADASTRO_IGUAL = 0.45; // abaixo disso, o rosto "novo" é o de outra pessoa já cadastrada
const ROSTO_CONSISTENCIA_CADASTRO = 0.55; // as fotos do cadastro têm de ser da mesma pessoa entre si
const ROSTO_TERMO_VERSAO = '2026-12-v1';
function descritorValido(d: unknown): d is number[] {
  return Array.isArray(d) && d.length === 128 && d.every((x) => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) < 2);
}
function distanciaRosto(a: number[], b: number[]): number {
  let soma = 0;
  for (let i = 0; i < a.length; i++) soma += (a[i] - b[i]) ** 2;
  return Math.sqrt(soma);
}
function menorDistancia(vivo: number[], guardados: number[][]): number {
  return guardados.reduce((m, g) => Math.min(m, distanciaRosto(vivo, g)), Infinity);
}
// O que fazer com a batida do tablet. Rosto diferente ou sem cadastro NÃO registra. "confirmadoRh" = o RH, presente
// no tablet, digitou o PIN e confirmou a batida: registra sem a conferência do rosto, já marcada como conferida pelo RH.
function decidirRosto(temCadastro: boolean, distancia: number | null, confirmadoRh: boolean) {
  if (confirmadoRh) return { registrar: true, status: temCadastro ? 'nao_conferido' : 'sem_cadastro', motivo: 'confirmado_rh' };
  if (!temCadastro) return { registrar: false, status: 'sem_cadastro', motivo: 'sem_cadastro' };
  if (distancia !== null && distancia <= ROSTO_LIMIAR) return { registrar: true, status: 'conferido', motivo: 'rosto_conferido' };
  return { registrar: false, status: 'nao_conferido', motivo: 'rosto_diferente' };
}
// v0.144.4: "Tirar a foto assim" — a pessoa não conseguiu a leitura do rosto no tablet. A foto é obrigatória e a batida
// entra sempre como "a conferir" (pendente), para o RH olhar a foto e aprovar ou recusar. O status diz o que se sabe do
// rosto: conferido (o rosto bateu, mas sem a prova de vida), não conferido ou sem cadastro.
function decidirFotoAssim(temCadastro: boolean, distancia: number | null) {
  const d = decidirRosto(temCadastro, distancia, false);
  // v0.144.9: se o rosto da foto confere com o cadastro, entra direto; senão vai para o RH conferir
  return { registrar: true, status: d.status, motivo: 'foto_assim', pendente: d.status !== 'conferido' };
}
// v0.144.5: o RH lança uma batida que a pessoa não conseguiu bater (ex.: o tablet falhou e ela chegou às 8h). Fica
// marcada como "lançada pelo RH" (origem 'rh', com quem lançou), nunca muda nem apaga uma batida que já existe.
// deno-lint-ignore no-explicit-any
function conferirBatidaRh(b: any, agoraMs: number): { erro: string } | { dia: string; hora: number; min: number; tipo: string; motivo: string } {
  if (!b || typeof b !== 'object') return { erro: 'Pedido inválido.' };
  if (typeof b.dataRef !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(b.dataRef)) return { erro: 'Escolha o dia da batida.' };
  if (typeof b.hora !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(b.hora)) return { erro: 'Escolha o horário da batida (ex.: 08:00).' };
  const tipo = typeof b.marcacao === 'string' ? MARCACOES_TABLET[b.marcacao] : undefined;
  if (!tipo) return { erro: 'Escolha a marcação: entrada, saída para o almoço, volta do almoço ou saída.' };
  const motivo = typeof b.motivo === 'string' ? b.motivo.trim() : '';
  if (motivo.length < 3) return { erro: 'Escreva o motivo (ex.: o tablet não leu o rosto).' };
  const [hora, min] = b.hora.split(':').map(Number);
  const quando = localParaUtc(b.dataRef, hora, min).getTime();
  if (Number.isNaN(quando)) return { erro: 'Dia inválido.' };
  if (quando > agoraMs + 60000) return { erro: 'Não dá para lançar uma batida no futuro.' };
  if (quando < agoraMs - 62 * 86400000) return { erro: 'Só dá para lançar batidas dos últimos 2 meses.' };
  return { dia: b.dataRef, hora, min, tipo, motivo: motivo.slice(0, 300) };
}
// v0.144.8: onde a batida lançada pelo RH cairia no dia da pessoa. Recusa se já existe uma do mesmo tipo a até 5 min
// (já foi lançada ou a pessoa bateu) ou se ficaria duas entradas ou duas saídas seguidas.
function problemaNaOrdemDaBatidaRh(doDia: { tipo: string; registrado_em: string }[], tipo: string, quandoMs: number): { codigo: string; msg: string } | null {
  const hora = (iso: string) => {
    const m = minutosDoDiaLocal(iso);
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  };
  const nome = tipo === 'entrada' ? 'entrada' : 'saída';
  if (doDia.some((r) => r.tipo === tipo && Math.abs(Date.parse(r.registrado_em) - quandoMs) <= 5 * 60000))
    return { codigo: 'ja_existe', msg: `já tem uma batida de ${nome} perto desse horário.` };
  const antes = doDia.filter((r) => Date.parse(r.registrado_em) < quandoMs);
  const depois = doDia.filter((r) => Date.parse(r.registrado_em) >= quandoMs);
  const anterior = antes[antes.length - 1];
  const seguinte = depois[0];
  if (anterior && anterior.tipo === tipo)
    return { codigo: 'fora_de_ordem', msg: `já tem uma ${nome} às ${hora(anterior.registrado_em)} antes desse horário.` };
  if (!anterior && tipo === 'saida') return { codigo: 'fora_de_ordem', msg: 'não tem entrada antes desse horário. Lance a entrada primeiro.' };
  if (seguinte && seguinte.tipo === tipo)
    return { codigo: 'fora_de_ordem', msg: `já tem uma ${nome} às ${hora(seguinte.registrado_em)} depois desse horário.` };
  return null;
}
// As 4 opções do tablet. No banco continua "entrada"/"saida" (o resto do sistema conta assim): saída para o almoço
// é uma saída e a volta do almoço é uma entrada.
// O tablet (filial ou matriz = null) e a pessoa (filial ativa dela ou matriz = null) têm de ser o mesmo lugar.
function mesmaFilialDoTablet(doTablet: string | null, daPessoa: string | null): boolean {
  return (doTablet || null) === (daPessoa || null);
}
// ---- Batida guardada no tablet sem internet (v0.143.0) ----
// O tablet guarda a batida (rosto + foto + hora do aparelho) e envia quando a internet volta. A hora é corrigida pelo
// relógio do servidor: no envio o tablet manda também a hora do aparelho NAQUELE momento; a diferença entre as duas é o
// erro do relógio do tablet, descontado da hora da batida. Assim um tablet com o relógio errado não muda a hora.
const OFFLINE_MAX_DIAS = 31; // batida guardada há mais tempo do que isso não entra sozinha
const OFFLINE_CONFERIR_HORAS = 48; // guardada há mais de 48h, ou com o relógio muito errado: vai para a conferência do RH
const OFFLINE_DESVIO_CONFERIR_SEG = 600;
type BatidaSemInternet = { idLocal: string; horarioIso: string; desvioSeg: number; atrasoHoras: number };
function conferirBatidaSemInternet(off: unknown, agoraMs: number): BatidaSemInternet | { erro: string; codigo: string } {
  const o = (off || {}) as Record<string, unknown>;
  const idLocal = typeof o.idLocal === 'string' ? o.idLocal : '';
  if (!/^[A-Za-z0-9-]{8,64}$/.test(idLocal)) return { erro: 'Batida guardada sem identificação.', codigo: 'offline_invalida' };
  const horario = typeof o.horario === 'string' ? Date.parse(o.horario) : NaN;
  const agoraDispositivo = typeof o.agoraDispositivo === 'string' ? Date.parse(o.agoraDispositivo) : NaN;
  if (!Number.isFinite(horario) || !Number.isFinite(agoraDispositivo)) return { erro: 'Batida guardada com a hora inválida.', codigo: 'offline_invalida' };
  if (horario > agoraDispositivo + 60000) return { erro: 'Batida guardada com a hora depois do envio.', codigo: 'offline_invalida' };
  const desvioMs = agoraMs - agoraDispositivo;
  const real = horario + desvioMs;
  const atrasoHoras = (agoraMs - real) / 3600000;
  if (atrasoHoras > OFFLINE_MAX_DIAS * 24)
    return { erro: `Batida guardada há mais de ${OFFLINE_MAX_DIAS} dias: lance pelo RH como justificativa.`, codigo: 'offline_antiga' };
  return { idLocal, horarioIso: new Date(real).toISOString(), desvioSeg: Math.round(desvioMs / 1000), atrasoHoras };
}
// O que fazer com a batida guardada. Diferente do tablet com internet, a pessoa já foi embora e não pode tentar de novo:
// em vez de recusar, o que não conferiu (rosto, ordem, relógio, atraso) entra como "pendente" para o RH aprovar ou recusar.
function decidirBatidaSemInternet(
  temCadastro: boolean,
  distancia: number | null,
  foraDeOrdem: boolean,
  b: { desvioSeg: number; atrasoHoras: number }
): { status: string; pendente: boolean } {
  const d = decidirRosto(temCadastro, distancia, false);
  const pendente =
    !d.registrar || foraDeOrdem || b.atrasoHoras > OFFLINE_CONFERIR_HORAS || Math.abs(b.desvioSeg) > OFFLINE_DESVIO_CONFERIR_SEG;
  return { status: d.status, pendente };
}
const MARCACOES_TABLET: Record<string, string> = { entrada: 'entrada', saida_almoco: 'saida', volta_almoco: 'entrada', saida: 'saida' };
// Pelas batidas de HOJE: nenhuma ou um número par -> a próxima é uma entrada; ímpar -> uma saída.
function tipoEsperadoHoje(qtdHoje: number): string {
  return qtdHoje % 2 === 0 ? 'entrada' : 'saida';
}
// Cadastro: 3 a 5 amostras válidas e da mesma pessoa entre si.
function conferirAmostrasCadastro(amostras: unknown): string | null {
  if (!Array.isArray(amostras) || amostras.length < 3 || amostras.length > 5) return 'Envie de 3 a 5 fotos do rosto.';
  if (!amostras.every(descritorValido)) return 'Uma das fotos não tem um rosto válido. Tire de novo.';
  for (let i = 0; i < amostras.length; i++)
    for (let j = i + 1; j < amostras.length; j++)
      if (distanciaRosto(amostras[i] as number[], amostras[j] as number[]) > ROSTO_CONSISTENCIA_CADASTRO)
        return 'As fotos parecem de pessoas diferentes. Faça o cadastro de novo, só com a pessoa na frente da câmera.';
  return null;
}
// PIN do tablet (um por empresa, sql/51). 4 a 8 números, sem sequências óbvias. Guardado como PBKDF2 com sal.
const PIN_TENTATIVAS = 5;
const PIN_BLOQUEIO_MIN = 5;
function problemaNoPinTablet(pin: unknown): string | null {
  if (typeof pin !== 'string' || !/^\d{4,8}$/.test(pin)) return 'O PIN precisa ter de 4 a 8 números.';
  if (/^(\d)\1+$/.test(pin)) return 'Não use o mesmo número repetido (ex.: 1111).';
  const d = pin.split('').map(Number);
  const passo = d[1] - d[0];
  if (Math.abs(passo) === 1 && d.every((x, i) => i === 0 || x - d[i - 1] === passo)) return 'Não use números em sequência (ex.: 1234 ou 4321).';
  return null;
}
async function resumoDoPin(pin: string, salt: string): Promise<string> {
  const chave = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 100000 }, chave, 256);
  return Array.from(new Uint8Array(bits))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
function iguaisSemPressa(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let dif = 0;
  for (let i = 0; i < a.length; i++) dif |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return dif === 0;
}
// Justificativa lançada pelo RH: confere os campos. Devolve a mensagem do problema ou null.
const TIPOS_JUSTIFICATIVA = ['falta', 'atraso_saida', 'ajuste_ponto', 'atestado'];
function problemaNaJustificativaRh(b: Record<string, unknown>): string | null {
  if (typeof b.perfilId !== 'string' || !/^[0-9a-f-]{36}$/i.test(b.perfilId)) return 'Escolha o colaborador.';
  if (typeof b.tipo !== 'string' || !TIPOS_JUSTIFICATIVA.includes(b.tipo)) return 'Escolha o tipo da justificativa.';
  if (typeof b.dataRef !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(b.dataRef) || Number.isNaN(Date.parse(`${b.dataRef}T12:00:00Z`))) return 'Escolha a data.';
  if (typeof b.motivo !== 'string' || !b.motivo.trim()) return 'Escreva o motivo.';
  const qtd = Number(b.qtdDias ?? 1);
  if (!Number.isInteger(qtd) || qtd < 1 || qtd > 31) return 'A quantidade de dias vai de 1 a 31.';
  if (b.tipo === 'ajuste_ponto' && b.horaAjuste && !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(b.horaAjuste))) return 'Horário do ajuste inválido (use HH:MM).';
  if (b.decisao !== undefined && !['aceitar', 'recusar', 'depois'].includes(String(b.decisao))) return 'Decisão inválida.';
  return null;
}
// ---- fim: rosto ------------------------------------------------------------------

// ---- Escalonamento de justificativas ---------------------------------------------
// Justificativa parada esperando decisão há N dias sobe pra quem pode decidir (o
// substituto do gestor e o RH). ANTES isso só rodava quando alguém abria a tela de
// conferência — justamente se o aprovador estivesse sumido, nada subia. Agora a mesma
// regra também roda sozinha, todo dia, pela rotina agendada (ação "rotina_escalonamento").
const LIMITE_DIAS_ESCALONA = 3;
const MS_POR_DIA = 24 * 60 * 60 * 1000;

function avaliarEscalonamento(j: { status: string; criado_em: string }, agora: number): { dias: number; escalonar: boolean } {
  const dias = Math.floor((agora - new Date(j.criado_em).getTime()) / MS_POR_DIA);
  return { dias, escalonar: j.status === 'pendente' && dias >= LIMITE_DIAS_ESCALONA };
}

// Marca como escalonada e avisa por e-mail. Melhor esforço: se o e-mail falhar, a marcação
// já foi feita e a tela mostra o atraso de qualquer forma.
// deno-lint-ignore no-explicit-any
async function escalarJustificativa(ponto: any, principalAdmin: any, empresaId: string, colaboradores: any[], nomePorId: Record<string, string>, j: { id: string; perfil_id: string }, diasPendente: number) {
  await ponto.from('justificativas_ponto').update({ escalonado: true, escalonado_em: new Date().toISOString() }).eq('id', j.id);
  try {
    const colaborador = colaboradores.find((c: { perfilId: string }) => c.perfilId === j.perfil_id);
    const gestorId = colaborador?.gestorPerfilId;
    let destinatarios: string[] = [];
    if (gestorId) {
      const { data: gestorPerfil } = await principalAdmin
        .from('perfis')
        .select('email, substituto_perfil_id')
        .eq('id', gestorId)
        .maybeSingle();
      if (gestorPerfil?.substituto_perfil_id) {
        const { data: substitutoPerfil } = await principalAdmin
          .from('perfis')
          .select('email')
          .eq('id', gestorPerfil.substituto_perfil_id)
          .maybeSingle();
        if (substitutoPerfil?.email) destinatarios.push(substitutoPerfil.email);
      }
    }
    const { data: rhPerfis } = await principalAdmin
      .from('perfis')
      .select('email')
      .eq('empresa_id', empresaId)
      .in('papel', ['rh', 'owner']);
    (rhPerfis || []).forEach((p: { email: string | null }) => {
      if (p.email && !destinatarios.includes(p.email)) destinatarios.push(p.email);
    });
    if (destinatarios.length) {
      await Promise.all(
        destinatarios.map((email) =>
          fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/enviar-email`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}` },
            body: JSON.stringify({
              destinatario: email,
              assunto: `Justificativa parada há ${diasPendente} dias — ${nomePorId[j.perfil_id] || 'colaborador'}`,
              corpoHtml: `<p>Uma justificativa de <b>${escaparHtml(nomePorId[j.perfil_id] || 'um colaborador')}</b> está aguardando decisão há ${diasPendente} dias sem resposta do aprovador original.</p><p>Acesse a Conferência de Ponto para decidir.</p>`,
            }),
          }).catch(() => {})
        )
      );
    }
  } catch (e) {
    console.error('Falha ao notificar escalonamento', e);
  }
}
// ---- fim: escalonamento ----------------------------------------------------------

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    const PONTO_SUPABASE_URL = Deno.env.get('PONTO_SUPABASE_URL');
    const PONTO_SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('PONTO_SUPABASE_SERVICE_ROLE_KEY');
    if (!PONTO_SUPABASE_URL || !PONTO_SUPABASE_SERVICE_ROLE_KEY) {
      return jsonResponse(
        { error: 'PONTO_SUPABASE_URL / PONTO_SUPABASE_SERVICE_ROLE_KEY não configuradas nos secrets desta função.' },
        500
      );
    }

    // ---- Ação INTERNA da rotina agendada: só com a chave de serviço (nunca por usuário) ----
    const corpoPrevio = await req.clone().json().catch(() => ({}));
    if (corpoPrevio?.action === 'rotina_escalonamento') {
      const chaveServico = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
      const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
      let diferenca = token.length ^ chaveServico.length;
      for (let i = 0; i < Math.min(token.length, chaveServico.length); i++) diferenca |= token.charCodeAt(i) ^ chaveServico.charCodeAt(i);
      if (!chaveServico || diferenca !== 0) return jsonResponse({ error: 'Não autorizado.' }, 401);

      const pontoRotina = createClient(PONTO_SUPABASE_URL, PONTO_SUPABASE_SERVICE_ROLE_KEY);
      const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
      const limite = new Date(Date.now() - LIMITE_DIAS_ESCALONA * MS_POR_DIA).toISOString();
      const { data: pendentes, error: erroPend } = await pontoRotina
        .from('justificativas_ponto')
        .select('id, empresa_id, perfil_id, status, criado_em, escalonado')
        .eq('status', 'pendente')
        .eq('escalonado', false)
        .lte('criado_em', limite)
        .limit(500);
      if (erroPend) return jsonResponse({ error: erroPend.message }, 500);

      const porEmpresa = new Map<string, { id: string; perfil_id: string; status: string; criado_em: string }[]>();
      for (const j of pendentes || []) (porEmpresa.get(j.empresa_id) || porEmpresa.set(j.empresa_id, []).get(j.empresa_id)!).push(j);

      let escalonadas = 0;
      for (const [empresaId, lista] of porEmpresa) {
        // Empresa suspensa ou com teste vencido não recebe e-mail automático.
        const { data: emp } = await admin.from('empresas').select('acesso_suspenso, trial_ate, is_pagante').eq('id', empresaId).maybeSingle();
        if (!emp || emp.acesso_suspenso || (emp.trial_ate && !emp.is_pagante && new Date(emp.trial_ate).getTime() < Date.now())) continue;
        const { data: dadosRow } = await admin.from('dados_sistema').select('colaboradores:payload->colaboradores').eq('empresa_id', empresaId).maybeSingle();
        const colaboradores = (dadosRow?.colaboradores as unknown[]) || [];
        const { data: perfis } = await admin.from('perfis').select('id, nome').in('id', [...new Set(lista.map((j) => j.perfil_id))]);
        const nomePorId = Object.fromEntries((perfis || []).map((p: { id: string; nome: string }) => [p.id, p.nome]));
        for (const j of lista) {
          const { dias, escalonar } = avaliarEscalonamento(j, Date.now());
          if (!escalonar) continue;
          await escalarJustificativa(pontoRotina, admin, empresaId, colaboradores, nomePorId, j, dias);
          escalonadas++;
        }
      }
      return jsonResponse({ ok: true, escalonadas, empresas: porEmpresa.size });
    }

    // Cliente do projeto PRINCIPAL, autenticado com o mesmo token de quem
    // chamou (o supabase-js do front-end já reenvia o Authorization da
    // sessão atual automaticamente em toda chamada a functions.invoke).
    // v0.144.0: o tablet chama "ping" a cada poucos minutos para a função não "dormir" (acordar custa 1–2 segundos
    // na próxima batida). Responde na hora, sem tocar no banco.
    {
      const espiar = await req
        .clone()
        .json()
        .catch(() => ({}));
      if (espiar && espiar.action === 'ping') return jsonResponse({ ok: true });
    }

    const authHeader = req.headers.get('Authorization') || '';
    const principal = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: authHeader } },
    });
    const {
      data: { user },
      error: erroAuth,
    } = await principal.auth.getUser();
    if (erroAuth || !user) return jsonResponse({ error: 'Sessão inválida ou expirada.' }, 401);

    const { data: perfil, error: erroPerfil } = await principal
      .from('perfis')
      .select('id, empresa_id, papel')
      .eq('id', user.id)
      .single();
    if (erroPerfil || !perfil) return jsonResponse({ error: 'Perfil não encontrado.' }, 403);

    // Cliente do projeto de PONTO — service_role, só usado aqui dentro do
    // servidor, nunca chega no navegador.
    const ponto = createClient(PONTO_SUPABASE_URL, PONTO_SUPABASE_SERVICE_ROLE_KEY);

    // Cliente ADMIN do projeto principal (service_role) — necessário pra ler a
    // tabela empresa_ponto_seguranca, que o navegador não pode enxergar.
    const principalAdmin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

    // so_tablet vem do sql/50; se ainda não rodou, a leitura volta ao formato antigo (e so_tablet fica desligado).
    let _temSoTablet = true;
    async function segurancaDaEmpresa(): Promise<{ qr_secret: string; exige_qr: boolean; exige_selfie: boolean; so_tablet?: boolean } | null> {
      let { data, error } = await principalAdmin
        .from('empresa_ponto_seguranca')
        .select('qr_secret, exige_qr, exige_selfie, so_tablet')
        .eq('empresa_id', perfil.empresa_id)
        .maybeSingle();
      if (error) {
        _temSoTablet = false;
        ({ data } = await principalAdmin
          .from('empresa_ponto_seguranca')
          .select('qr_secret, exige_qr, exige_selfie')
          .eq('empresa_id', perfil.empresa_id)
          .maybeSingle());
      }
      if (data) return data;
      // Primeira vez: cria a linha (com segredo aleatório) e devolve.
      const { data: nova } = await principalAdmin
        .from('empresa_ponto_seguranca')
        .insert({ empresa_id: perfil.empresa_id })
        .select('qr_secret, exige_qr, exige_selfie')
        .single();
      return nova;
    }

    const body = await req.json().catch(() => ({}));
    const action = body.action;

    // ---- Escopo de quem chama (filiais, sql/52) ----
    // Administrador/RH: a empresa toda. Responsável de filial: só as pessoas da filial dele. Outros: nada.
    type Escopo = { tudo: boolean; filialId: string | null; membros: Set<string> };
    let _escopo: Escopo | null | undefined;
    // v0.144.0: lê só a lista de pessoas do documento da empresa (antes vinha o documento inteiro, com tudo do
    // sistema, a cada batida). Uma vez por pedido.
    // deno-lint-ignore no-explicit-any
    let _colabsDoc: Promise<any[]> | null = null;
    // deno-lint-ignore no-explicit-any
    function colaboradoresDaEmpresa(): Promise<any[]> {
      if (!_colabsDoc)
        _colabsDoc = principalAdmin
          .from('dados_sistema')
          .select('colaboradores:payload->colaboradores')
          .eq('empresa_id', perfil.empresa_id)
          .maybeSingle()
          // deno-lint-ignore no-explicit-any
          .then(({ data }: { data: any }) => (Array.isArray(data?.colaboradores) ? data.colaboradores : []));
      return _colabsDoc;
    }
    async function membrosDaFilial(filialId: string): Promise<Set<string>> {
      // deno-lint-ignore no-explicit-any
      const colabs: any[] = await colaboradoresDaEmpresa();
      return new Set(colabs.filter((c) => c && c.filialId === filialId && c.perfilId && !c.inativo).map((c) => String(c.perfilId)));
    }
    async function escopoPonto(): Promise<Escopo | null> {
      if (_escopo !== undefined) return _escopo;
      if (perfil.papel === 'owner' || perfil.papel === 'rh') return (_escopo = { tudo: true, filialId: null, membros: new Set() });
      const { data: fil, error } = await principalAdmin
        .from('filiais')
        .select('id')
        .eq('empresa_id', perfil.empresa_id)
        .eq('responsavel_perfil_id', perfil.id)
        .eq('ativa', true)
        .limit(1)
        .maybeSingle();
      if (error || !fil) return (_escopo = null);
      return (_escopo = { tudo: false, filialId: fil.id, membros: await membrosDaFilial(fil.id) });
    }
    // De qual filial ATIVA a pessoa é (null = matriz). Sem a tabela de filiais (SQL 52), todo mundo é da matriz.
    async function filialAtivaDaPessoa(perfilId: string): Promise<string | null> {
      // deno-lint-ignore no-explicit-any
      const colab = ((await colaboradoresDaEmpresa()) as any[]).find((c) => c && String(c.perfilId) === perfilId && !c.inativo);
      const id = colab && typeof colab.filialId === 'string' ? colab.filialId : null;
      if (!id) return null;
      const { data, error } = await principalAdmin.from('filiais').select('id').eq('id', id).eq('empresa_id', perfil.empresa_id).eq('ativa', true).maybeSingle();
      return !error && data ? data.id : null;
    }
    const podeCuidarDe = (esc: Escopo | null, perfilId: string) => !!esc && (esc.tudo || esc.membros.has(perfilId));
    // De qual filial é o tablet deste pedido: o responsável só usa a dele; Administrador/RH escolhem (ou a matriz).
    async function filialDoPedido(esc: Escopo): Promise<string | null | 'invalida'> {
      if (!esc.tudo) return esc.filialId;
      if (typeof body.filialId !== 'string' || !body.filialId) return null;
      const { data } = await principalAdmin.from('filiais').select('id').eq('id', body.filialId).eq('empresa_id', perfil.empresa_id).maybeSingle();
      return data ? data.id : 'invalida';
    }

    // ---- PIN do tablet: da empresa (sql/51) ou da filial (sql/52) ----
    type LinhaPin = { hash: string | null; salt: string | null; definidoEm: string | null; falhas: number; bloqueadoAte: string | null };
    async function lerPin(filialId: string | null): Promise<LinhaPin | 'falta_sql'> {
      if (filialId) {
        const { data, error } = await principalAdmin
          .from('filiais_pin')
          .select('pin_hash, pin_salt, definido_em, falhas, bloqueado_ate')
          .eq('filial_id', filialId)
          .maybeSingle();
        if (error) return 'falta_sql';
        return { hash: data?.pin_hash || null, salt: data?.pin_salt || null, definidoEm: data?.definido_em || null, falhas: data?.falhas || 0, bloqueadoAte: data?.bloqueado_ate || null };
      }
      await segurancaDaEmpresa(); // garante que a linha existe
      const { data, error } = await principalAdmin
        .from('empresa_ponto_seguranca')
        .select('pin_tablet_hash, pin_tablet_salt, pin_tablet_definido_em, pin_tablet_falhas, pin_tablet_bloqueado_ate')
        .eq('empresa_id', perfil.empresa_id)
        .maybeSingle();
      if (error || !data) return 'falta_sql';
      return { hash: data.pin_tablet_hash, salt: data.pin_tablet_salt, definidoEm: data.pin_tablet_definido_em, falhas: data.pin_tablet_falhas || 0, bloqueadoAte: data.pin_tablet_bloqueado_ate };
    }
    async function gravarPin(filialId: string | null, campos: Partial<{ hash: string; salt: string; definidoEm: string; definidoPor: string; falhas: number; bloqueadoAte: string | null }>) {
      if (filialId) {
        const linha: Record<string, unknown> = { filial_id: filialId, empresa_id: perfil.empresa_id };
        if ('hash' in campos) linha.pin_hash = campos.hash;
        if ('salt' in campos) linha.pin_salt = campos.salt;
        if ('definidoEm' in campos) linha.definido_em = campos.definidoEm;
        if ('definidoPor' in campos) linha.definido_por = campos.definidoPor;
        if ('falhas' in campos) linha.falhas = campos.falhas;
        if ('bloqueadoAte' in campos) linha.bloqueado_ate = campos.bloqueadoAte;
        return principalAdmin.from('filiais_pin').upsert(linha, { onConflict: 'filial_id' });
      }
      const m: Record<string, unknown> = {};
      if ('hash' in campos) m.pin_tablet_hash = campos.hash;
      if ('salt' in campos) m.pin_tablet_salt = campos.salt;
      if ('definidoEm' in campos) m.pin_tablet_definido_em = campos.definidoEm;
      if ('definidoPor' in campos) m.pin_tablet_definido_por = campos.definidoPor;
      if ('falhas' in campos) m.pin_tablet_falhas = campos.falhas;
      if ('bloqueadoAte' in campos) m.pin_tablet_bloqueado_ate = campos.bloqueadoAte;
      return principalAdmin.from('empresa_ponto_seguranca').update(m).eq('empresa_id', perfil.empresa_id);
    }
    // Confere o PIN contando os erros. Devolve null se está certo, ou a resposta de erro pronta.
    async function conferirPinTablet(pin: unknown, filialId: string | null): Promise<Response | null> {
      const linha = await lerPin(filialId);
      if (linha === 'falta_sql')
        return jsonResponse({ error: filialId ? 'Falta rodar o SQL 52 no banco principal.' : 'Falta rodar o SQL 51 no banco principal.', codigo: filialId ? 'falta_sql_52' : 'falta_sql_51' }, 409);
      if (!linha.hash || !linha.salt)
        return jsonResponse({ error: filialId ? 'O Administrador ainda não criou o PIN do tablet desta filial (em Filiais).' : 'O Administrador ainda não criou o PIN do tablet (em Configurações).', codigo: 'sem_pin' }, 409);
      if (linha.bloqueadoAte && Date.parse(linha.bloqueadoAte) > Date.now()) {
        const min = Math.ceil((Date.parse(linha.bloqueadoAte) - Date.now()) / 60000);
        return jsonResponse({ error: `Muitos PINs errados. Tente de novo em ${min} minuto${min > 1 ? 's' : ''}.`, codigo: 'pin_bloqueado' }, 429);
      }
      const certo = typeof pin === 'string' && iguaisSemPressa(await resumoDoPin(pin, linha.salt), linha.hash);
      if (certo) {
        if (linha.falhas) await gravarPin(filialId, { falhas: 0 });
        return null;
      }
      const falhas = (linha.falhas || 0) + 1;
      const bloquear = falhas >= PIN_TENTATIVAS;
      await gravarPin(filialId, bloquear ? { falhas: 0, bloqueadoAte: new Date(Date.now() + PIN_BLOQUEIO_MIN * 60000).toISOString() } : { falhas });
      return jsonResponse(
        { error: bloquear ? `PIN errado. Bloqueado por ${PIN_BLOQUEIO_MIN} minutos.` : `PIN errado. Restam ${PIN_TENTATIVAS - falhas} tentativas.`, codigo: bloquear ? 'pin_bloqueado' : 'pin_errado' },
        403
      );
    }
    if (action === 'tablet_pin_status') {
      const esc = await escopoPonto();
      if (!esc) return jsonResponse({ error: 'Sem permissão.' }, 403);
      const filialId = await filialDoPedido(esc);
      if (filialId === 'invalida') return jsonResponse({ error: 'Filial não encontrada.' }, 404);
      const linha = await lerPin(filialId);
      if (linha === 'falta_sql') return jsonResponse({ temPin: false, faltaSql: true, filialId });
      return jsonResponse({ temPin: !!linha.hash, definidoEm: linha.definidoEm, filialId });
    }
    if (action === 'tablet_pin_definir') {
      if (perfil.papel !== 'owner') return jsonResponse({ error: 'Só o Administrador da empresa cria ou troca o PIN do tablet.' }, 403);
      const problema = problemaNoPinTablet(body.pin);
      if (problema) return jsonResponse({ error: problema, codigo: 'pin_fraco' }, 400);
      const filialId = await filialDoPedido({ tudo: true, filialId: null, membros: new Set() });
      if (filialId === 'invalida') return jsonResponse({ error: 'Filial não encontrada.' }, 404);
      const linha = await lerPin(filialId);
      if (linha === 'falta_sql') return jsonResponse({ error: filialId ? 'Falta rodar o SQL 52 no banco principal.' : 'Falta rodar o SQL 51 no banco principal.' }, 409);
      const salt = crypto.randomUUID();
      const { error } = await gravarPin(filialId, {
        hash: await resumoDoPin(body.pin, salt),
        salt,
        definidoEm: new Date().toISOString(),
        definidoPor: perfil.id,
        falhas: 0,
        bloqueadoAte: null,
      });
      if (error) return jsonResponse({ error: error.message }, 500);
      return jsonResponse({ ok: true });
    }
    if (action === 'tablet_pin_conferir') {
      const esc = await escopoPonto();
      if (!esc) return jsonResponse({ error: 'Sem permissão.' }, 403);
      const filialId = await filialDoPedido(esc);
      if (filialId === 'invalida') return jsonResponse({ error: 'Filial não encontrada.' }, 404);
      const erro = await conferirPinTablet(body.pin, filialId);
      return erro || jsonResponse({ ok: true });
    }

    // ---- Configuração de segurança (ler / salvar) ----
    if (action === 'seguranca_ler') {
      const seg = await segurancaDaEmpresa();
      return jsonResponse({ exigeQr: !!seg?.exige_qr, exigeSelfie: !!seg?.exige_selfie, soTablet: !!seg?.so_tablet });
    }
    if (action === 'seguranca_salvar') {
      if (perfil.papel !== 'owner' && perfil.papel !== 'rh') {
        return jsonResponse({ error: 'Só RH ou Administrador podem mudar a segurança do ponto.' }, 403);
      }
      await segurancaDaEmpresa(); // garante que a linha existe
      if (body.soTablet && !_temSoTablet) {
        return jsonResponse({ error: 'Para usar o ponto só no tablet, rode antes o SQL 50 no banco principal.', codigo: 'falta_sql_50' }, 409);
      }
      const mudanca: Record<string, unknown> = { exige_qr: !!body.exigeQr, exige_selfie: !!body.exigeSelfie, atualizado_em: new Date().toISOString() };
      if (_temSoTablet) mudanca.so_tablet = !!body.soTablet;
      const { error } = await principalAdmin.from('empresa_ponto_seguranca').update(mudanca).eq('empresa_id', perfil.empresa_id);
      if (error) return jsonResponse({ error: error.message }, 500);
      return jsonResponse({ exigeQr: !!body.exigeQr, exigeSelfie: !!body.exigeSelfie, soTablet: _temSoTablet && !!body.soTablet });
    }

    // ---- Totem: código QR do momento (só o Administrador/owner pode exibir) ----
    if (action === 'qr_atual') {
      if (perfil.papel !== 'owner') {
        return jsonResponse({ error: 'Apenas o Administrador da empresa pode exibir o totem.' }, 403);
      }
      const seg = await segurancaDaEmpresa();
      if (!seg) return jsonResponse({ error: 'Não foi possível ler a segurança do ponto.' }, 500);
      const token = await gerarTokenQr(perfil.empresa_id, seg.qr_secret);
      return jsonResponse({ token, periodoS: PONTO_QR_PERIODO_S });
    }

    if (action === 'bater') {
      const seg = await segurancaDaEmpresa();

      // Empresa que bate o ponto só no tablet: o celular não registra (o tablet usa a ação "tablet_bater").
      if (seg?.so_tablet) {
        return jsonResponse({ error: 'Nesta empresa o ponto é batido no tablet da entrada, com a conferência do rosto.', codigo: 'so_tablet' }, 403);
      }

      // Se a empresa exige QR, o token precisa ser válido e do momento.
      if (seg?.exige_qr) {
        const ok = await validarTokenQr(body.qrToken || '', perfil.empresa_id, seg.qr_secret);
        if (!ok) {
          return jsonResponse(
            { error: 'Código do local inválido ou expirado. Escaneie o QR Code que está na empresa.', codigo: 'qr_invalido' },
            403
          );
        }
      }

      // Selfie: se veio, tem que ser uma imagem de verdade; se a empresa exige, tem que vir.
      const selfie = body.selfieBase64 ? lerImagemBase64(body.selfieBase64) : null;
      if (body.selfieBase64 && !selfie) {
        return jsonResponse({ error: 'A selfie enviada não é uma imagem válida (JPG, PNG ou WebP, até 5 MB). Tire a foto de novo.', codigo: 'selfie_invalida' }, 400);
      }
      if (seg?.exige_selfie && !selfie) {
        return jsonResponse({ error: 'É necessário tirar a selfie para bater o ponto.', codigo: 'selfie_faltando' }, 400);
      }

      const { data: ultima } = await ponto
        .from('registros_ponto')
        .select('tipo')
        .eq('perfil_id', perfil.id)
        .order('registrado_em', { ascending: false })
        .limit(1)
        .maybeSingle();
      const tipo = !ultima || ultima.tipo === 'saida' ? 'entrada' : 'saida';

      // Sobe a selfie pro Storage (bucket privado "selfies-ponto"), se veio.
      let selfiePath: string | null = null;
      if (selfie) {
        try {
          const nome = `${perfil.empresa_id}/${perfil.id}/${Date.now()}.${selfie.ext}`;
          const up = await ponto.storage.from('selfies-ponto').upload(nome, selfie.bytes, { contentType: selfie.mediaType, upsert: false });
          if (!up.error) selfiePath = nome;
          else console.error('Falha ao subir selfie', up.error);
        } catch (e) {
          console.error('Erro processando selfie', e);
        }
        // Empresa que EXIGE selfie não pode registrar a batida se a foto não foi guardada.
        if (seg?.exige_selfie && !selfiePath) {
          return jsonResponse({ error: 'Não foi possível guardar a selfie. Tente bater o ponto de novo.', codigo: 'selfie_falhou' }, 500);
        }
      }

      const { data, error } = await ponto
        .from('registros_ponto')
        .insert({
          empresa_id: perfil.empresa_id,
          perfil_id: perfil.id,
          colaborador_id: body.colaboradorId || null,
          tipo,
          origem: 'web',
          validado_qr: !!seg?.exige_qr,
          selfie_path: selfiePath,
        })
        .select('id, tipo, registrado_em')
        .single();
      if (error) return jsonResponse({ error: error.message }, 500);
      return jsonResponse({ registro: data });
    }

    // ======================= TABLET DE PONTO (v0.138.0) =======================
    // O tablet fica logado com a conta do Administrador ou do RH. A pessoa toca no próprio nome e olha para a câmera;
    // o servidor compara o rosto com o cadastrado. Ninguém de fora do Administrador/RH registra batida de outra pessoa.
    async function pessoaDaEmpresa(perfilId: unknown) {
      if (typeof perfilId !== 'string' || !/^[0-9a-f-]{36}$/i.test(perfilId)) return null;
      const { data } = await principalAdmin.from('perfis').select('id, nome, empresa_id, desativado').eq('id', perfilId).maybeSingle();
      if (!data || data.empresa_id !== perfil.empresa_id || data.desativado) return null;
      return data;
    }

    // Batida que o tablet guardou sem internet e está enviando agora (ver conferirBatidaSemInternet).
    // deno-lint-ignore no-explicit-any
    async function baterSemInternet(pessoa: { id: string; nome: string }, body: any) {
      const b = conferirBatidaSemInternet(body.offline, Date.now());
      if ('erro' in b) return jsonResponse({ error: b.erro, codigo: b.codigo }, 400);
      // já chegou antes (o tablet reenviou porque a resposta se perdeu)? Responde que está registrada e não duplica.
      const { data: ja, error: erroJa } = await ponto
        .from('registros_ponto')
        .select('id, tipo, registrado_em')
        .eq('empresa_id', perfil.empresa_id)
        .eq('id_local', b.idLocal)
        .maybeSingle();
      if (erroJa)
        return jsonResponse({ error: 'O banco de ponto ainda não aceita batidas sem internet: rode o 08-tablet-sem-internet.sql do banco de ponto.', codigo: 'falta_sql_ponto_08' }, 500);
      if (ja) return jsonResponse({ registrado: true, repetida: true, registro: ja, nome: pessoa.nome });
      const competencia = `${diaLocal(b.horarioIso).slice(0, 7)}-01`;
      const { data: fechada } = await ponto
        .from('competencias_fechadas')
        .select('reaberto')
        .eq('empresa_id', perfil.empresa_id)
        .eq('competencia', competencia)
        .maybeSingle();
      if (fechada && !fechada.reaberto)
        return jsonResponse({ error: 'O mês desta batida já foi fechado: reabra o mês ou lance pelo RH como justificativa.', codigo: 'mes_fechado' }, 409);
      const vivo = body.descritor;
      const foto = body.fotoBase64 ? lerImagemBase64(body.fotoBase64) : null;
      if (!foto) return jsonResponse({ error: 'A foto da batida guardada não chegou.', codigo: 'foto_faltando' }, 400);
      const { data: cadastro, error: erroCad } = await ponto
        .from('rostos_ponto')
        .select('descritores')
        .eq('empresa_id', perfil.empresa_id)
        .eq('perfil_id', pessoa.id)
        .maybeSingle();
      if (erroCad) return jsonResponse({ error: 'O banco de ponto ainda não tem a tabela de rostos: rode o 07-rosto-tablet.sql do banco de ponto.', codigo: 'falta_sql_ponto_07' }, 500);
      const guardados = ((cadastro?.descritores as unknown[]) || []).filter(descritorValido) as number[][];
      const distancia = guardados.length && descritorValido(vivo) ? menorDistancia(vivo, guardados) : null;
      // a ordem é conferida com as batidas do MESMO dia, antes da hora desta
      const marcacao = typeof body.marcacao === 'string' && body.marcacao in MARCACOES_TABLET ? body.marcacao : 'entrada';
      const tipo = MARCACOES_TABLET[marcacao];
      const dia = diaLocal(b.horarioIso);
      const { data: antes } = await ponto
        .from('registros_ponto')
        .select('id')
        .eq('perfil_id', pessoa.id)
        .gte('registrado_em', localParaUtc(dia, 0, 0).toISOString())
        .lt('registrado_em', b.horarioIso);
      const foraDeOrdem = tipo !== tipoEsperadoHoje((antes || []).length);
      const decisao = decidirBatidaSemInternet(guardados.length > 0, distancia, foraDeOrdem, b);
      const nome = `${perfil.empresa_id}/${pessoa.id}/${Date.parse(b.horarioIso)}-tablet-offline.${foto.ext}`;
      const up = await ponto.storage.from('selfies-ponto').upload(nome, foto.bytes, { contentType: foto.mediaType, upsert: true });
      if (up.error) return jsonResponse({ error: 'Não foi possível guardar a foto. Tenta de novo sozinho.', codigo: 'foto_falhou' }, 500);
      const { data, error } = await ponto
        .from('registros_ponto')
        .insert({
          empresa_id: perfil.empresa_id,
          perfil_id: pessoa.id,
          tipo,
          origem: 'tablet',
          validado_qr: false,
          selfie_path: nome,
          registrado_em: b.horarioIso,
          rosto_status: decisao.status,
          rosto_distancia: distancia === null ? null : Math.round(distancia * 1000) / 1000,
          conferencia_rosto: decisao.pendente ? 'pendente' : null,
          registrado_por: perfil.id,
          sem_internet: true,
          id_local: b.idLocal,
          offline_desvio_segundos: b.desvioSeg,
        })
        .select('id, tipo, registrado_em')
        .single();
      if (error) {
        if (/duplicate|unique/i.test(error.message)) return jsonResponse({ registrado: true, repetida: true, nome: pessoa.nome });
        return jsonResponse({ error: 'Não foi possível registrar: confira se o 08-tablet-sem-internet.sql do banco de ponto foi rodado.', codigo: 'falta_sql_ponto_08', detalhe: error.message }, 500);
      }
      return jsonResponse({ registrado: true, registro: data, nome: pessoa.nome, rostoStatus: decisao.status, pendente: decisao.pendente, semInternet: true });
    }

    if (action === 'tablet_bater') {
      // v0.144.0: o que não depende um do outro é buscado ao mesmo tempo (antes, uma consulta esperava a outra)
      const [esc, pessoa] = await Promise.all([escopoPonto(), pessoaDaEmpresa(body.perfilId)]);
      if (!esc) return jsonResponse({ error: 'O tablet de ponto precisa estar aberto com a conta do Administrador, do RH ou do responsável da filial.' }, 403);
      if (!pessoa) return jsonResponse({ error: 'Pessoa não encontrada nesta empresa (ou desligada).' }, 404);
      if (!podeCuidarDe(esc, pessoa.id)) return jsonResponse({ error: 'Esta pessoa não é da sua filial.' }, 403);
      // já começa a buscar o rosto cadastrado e as batidas de hoje enquanto confere o resto
      const pCadastro = ponto.from('rostos_ponto').select('descritores').eq('empresa_id', perfil.empresa_id).eq('perfil_id', pessoa.id).maybeSingle();
      const pHoje = ponto
        .from('registros_ponto')
        .select('tipo, registrado_em')
        .eq('perfil_id', pessoa.id)
        .gte('registrado_em', localParaUtc(diaLocal(new Date().toISOString()), 0, 0).toISOString())
        .order('registrado_em', { ascending: true });
      // v0.142.4: cada tablet só bate o ponto das pessoas dele: a matriz, só quem não é de filial; a filial, só a filial.
      // (Só confere quando o tablet diz de onde é: tablets com a versão antiga do site continuam funcionando.)
      if ('filialId' in body) {
        const [doTablet, daPessoa] = await Promise.all([filialDoPedido(esc), filialAtivaDaPessoa(pessoa.id)]);
        if (doTablet === 'invalida') return jsonResponse({ error: 'Filial não encontrada.' }, 404);
        if (!mesmaFilialDoTablet(doTablet, daPessoa))
          return jsonResponse(
            { error: daPessoa ? 'Esta pessoa é de uma filial: ela bate o ponto no tablet da filial.' : 'Esta pessoa é da matriz: ela bate o ponto no tablet da matriz.', codigo: 'outro_tablet' },
            403
          );
      }
      const confirmadoRh = body.confirmadoRh === true; // o tablet só abre com Administrador, RH ou responsável da filial (escopoPonto)
      if (body.offline !== undefined && body.offline !== null) {
        if (confirmadoRh) return jsonResponse({ error: 'A confirmação do RH precisa de internet.', codigo: 'offline_invalida' }, 400);
        return await baterSemInternet(pessoa, body);
      }
      if (confirmadoRh) {
        const filialPin = await filialDoPedido(esc);
        if (filialPin === 'invalida') return jsonResponse({ error: 'Filial não encontrada.' }, 404);
        const erroPin = await conferirPinTablet(body.pin, filialPin); // o RH confirma digitando o PIN (da empresa ou da filial)
        if (erroPin) return erroPin;
      }
      const fotoAssim = body.fotoAssim === true && !confirmadoRh;
      const vivo = body.descritor;
      if (!confirmadoRh && !fotoAssim && !descritorValido(vivo)) return jsonResponse({ error: 'Não encontrei um rosto na foto. Olhe para a câmera e tente de novo.', codigo: 'sem_rosto' }, 400);
      const foto = body.fotoBase64 ? lerImagemBase64(body.fotoBase64) : null;
      if (!foto && !confirmadoRh) return jsonResponse({ error: 'A foto da batida não chegou. Tente de novo.', codigo: 'foto_faltando' }, 400);

      const { data: cadastro, error: erroCad } = await pCadastro;
      if (erroCad) return jsonResponse({ error: 'O banco de ponto ainda não tem a tabela de rostos: rode o 07-rosto-tablet.sql do banco de ponto.', codigo: 'falta_sql_ponto_07' }, 500);
      const guardados = ((cadastro?.descritores as unknown[]) || []).filter(descritorValido) as number[][];
      const distancia = guardados.length && descritorValido(vivo) ? menorDistancia(vivo, guardados) : null;
      const decisao = fotoAssim ? decidirFotoAssim(guardados.length > 0, distancia) : decidirRosto(guardados.length > 0, distancia, confirmadoRh);
      if (!decisao.registrar) {
        return jsonResponse({ registrado: false, motivo: decisao.motivo });
      }

      // A pessoa escolhe a marcação (entrada, saída para o almoço, volta do almoço, saída). Tem de bater com a ordem
      // das batidas de hoje; só o RH, confirmando, registra fora da ordem.
      const marcacao = typeof body.marcacao === 'string' && body.marcacao in MARCACOES_TABLET ? body.marcacao : null;
      let tipo: string;
      if (marcacao) {
        const { data: deHoje } = await pHoje;
        tipo = MARCACOES_TABLET[marcacao];
        const esperado = tipoEsperadoHoje((deHoje || []).length);
        if (!confirmadoRh && tipo !== esperado) {
          const ultimaHoje = (deHoje || [])[(deHoje || []).length - 1];
          return jsonResponse({ registrado: false, motivo: 'fora_de_ordem', esperado, ultima: ultimaHoje ? { tipo: ultimaHoje.tipo, registradoEm: ultimaHoje.registrado_em } : null });
        }
      } else {
        const { data: ultima } = await ponto
          .from('registros_ponto')
          .select('tipo')
          .eq('perfil_id', pessoa.id)
          .order('registrado_em', { ascending: false })
          .limit(1)
          .maybeSingle();
        tipo = !ultima || ultima.tipo === 'saida' ? 'entrada' : 'saida';
      }
      let nome: string | null = null;
      if (foto) {
        nome = `${perfil.empresa_id}/${pessoa.id}/${Date.now()}-tablet.${foto.ext}`;
        const up = await ponto.storage.from('selfies-ponto').upload(nome, foto.bytes, { contentType: foto.mediaType, upsert: false });
        if (up.error) {
          if (!confirmadoRh) return jsonResponse({ error: 'Não foi possível guardar a foto. Tente de novo.', codigo: 'foto_falhou' }, 500);
          nome = null; // confirmada pelo RH: registra mesmo sem a foto
        }
      }
      const { data, error } = await ponto
        .from('registros_ponto')
        .insert({
          empresa_id: perfil.empresa_id,
          perfil_id: pessoa.id,
          tipo,
          origem: 'tablet',
          validado_qr: false,
          selfie_path: nome,
          rosto_status: decisao.status,
          rosto_distancia: distancia === null ? null : Math.round(distancia * 1000) / 1000,
          // confirmada pelo RH no tablet: já entra conferida, por quem estava logado
          conferencia_rosto: confirmadoRh ? 'aprovada' : fotoAssim && 'pendente' in decisao && decisao.pendente ? 'pendente' : null,
          conferido_por: confirmadoRh ? perfil.id : null,
          conferido_em: confirmadoRh ? new Date().toISOString() : null,
          registrado_por: perfil.id,
        })
        .select('id, tipo, registrado_em')
        .single();
      if (error) return jsonResponse({ error: 'Não foi possível registrar: confira se o 07-rosto-tablet.sql do banco de ponto foi rodado.', detalhe: error.message }, 500);
      return jsonResponse({ registrado: true, registro: data, nome: pessoa.nome, rostoStatus: decisao.status, confirmadoRh, pendente: fotoAssim && 'pendente' in decisao && !!decisao.pendente });
    }

    if (action === 'batida_lancar_rh') {
      const esc = await escopoPonto(); // Administrador/RH: qualquer pessoa; responsável de filial: só as da filial
      if (!esc) return jsonResponse({ error: 'Só o RH, o Administrador ou o responsável da filial lançam batidas.' }, 403);
      const c = conferirBatidaRh(body, Date.now());
      if ('erro' in c) return jsonResponse({ error: c.erro }, 400);
      const pessoa = await pessoaDaEmpresa(body.perfilId);
      if (!pessoa) return jsonResponse({ error: 'Pessoa não encontrada nesta empresa (ou desligada).' }, 404);
      if (!podeCuidarDe(esc, pessoa.id)) return jsonResponse({ error: 'Esta pessoa não é da sua filial.' }, 403);
      const { data: fechada } = await ponto
        .from('competencias_fechadas')
        .select('reaberto')
        .eq('empresa_id', perfil.empresa_id)
        .eq('competencia', `${c.dia.slice(0, 7)}-01`)
        .maybeSingle();
      if (fechada && !fechada.reaberto) return jsonResponse({ error: 'Este mês já está fechado. Reabra a competência antes de lançar a batida.' }, 409);
      const quando = localParaUtc(c.dia, c.hora, c.min);
      // v0.144.8: as batidas desse dia da pessoa, para não duplicar e não quebrar a ordem (entrada, saída, entrada…).
      // Importa quando o RH marca todo mundo de uma vez: quem já bateu não ganha uma batida a mais.
      const { data: doDia } = await ponto
        .from('registros_ponto')
        .select('tipo, registrado_em')
        .eq('empresa_id', perfil.empresa_id)
        .eq('perfil_id', pessoa.id)
        .gte('registrado_em', localParaUtc(c.dia, 0, 0).toISOString())
        .lt('registrado_em', new Date(localParaUtc(c.dia, 0, 0).getTime() + 86400000).toISOString())
        .order('registrado_em', { ascending: true });
      const problemaOrdem = problemaNaOrdemDaBatidaRh(doDia || [], c.tipo, quando.getTime());
      if (problemaOrdem) return jsonResponse({ error: `${pessoa.nome}: ${problemaOrdem.msg}`, codigo: problemaOrdem.codigo }, 409);
      const { data, error } = await ponto
        .from('registros_ponto')
        .insert({
          empresa_id: perfil.empresa_id,
          perfil_id: pessoa.id,
          tipo: c.tipo,
          registrado_em: quando.toISOString(),
          origem: 'rh',
          validado_qr: false,
          conferencia_rosto: 'aprovada',
          registrado_por: perfil.id,
          conferido_por: perfil.id,
          conferido_em: new Date().toISOString(),
        })
        .select('id, tipo, registrado_em')
        .single();
      if (error) return jsonResponse({ error: error.message }, 500);
      return jsonResponse({ registrado: true, registro: data, nome: pessoa.nome, motivo: c.motivo });
    }

    if (action === 'rosto_cadastrar') {
      const esc = await escopoPonto();
      if (!esc) return jsonResponse({ error: 'Só o Administrador, o RH ou o responsável da filial cadastram rostos.' }, 403);
      if (body.consentimento !== true) return jsonResponse({ error: 'A pessoa precisa aceitar o termo antes do cadastro do rosto.', codigo: 'sem_consentimento' }, 400);
      const pessoa = await pessoaDaEmpresa(body.perfilId);
      if (!pessoa) return jsonResponse({ error: 'Pessoa não encontrada nesta empresa (ou desligada).' }, 404);
      if (!podeCuidarDe(esc, pessoa.id)) return jsonResponse({ error: 'Esta pessoa não é da sua filial.' }, 403);
      const problema = conferirAmostrasCadastro(body.amostras);
      if (problema) return jsonResponse({ error: problema, codigo: 'amostras_invalidas' }, 400);
      const amostras = body.amostras as number[][];
      const foto = lerImagemBase64(body.fotoBase64 || '');
      if (!foto) return jsonResponse({ error: 'A foto de referência não chegou. Tente de novo.', codigo: 'foto_faltando' }, 400);

      // O mesmo rosto não pode ficar cadastrado para duas pessoas (evita alguém cadastrar o próprio rosto no nome do colega).
      const { data: outros, error: erroOutros } = await ponto
        .from('rostos_ponto')
        .select('perfil_id, descritores')
        .eq('empresa_id', perfil.empresa_id)
        .neq('perfil_id', pessoa.id);
      if (erroOutros) return jsonResponse({ error: 'O banco de ponto ainda não tem a tabela de rostos: rode o 07-rosto-tablet.sql do banco de ponto.', codigo: 'falta_sql_ponto_07' }, 500);
      for (const o of outros || []) {
        const g = ((o.descritores as unknown[]) || []).filter(descritorValido) as number[][];
        if (g.length && amostras.some((a) => menorDistancia(a, g) < ROSTO_LIMIAR_CADASTRO_IGUAL)) {
          const { data: dono } = await principalAdmin.from('perfis').select('nome').eq('id', o.perfil_id).maybeSingle();
          return jsonResponse({ error: `Este rosto já está cadastrado para ${dono?.nome || 'outra pessoa'}. Confira se é a pessoa certa na frente da câmera.`, codigo: 'rosto_de_outra_pessoa' }, 409);
        }
      }
      const fotoPath = `rostos/${perfil.empresa_id}/${pessoa.id}.${foto.ext}`;
      const up = await ponto.storage.from('selfies-ponto').upload(fotoPath, foto.bytes, { contentType: foto.mediaType, upsert: true });
      if (up.error) return jsonResponse({ error: 'Não foi possível guardar a foto de referência. Tente de novo.' }, 500);
      const agora = new Date().toISOString();
      const { error } = await ponto.from('rostos_ponto').upsert({
        empresa_id: perfil.empresa_id,
        perfil_id: pessoa.id,
        descritores: amostras.map((a) => a.map((x) => Math.round(x * 1e6) / 1e6)),
        foto_path: fotoPath,
        consentimento_em: agora,
        consentimento_versao: ROSTO_TERMO_VERSAO,
        cadastrado_por: perfil.id,
        atualizado_em: agora,
      });
      if (error) return jsonResponse({ error: error.message }, 500);
      return jsonResponse({ ok: true, nome: pessoa.nome });
    }

    if (action === 'rosto_lista') {
      const esc = await escopoPonto();
      if (!esc) return jsonResponse({ error: 'Sem permissão.' }, 403);
      const { data, error } = await ponto.from('rostos_ponto').select('perfil_id, atualizado_em').eq('empresa_id', perfil.empresa_id);
      if (error) return jsonResponse({ rostos: [], faltaSql: true });
      return jsonResponse({ rostos: (data || []).filter((r) => podeCuidarDe(esc, r.perfil_id)).map((r) => ({ perfilId: r.perfil_id, atualizadoEm: r.atualizado_em })) });
    }

    if (action === 'rosto_apagar') {
      const esc = await escopoPonto();
      if (!esc) return jsonResponse({ error: 'Só o Administrador, o RH ou o responsável da filial apagam rostos.' }, 403);
      if (typeof body.perfilId !== 'string') return jsonResponse({ error: 'perfilId é obrigatório.' }, 400);
      // vale também para pessoa já desligada (o rosto é apagado no desligamento)
      const { data: alvo } = await principalAdmin.from('perfis').select('empresa_id').eq('id', body.perfilId).maybeSingle();
      if (alvo && alvo.empresa_id !== perfil.empresa_id) return jsonResponse({ error: 'Pessoa de outra empresa.' }, 403);
      if (!esc.tudo && !esc.membros.has(body.perfilId)) return jsonResponse({ error: 'Esta pessoa não é da sua filial.' }, 403);
      const { data: linha } = await ponto
        .from('rostos_ponto')
        .select('foto_path')
        .eq('empresa_id', perfil.empresa_id)
        .eq('perfil_id', body.perfilId)
        .maybeSingle();
      if (linha?.foto_path) await ponto.storage.from('selfies-ponto').remove([linha.foto_path]);
      await ponto.from('rostos_ponto').delete().eq('empresa_id', perfil.empresa_id).eq('perfil_id', body.perfilId);
      return jsonResponse({ ok: true });
    }

    if (action === 'rosto_pendentes') {
      const esc = await escopoPonto();
      if (!esc) return jsonResponse({ error: 'Só o RH, o Administrador ou o responsável da filial conferem as batidas do tablet.' }, 403);
      const { data: regs, error } = await ponto
        .from('registros_ponto')
        .select('*') // * em vez da lista: sem_internet só existe depois do 08-tablet-sem-internet.sql
        .eq('empresa_id', perfil.empresa_id)
        .eq('conferencia_rosto', 'pendente')
        .order('registrado_em', { ascending: true })
        .limit(100);
      if (error) return jsonResponse({ pendentes: [], faltaSql: true });
      const meus = (regs || []).filter((r) => podeCuidarDe(esc, r.perfil_id));
      const ids = [...new Set(meus.map((r) => r.perfil_id))];
      const { data: perfis } = ids.length ? await principalAdmin.from('perfis').select('id, nome').in('id', ids) : { data: [] };
      const nomePorId = Object.fromEntries((perfis || []).map((p: { id: string; nome: string }) => [p.id, p.nome]));
      const { data: refs } = ids.length
        ? await ponto.from('rostos_ponto').select('perfil_id, foto_path').eq('empresa_id', perfil.empresa_id).in('perfil_id', ids)
        : { data: [] };
      const refPorId = Object.fromEntries((refs || []).map((r: { perfil_id: string; foto_path: string }) => [r.perfil_id, r.foto_path]));
      const assinar = async (caminho: string | null | undefined) =>
        caminho ? (await ponto.storage.from('selfies-ponto').createSignedUrl(caminho, 3600)).data?.signedUrl || null : null;
      const pendentes = await Promise.all(
        meus.map(async (r) => ({
          id: r.id,
          perfilId: r.perfil_id,
          nome: nomePorId[r.perfil_id] || 'Conta removida',
          tipo: r.tipo,
          registradoEm: r.registrado_em,
          rostoStatus: r.rosto_status,
          semInternet: r.sem_internet === true,
          fotoUrl: await assinar(r.selfie_path),
          referenciaUrl: await assinar(refPorId[r.perfil_id]),
        }))
      );
      return jsonResponse({ pendentes });
    }

    if (action === 'rosto_decidir') {
      const esc = await escopoPonto();
      if (!esc) return jsonResponse({ error: 'Só o RH, o Administrador ou o responsável da filial conferem as batidas do tablet.' }, 403);
      if (body.decisao !== 'aprovar' && body.decisao !== 'recusar') return jsonResponse({ error: 'Decisão inválida.' }, 400);
      const { data: reg } = await ponto
        .from('registros_ponto')
        .select('id, empresa_id, perfil_id, tipo, registrado_em, selfie_path, rosto_status, rosto_distancia, registrado_por, conferencia_rosto')
        .eq('id', body.registroId)
        .maybeSingle();
      if (!reg || reg.empresa_id !== perfil.empresa_id || reg.conferencia_rosto !== 'pendente' || !podeCuidarDe(esc, reg.perfil_id)) {
        return jsonResponse({ error: 'Batida não encontrada ou já conferida.' }, 404);
      }
      const competencia = `${diaLocal(reg.registrado_em).slice(0, 7)}-01`;
      const { data: fechada } = await ponto
        .from('competencias_fechadas')
        .select('reaberto')
        .eq('empresa_id', perfil.empresa_id)
        .eq('competencia', competencia)
        .maybeSingle();
      if (fechada && !fechada.reaberto) return jsonResponse({ error: 'Esta competência já está fechada. Reabra para decidir esta batida.' }, 409);
      if (body.decisao === 'aprovar') {
        const { error } = await ponto
          .from('registros_ponto')
          .update({ conferencia_rosto: 'aprovada', conferido_por: perfil.id, conferido_em: new Date().toISOString() })
          .eq('id', reg.id);
        if (error) return jsonResponse({ error: error.message }, 500);
        return jsonResponse({ ok: true });
      }
      // Recusada: sai do cálculo de horas (sai de registros_ponto) e fica guardada à parte, com a foto.
      const { error: erroCopia } = await ponto.from('registros_ponto_recusados').insert({
        id: reg.id,
        empresa_id: reg.empresa_id,
        perfil_id: reg.perfil_id,
        tipo: reg.tipo,
        registrado_em: reg.registrado_em,
        selfie_path: reg.selfie_path,
        rosto_status: reg.rosto_status,
        rosto_distancia: reg.rosto_distancia,
        registrado_por: reg.registrado_por,
        recusado_por: perfil.id,
      });
      if (erroCopia) return jsonResponse({ error: erroCopia.message }, 500);
      const { error } = await ponto.from('registros_ponto').delete().eq('id', reg.id);
      if (error) return jsonResponse({ error: error.message }, 500);
      return jsonResponse({ ok: true });
    }
    // ======================= fim: tablet de ponto =======================

    if (action === 'gerar_dados_teste') {
      // Só pra demonstração/apresentação: cria alguns registros de ponto e
      // justificativas de exemplo pra ESTA pessoa logada (owner/rh) — não
      // dá pra fabricar registros de outras pessoas porque elas precisam
      // de uma conta de login de verdade (perfil_id real).
      if (!['owner', 'rh'].includes(perfil.papel)) return jsonResponse({ error: 'Sem permissão.' }, 403);
      const hojeBR = agoraBrasil();
      const diaCivil = (diasAtras: number) => new Date(Date.UTC(hojeBR.getUTCFullYear(), hojeBR.getUTCMonth(), hojeBR.getUTCDate() - diasAtras));
      const registros = [];
      for (let diasAtras = 6; diasAtras >= 1; diasAtras--) {
        const dia = diaCivil(diasAtras);
        if (dia.getUTCDay() === 0 || dia.getUTCDay() === 6) continue; // pula fim de semana
        const atraso = diasAtras === 3 ? 22 : 0; // um dia com atraso, pra aparecer no banco de horas
        const diaStr = dia.toISOString().slice(0, 10);
        const entrada = localParaUtc(diaStr, 8, atraso); // 08:00 no relógio do Brasil
        const saida = localParaUtc(diaStr, 17, 5); // 17:05 no relógio do Brasil
        registros.push(
          { empresa_id: perfil.empresa_id, perfil_id: perfil.id, tipo: 'entrada', registrado_em: entrada.toISOString() },
          { empresa_id: perfil.empresa_id, perfil_id: perfil.id, tipo: 'saida', registrado_em: saida.toISOString() }
        );
      }
      if (registros.length) await ponto.from('registros_ponto').insert(registros);

      const dataJustifPendente = diaCivil(2);
      const dataJustifAprovada = diaCivil(10);
      await ponto.from('justificativas_ponto').insert([
        {
          empresa_id: perfil.empresa_id,
          perfil_id: perfil.id,
          tipo: 'atraso_saida',
          data_ref: dataJustifPendente.toISOString().slice(0, 10),
          motivo: 'Consulta médica pela manhã (exemplo de demonstração)',
          status: 'pendente',
        },
        {
          empresa_id: perfil.empresa_id,
          perfil_id: perfil.id,
          tipo: 'atestado',
          data_ref: dataJustifAprovada.toISOString().slice(0, 10),
          motivo: 'Atestado médico (exemplo de demonstração)',
          status: 'aprovada',
          qtd_dias: 1,
        },
      ]);
      return jsonResponse({ ok: true });
    }

    if (action === 'hoje') {
      const inicioDoDia = body.inicioDoDiaISO;
      if (!inicioDoDia) return jsonResponse({ error: 'inicioDoDiaISO é obrigatório.' }, 400);
      const { data, error } = await ponto
        .from('registros_ponto')
        .select('id, tipo, registrado_em')
        .eq('perfil_id', perfil.id)
        .gte('registrado_em', inicioDoDia)
        .order('registrado_em', { ascending: true });
      if (error) return jsonResponse({ error: error.message }, 500);
      return jsonResponse({ registros: data || [] });
    }

    if (action === 'periodo') {
      // Igual a "hoje", mas com início e fim livres — usado pra montar o
      // gráfico dos últimos dias. Sempre só a própria pessoa (perfil.id),
      // então não precisa de nenhuma checagem extra de papel.
      const desde = body.desdeISO;
      const ate = body.ateISO;
      if (!desde || !ate) return jsonResponse({ error: 'desdeISO e ateISO são obrigatórios.' }, 400);
      const { data, error } = await ponto
        .from('registros_ponto')
        .select('id, tipo, registrado_em')
        .eq('perfil_id', perfil.id)
        .gte('registrado_em', desde)
        .lt('registrado_em', ate)
        .order('registrado_em', { ascending: true });
      if (error) return jsonResponse({ error: error.message }, 500);
      return jsonResponse({ registros: data || [] });
    }

    if (action === 'semana') {
      const esc = await escopoPonto(); // Administrador/RH: a empresa toda; responsável de filial: só a filial dele
      if (!esc) return jsonResponse({ error: 'Só RH, Administrador ou o responsável da filial podem ver o consolidado.' }, 403);
      const inicio = body.inicioISO;
      const fim = body.fimISO;
      if (!inicio || !fim) return jsonResponse({ error: 'inicioISO e fimISO são obrigatórios.' }, 400);
      // O banco devolve no máximo 1.000 linhas por vez: busca em partes até acabar (um mês de empresa grande passa disso).
      const registros: { id: string; perfil_id: string; tipo: string; registrado_em: string }[] = [];
      for (let de = 0; ; de += 1000) {
        const { data: parte, error } = await ponto
          .from('registros_ponto')
          .select('id, perfil_id, tipo, registrado_em')
          .eq('empresa_id', perfil.empresa_id)
          .gte('registrado_em', inicio)
          .lt('registrado_em', fim)
          .order('registrado_em', { ascending: true })
          .order('id', { ascending: true })
          .range(de, de + 999);
        if (error) return jsonResponse({ error: error.message }, 500);
        registros.push(...(parte || []).filter((r) => podeCuidarDe(esc, r.perfil_id)));
        if (!parte || parte.length < 1000 || de >= 200000) break;
      }

      // Nomes vêm do projeto PRINCIPAL — usa service_role dele (mesma
      // função, então mesmo projeto) só pra ver todo mundo da empresa,
      // já que o token de quem chamou só teria acesso ao próprio perfil.
      const idsUnicos = [...new Set((registros || []).map((r) => r.perfil_id))];
      const { data: perfis } = await principalAdmin.from('perfis').select('id, nome').in('id', idsUnicos);
      const nomePorId = Object.fromEntries((perfis || []).map((p) => [p.id, p.nome]));

      return jsonResponse({
        registros: (registros || []).map((r) => ({
          ...r,
          nome: nomePorId[r.perfil_id] || 'Conta removida',
        })),
      });
    }

    // ---- Conferência: batidas do período com nome e a FOTO (só RH/owner) ----
    if (action === 'conferencia') {
      // v0.143.5: o responsável da filial também confere, só as batidas das pessoas da filial dele
      const esc = await escopoPonto();
      if (!esc) return jsonResponse({ error: 'Só RH, Administrador ou o responsável da filial podem conferir as fotos do ponto.' }, 403);
      const inicio = body.inicioISO;
      const fim = body.fimISO;
      if (!inicio || !fim) return jsonResponse({ error: 'inicioISO e fimISO são obrigatórios.' }, 400);

      // de 1000 em 1000 (o banco devolve no máximo 1000 por vez)
      // deno-lint-ignore no-explicit-any
      const todos: any[] = [];
      for (let de = 0; ; de += 1000) {
        const { data: pagina, error } = await ponto
          .from('registros_ponto')
          .select('*') // * em vez da lista: origem, rosto_status e sem_internet dependem dos SQL 07/08 do banco de ponto
          .eq('empresa_id', perfil.empresa_id)
          .gte('registrado_em', inicio)
          .lt('registrado_em', fim)
          .order('registrado_em', { ascending: false })
          .range(de, de + 999);
        if (error) return jsonResponse({ error: error.message }, 500);
        todos.push(...(pagina || []));
        if (!pagina || pagina.length < 1000 || todos.length >= 20000) break;
      }
      const registros = todos.filter((r) => podeCuidarDe(esc, r.perfil_id));

      const idsUnicos = [...new Set((registros || []).map((r) => r.perfil_id))];
      const { data: perfis } = await principalAdmin.from('perfis').select('id, nome').in('id', idsUnicos);
      const nomePorId = Object.fromEntries((perfis || []).map((p) => [p.id, p.nome]));

      // O bucket é privado — geramos uma URL assinada (temporária, 1h) pra
      // cada foto, pra o RH conseguir ver a imagem sem o bucket ser público.
      const comFoto = await Promise.all(
        (registros || []).map(async (r) => {
          let selfieUrl = null;
          if (r.selfie_path) {
            const { data: assinada } = await ponto.storage
              .from('selfies-ponto')
              .createSignedUrl(r.selfie_path, 3600);
            selfieUrl = assinada?.signedUrl || null;
          }
          return {
            id: r.id,
            perfil_id: r.perfil_id,
            nome: nomePorId[r.perfil_id] || 'Conta removida',
            tipo: r.tipo,
            registrado_em: r.registrado_em,
            validado_qr: r.validado_qr,
            origem: r.origem || null,
            rostoStatus: r.rosto_status || null,
            conferencia: r.conferencia_rosto || null,
            semInternet: r.sem_internet === true,
            selfieUrl,
          };
        })
      );

      return jsonResponse({ registros: comFoto });
    }

    // ---- Justificativas / abonos ----
    if (action === 'justificativa_criar') {
      // Bloqueia se a data pedida cair numa competência fechada e não reaberta.
      if (body.dataRef) {
        const competenciaDoDia = `${String(body.dataRef).slice(0, 7)}-01`;
        const { data: fechada } = await ponto
          .from('competencias_fechadas')
          .select('reaberto')
          .eq('empresa_id', perfil.empresa_id)
          .eq('competencia', competenciaDoDia)
          .maybeSingle();
        if (fechada && !fechada.reaberto) {
          return jsonResponse(
            { error: 'Esta competência já está fechada. Peça ao RH/Administrador para reabri-la antes de enviar esta justificativa.' },
            409
          );
        }
      }
      // Colaborador cria um pedido. Se veio foto de atestado, sobe pro bucket.
      let atestadoPath: string | null = null;
      if (body.atestadoBase64) {
        const foto = lerImagemBase64(body.atestadoBase64);
        if (!foto) {
          return jsonResponse({ error: 'A foto do atestado não é uma imagem válida (JPG, PNG ou WebP, até 5 MB).' }, 400);
        }
        try {
          const nome = `${perfil.empresa_id}/${perfil.id}/${Date.now()}.${foto.ext}`;
          const up = await ponto.storage.from('atestados-ponto').upload(nome, foto.bytes, { contentType: foto.mediaType, upsert: false });
          if (!up.error) atestadoPath = nome;
          else console.error('Falha ao subir atestado', up.error);
        } catch (e) {
          console.error('Erro processando atestado', e);
        }
      }
      const colaborador = body.colaboradorId || null;
      const { data, error } = await ponto
        .from('justificativas_ponto')
        .insert({
          empresa_id: perfil.empresa_id,
          perfil_id: perfil.id,
          colaborador_id: colaborador,
          tipo: body.tipo,
          data_ref: body.dataRef,
          motivo: body.motivo || '',
          hora_ajuste: body.horaAjuste || null,
          qtd_dias: body.qtdDias || 1,
          atestado_path: atestadoPath,
          // Atestado médico abona automaticamente (é um direito, não conta como
          // falta): já nasce aprovado. O RH ainda vê na lista pra conferir a
          // foto e pode reverter se for inválido. Os demais tipos ficam
          // pendentes, aguardando decisão do gestor/RH.
          status: body.tipo === 'atestado' ? 'aprovada' : 'pendente',
        })
        .select('id')
        .single();
      if (error) return jsonResponse({ error: error.message }, 500);
      return jsonResponse({ id: data.id });
    }

    // ---- O RH (ou Administrador) lança a justificativa de outra pessoa (ex.: avisou que foi ao médico) ----
    // e já decide: aceita (abona o dia), não aceita, ou deixa para decidir depois.
    if (action === 'justificativa_lancar_rh') {
      const esc = await escopoPonto(); // Administrador/RH: qualquer pessoa; responsável de filial: só as da filial
      if (!esc) return jsonResponse({ error: 'Só o RH, o Administrador ou o responsável da filial lançam justificativas pelos colaboradores.' }, 403);
      const problema = problemaNaJustificativaRh(body);
      if (problema) return jsonResponse({ error: problema }, 400);
      const { data: alvo } = await principalAdmin.from('perfis').select('id, nome, empresa_id, desativado').eq('id', body.perfilId).maybeSingle();
      if (!alvo || alvo.empresa_id !== perfil.empresa_id) return jsonResponse({ error: 'Pessoa não encontrada nesta empresa.' }, 404);
      if (!podeCuidarDe(esc, alvo.id)) return jsonResponse({ error: 'Esta pessoa não é da sua filial.' }, 403);
      const competenciaDoDia = `${String(body.dataRef).slice(0, 7)}-01`;
      const { data: fechada } = await ponto
        .from('competencias_fechadas')
        .select('reaberto')
        .eq('empresa_id', perfil.empresa_id)
        .eq('competencia', competenciaDoDia)
        .maybeSingle();
      if (fechada && !fechada.reaberto) return jsonResponse({ error: 'Esta competência já está fechada. Reabra antes de lançar a justificativa.' }, 409);
      let atestadoPath: string | null = null;
      if (body.atestadoBase64) {
        const foto = lerImagemBase64(body.atestadoBase64);
        if (!foto) return jsonResponse({ error: 'A foto do atestado não é uma imagem válida (JPG, PNG ou WebP, até 5 MB).' }, 400);
        const nome = `${perfil.empresa_id}/${alvo.id}/${Date.now()}-rh.${foto.ext}`;
        const up = await ponto.storage.from('atestados-ponto').upload(nome, foto.bytes, { contentType: foto.mediaType, upsert: false });
        if (up.error) return jsonResponse({ error: 'Não foi possível guardar a foto do atestado. Tente de novo.' }, 500);
        atestadoPath = nome;
      }
      const status = body.decisao === 'aceitar' ? 'aprovada' : body.decisao === 'recusar' ? 'rejeitada' : 'pendente';
      const decidida = status !== 'pendente';
      const { data, error } = await ponto
        .from('justificativas_ponto')
        .insert({
          empresa_id: perfil.empresa_id,
          perfil_id: alvo.id,
          colaborador_id: typeof body.colaboradorId === 'string' ? body.colaboradorId : null,
          tipo: body.tipo,
          data_ref: body.dataRef,
          motivo: String(body.motivo).trim().slice(0, 500),
          hora_ajuste: body.tipo === 'ajuste_ponto' ? body.horaAjuste || null : null,
          qtd_dias: ['falta', 'atestado'].includes(body.tipo) ? Number(body.qtdDias) || 1 : 1,
          atestado_path: atestadoPath,
          status,
          motivo_decisao: `Lançada pelo ${esc.tudo ? 'RH' : 'responsável da filial'}${body.motivoDecisao ? `: ${String(body.motivoDecisao).trim().slice(0, 300)}` : ''}`,
          decidido_por: decidida ? perfil.id : null,
          decidido_em: decidida ? new Date().toISOString() : null,
        })
        .select('id, status')
        .single();
      if (error) return jsonResponse({ error: error.message }, 500);
      return jsonResponse({ id: data.id, status: data.status, nome: alvo.nome });
    }

    if (action === 'justificativa_minhas') {
      // O colaborador vê as próprias justificativas.
      const { data, error } = await ponto
        .from('justificativas_ponto')
        .select('id, tipo, data_ref, motivo, hora_ajuste, qtd_dias, status, motivo_decisao, atestado_path, criado_em')
        .eq('perfil_id', perfil.id)
        .order('criado_em', { ascending: false });
      if (error) return jsonResponse({ error: error.message }, 500);
      return jsonResponse({ justificativas: data || [] });
    }

    // ---- Alertas do dashboard: substituto de aprovador não definido, e
    //      competência do mês anterior ainda não fechada. Uma chamada só,
    //      pra não multiplicar ida-e-volta no carregamento do painel. ----
    if (action === 'dashboard_alertas') {
      if (!['owner', 'rh', 'lider'].includes(perfil.papel)) {
        return jsonResponse({ error: 'Sem permissão.' }, 403);
      }
      const { data: meuPerfilRow } = await principalAdmin.from('perfis').select('substituto_perfil_id').eq('id', perfil.id).maybeSingle();
      const substitutoDefinido = !!meuPerfilRow?.substituto_perfil_id;

      const hoje = new Date();
      const hojeBR = agoraBrasil();
      const mesAnterior = new Date(Date.UTC(hojeBR.getUTCFullYear(), hojeBR.getUTCMonth() - 1, 1));
      const competenciaAnteriorStr = mesAnterior.toISOString().slice(0, 10);
      const { data: fechadaRow } = await ponto
        .from('competencias_fechadas')
        .select('reaberto')
        .eq('empresa_id', perfil.empresa_id)
        .eq('competencia', competenciaAnteriorStr)
        .maybeSingle();
      const competenciaAnteriorFechada = !!fechadaRow && !fechadaRow.reaberto;
      const mesAnteriorLabel = mesAnterior.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });

      // Justificativas por status nos últimos 30 dias — pro gráfico do painel.
      const ha30dias = new Date(hoje.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
      const { data: justif30d } = await ponto
        .from('justificativas_ponto')
        .select('status')
        .eq('empresa_id', perfil.empresa_id)
        .gte('criado_em', ha30dias);
      const justificativasPorStatus = { pendente: 0, aprovada: 0, rejeitada: 0 };
      (justif30d || []).forEach((j: { status: string }) => {
        if (justificativasPorStatus[j.status as keyof typeof justificativasPorStatus] !== undefined) {
          justificativasPorStatus[j.status as keyof typeof justificativasPorStatus]++;
        }
      });

      return jsonResponse({ substitutoDefinido, competenciaAnteriorFechada, mesAnteriorLabel, justificativasPorStatus });
    }

    // ---- Substituto de aprovador: lista colegas líder/RH da empresa (pro
    //      dropdown) e permite ao líder/RH definir/trocar o próprio substituto. ----
    if (action === 'substituto_listar_candidatos') {
      const { data: colegas } = await principalAdmin
        .from('perfis')
        .select('id, nome, papel')
        .eq('empresa_id', perfil.empresa_id)
        .in('papel', ['lider', 'rh', 'owner'])
        .neq('id', perfil.id);
      return jsonResponse({ candidatos: colegas || [] });
    }

    if (action === 'substituto_definir') {
      if (!['owner', 'rh', 'lider'].includes(perfil.papel)) {
        return jsonResponse({ error: 'Sem permissão.' }, 403);
      }
      const substitutoId = body.substitutoPerfilId || null;
      if (substitutoId) {
        // Confirma que o substituto é da mesma empresa antes de gravar.
        const { data: subPerfil } = await principalAdmin
          .from('perfis')
          .select('id, empresa_id')
          .eq('id', substitutoId)
          .maybeSingle();
        if (!subPerfil || subPerfil.empresa_id !== perfil.empresa_id) {
          return jsonResponse({ error: 'Substituto inválido.' }, 400);
        }
      }
      const { error } = await principalAdmin
        .from('perfis')
        .update({ substituto_perfil_id: substitutoId })
        .eq('id', perfil.id);
      if (error) return jsonResponse({ error: error.message }, 500);
      return jsonResponse({ ok: true });
    }

    if (action === 'justificativa_pendentes') {
      // Gestor/RH vê as pendentes da empresa pra aprovar. (owner/rh/lider)
      // Responsável de filial (com outro papel): vê só as da filial dele.
      const escJ = ['owner', 'rh', 'lider'].includes(perfil.papel) ? null : await escopoPonto();
      if (!['owner', 'rh', 'lider'].includes(perfil.papel) && !escJ) {
        return jsonResponse({ error: 'Sem permissão para ver justificativas da equipe.' }, 403);
      }
      const filtro = body.status || 'pendente';
      let q = ponto
        .from('justificativas_ponto')
        .select('id, perfil_id, tipo, data_ref, motivo, hora_ajuste, qtd_dias, status, atestado_path, criado_em, escalonado')
        .eq('empresa_id', perfil.empresa_id)
        .order('criado_em', { ascending: false });
      if (filtro !== 'todas') q = q.eq('status', filtro);
      const { data: jsTodas, error } = await q;
      if (error) return jsonResponse({ error: error.message }, 500);
      const js = escJ ? (jsTodas || []).filter((j) => podeCuidarDe(escJ, j.perfil_id)) : jsTodas;

      // Resolve nomes e, se houver atestado, uma URL assinada temporária.
      const ids = [...new Set((js || []).map((j) => j.perfil_id))];
      const { data: perfis } = await principalAdmin.from('perfis').select('id, nome').in('id', ids);
      const nomePorId = Object.fromEntries((perfis || []).map((p) => [p.id, p.nome]));

      // Colaboradores (pro gestor de cada um) vêm do blob principal.
      const { data: dadosRow } = await principalAdmin
        .from('dados_sistema')
        .select('payload')
        .eq('empresa_id', perfil.empresa_id)
        .maybeSingle();
      const colaboradores = dadosRow?.payload?.colaboradores || [];

      const agora = Date.now();

      const comExtras = await Promise.all(
        (js || []).map(async (j) => {
          let atestadoUrl = null;
          if (j.atestado_path) {
            const { data: assinada } = await ponto.storage.from('atestados-ponto').createSignedUrl(j.atestado_path, 3600);
            atestadoUrl = assinada?.signedUrl || null;
          }
          const { dias: diasPendente, escalonar: deveEscalonar } = avaliarEscalonamento(j, agora);

          // Na primeira vez que cruza o limite: marca e avisa (lógica compartilhada com a rotina agendada).
          if (deveEscalonar && !j.escalonado) {
            await escalarJustificativa(ponto, principalAdmin, perfil.empresa_id, colaboradores, nomePorId, j, diasPendente);
          }

          return { ...j, nome: nomePorId[j.perfil_id] || 'Colaborador', atestadoUrl, diasPendente, escalonado: j.escalonado || deveEscalonar };
        })
      );
      return jsonResponse({ justificativas: comExtras });
    }

    if (action === 'justificativa_decidir') {
      // Gestor/RH aprova ou rejeita.
      const escD = ['owner', 'rh', 'lider'].includes(perfil.papel) ? null : await escopoPonto();
      if (!['owner', 'rh', 'lider'].includes(perfil.papel) && !escD) {
        return jsonResponse({ error: 'Sem permissão para decidir justificativas.' }, 403);
      }
      if (escD) {
        const { data: jAlvo } = await ponto.from('justificativas_ponto').select('perfil_id').eq('id', body.justificativaId).eq('empresa_id', perfil.empresa_id).maybeSingle();
        if (!jAlvo || !podeCuidarDe(escD, jAlvo.perfil_id)) return jsonResponse({ error: 'Esta justificativa não é da sua filial.' }, 403);
      }
      const novoStatus = body.aprovar ? 'aprovada' : 'rejeitada';
      const { error } = await ponto
        .from('justificativas_ponto')
        .update({
          status: novoStatus,
          motivo_decisao: body.motivoDecisao || null,
          decidido_por: perfil.id,
          decidido_em: new Date().toISOString(),
        })
        .eq('id', body.justificativaId)
        .eq('empresa_id', perfil.empresa_id);
      if (error) return jsonResponse({ error: error.message }, 500);
      return jsonResponse({ status: novoStatus });
    }

    // ---- Dias abonados (justificativas aprovadas) de uma pessoa num período,
    //      pra o cálculo de horas/atrasos ignorar esses dias. ----
    if (action === 'justificativa_abonos') {
      const inicio = body.inicioISO;
      const fim = body.fimISO;
      if (!inicio || !fim) return jsonResponse({ error: 'inicioISO e fimISO são obrigatórios.' }, 400);

      // Relatório semanal (RH/owner): todos os abonos da empresa no período,
      // com o perfil_id de cada um, pra casar com cada pessoa da grade.
      if (body.todaEmpresa) {
        const esc = await escopoPonto(); // responsável de filial: só os abonos da filial dele
        if (!esc) return jsonResponse({ error: 'Sem permissão.' }, 403);
        const { data, error } = await ponto
          .from('justificativas_ponto')
          .select('data_ref, tipo, perfil_id')
          .eq('empresa_id', perfil.empresa_id)
          .eq('status', 'aprovada')
          .gte('data_ref', inicio.slice(0, 10))
          .lte('data_ref', fim.slice(0, 10));
        if (error) return jsonResponse({ error: error.message }, 500);
        return jsonResponse({ abonos: (data || []).filter((a) => podeCuidarDe(esc, a.perfil_id)) });
      }

      // Se pediu de um perfil específico, precisa ser owner/rh; senão, retorna os do próprio.
      let alvoPerfil = perfil.id;
      if (body.perfilId && body.perfilId !== perfil.id) {
        if (!['owner', 'rh'].includes(perfil.papel)) {
          return jsonResponse({ error: 'Sem permissão.' }, 403);
        }
        alvoPerfil = body.perfilId;
      }
      const { data, error } = await ponto
        .from('justificativas_ponto')
        .select('data_ref, tipo')
        .eq('empresa_id', perfil.empresa_id)
        .eq('status', 'aprovada')
        .gte('data_ref', inicio.slice(0, 10))
        .lte('data_ref', fim.slice(0, 10))
        .eq('perfil_id', alvoPerfil);
      if (error) return jsonResponse({ error: error.message }, 500);
      return jsonResponse({ abonos: data || [] });
    }

    // ---- Banco de horas: saldo acumulado (positivo ou negativo) de um
    //      colaborador num período, somando (extra - atraso) de cada dia com
    //      jornada, ignorando dias abonados. A jornada vive no cadastro do
    //      colaborador (payload.colaboradores, no banco principal). ----
    if (action === 'banco_horas_saldo') {
      const inicio = body.inicioISO;
      const fim = body.fimISO;
      if (!inicio || !fim) return jsonResponse({ error: 'inicioISO e fimISO são obrigatórios.' }, 400);
      let alvoPerfil = perfil.id;
      if (body.perfilId && body.perfilId !== perfil.id) {
        if (!['owner', 'rh'].includes(perfil.papel)) {
          return jsonResponse({ error: 'Sem permissão.' }, 403);
        }
        alvoPerfil = body.perfilId;
      }

      // Jornada do colaborador (vem do blob principal).
      const { data: dadosRow } = await principalAdmin
        .from('dados_sistema')
        .select('payload')
        .eq('empresa_id', perfil.empresa_id)
        .maybeSingle();
      const colaboradores = dadosRow?.payload?.colaboradores || [];
      const colaborador = colaboradores.find((c: { perfilId: string }) => c.perfilId === alvoPerfil);
      const jornada = colaborador?.jornada || null;
      if (!jornada) return jsonResponse({ saldoMin: 0, semJornada: true });

      const { data: registros, error: errReg } = await ponto
        .from('registros_ponto')
        .select('tipo, registrado_em')
        .eq('empresa_id', perfil.empresa_id)
        .eq('perfil_id', alvoPerfil)
        .gte('registrado_em', inicio)
        .lt('registrado_em', fim)
        .order('registrado_em', { ascending: true });
      if (errReg) return jsonResponse({ error: errReg.message }, 500);

      const { data: abonos } = await ponto
        .from('justificativas_ponto')
        .select('data_ref')
        .eq('empresa_id', perfil.empresa_id)
        .eq('perfil_id', alvoPerfil)
        .eq('status', 'aprovada')
        .gte('data_ref', String(inicio).slice(0, 10))
        .lt('data_ref', String(fim).slice(0, 10));
      const diasAbonados = new Set<string>((abonos || []).map((a: { data_ref: string }) => a.data_ref));

      return jsonResponse({ saldoMin: calcularSaldoBancoHoras(registros || [], jornada, diasAbonados, dadosRow?.payload?.pontoEscala || null, alvoPerfil) });
    }

    // ---- Fechamento de competência (mês) — trava o período para
    //      justificativas/ajustes; só owner/rh fecha ou reabre. ----
    if (action === 'competencia_fechar') {
      if (!['owner', 'rh'].includes(perfil.papel)) {
        return jsonResponse({ error: 'Sem permissão para fechar competência.' }, 403);
      }
      const competencia = body.competencia; // 'AAAA-MM-01'
      if (!competencia) return jsonResponse({ error: 'competencia é obrigatória.' }, 400);
      const { error } = await ponto
        .from('competencias_fechadas')
        .insert({ empresa_id: perfil.empresa_id, competencia, fechado_por: perfil.id });
      if (error) {
        if (String(error.message).includes('duplicate') || String(error.code) === '23505') {
          return jsonResponse({ error: 'Esta competência já está fechada.' }, 409);
        }
        return jsonResponse({ error: error.message }, 500);
      }
      return jsonResponse({ ok: true });
    }

    if (action === 'competencia_reabrir') {
      if (!['owner', 'rh'].includes(perfil.papel)) {
        return jsonResponse({ error: 'Sem permissão para reabrir competência.' }, 403);
      }
      const { error } = await ponto
        .from('competencias_fechadas')
        .update({
          reaberto: true,
          reaberto_em: new Date().toISOString(),
          reaberto_por: perfil.id,
          motivo_reabertura: body.motivo || null,
        })
        .eq('empresa_id', perfil.empresa_id)
        .eq('competencia', body.competencia);
      if (error) return jsonResponse({ error: error.message }, 500);
      return jsonResponse({ ok: true });
    }

    if (action === 'competencia_status') {
      const { data, error } = await ponto
        .from('competencias_fechadas')
        .select('competencia, fechado_em, reaberto, reaberto_em, motivo_reabertura')
        .eq('empresa_id', perfil.empresa_id)
        .order('competencia', { ascending: false });
      if (error) return jsonResponse({ error: error.message }, 500);
      return jsonResponse({ competencias: data || [] });
    }

    return jsonResponse({ error: `Ação desconhecida: "${action}".` }, 400);
  } catch (e) {
    return jsonResponse({ error: String(e) }, 500);
  }
});

// =========================================================================
// COMO IMPLANTAR (passo a passo)
// =========================================================================
// 1) Primeiro rode sql-ponto-db/01-schema.sql no projeto Supabase NOVO
//    (separado), e guarde a Project URL + service_role key dele.
//
// 2) No projeto PRINCIPAL (o mesmo de sempre — mgkmvrgfmuexgxkuslur):
//      supabase functions deploy ponto
//
// 3) Configure os secrets desta função, com os dados do projeto NOVO de
//    ponto (não confundir com as chaves do projeto principal):
//      supabase secrets set PONTO_SUPABASE_URL=https://xxxxx.supabase.co
//      supabase secrets set PONTO_SUPABASE_SERVICE_ROLE_KEY=sua_service_role_key_do_projeto_de_ponto
//
//    SUPABASE_URL, SUPABASE_ANON_KEY e SUPABASE_SERVICE_ROLE_KEY do
//    projeto PRINCIPAL já existem automaticamente em toda Edge Function —
//    não precisam ser configuradas à mão.
//
// Alternativa sem terminal: painel do Supabase (projeto principal) →
// "Edge Functions" → "Create a new function" → nomeie "ponto" → cole este
// arquivo (a partir da linha "import") → em "Secrets", adicione
// PONTO_SUPABASE_URL e PONTO_SUPABASE_SERVICE_ROLE_KEY com os valores do
// projeto novo.
//
// -------------------------------------------------------------------------
// PARA O PONTO SEGURO (QR + selfie), além do acima, uma vez:
//   a) Projeto PRINCIPAL: rode sql/22-ponto-seguranca.sql.
//   b) Projeto de PONTO:  rode sql-ponto-db/02-seguranca-batida.sql e crie
//      um bucket de Storage PRIVADO chamado exatamente "selfies-ponto".
//   c) Reimplante esta função (deploy) para valer a nova lógica.
// Nenhum secret novo é necessário — esta função já usa as chaves existentes.
// =========================================================================
