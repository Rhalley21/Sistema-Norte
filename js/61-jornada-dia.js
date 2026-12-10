// =========================================================================
// JORNADA DO DIA (v0.137.0): sábado com horário próprio, folga avulsa e feriados da empresa.
// -------------------------------------------------------------------------
// Uma regra só, usada pelo bater ponto, pelo painel, pelos relatórios e (a mesma, copiada) pelo servidor
// (supabase/functions/ponto/index.ts, bloco "Jornada do dia"; um teste confere que as duas dão o mesmo resultado).
//
//   jornada.semana  (opcional): { '0': null, '1': {entrada, saida, almocoInicio, almocoFim}, ..., '6': {...} }
//                   0 = domingo ... 6 = sábado; null = não trabalha nesse dia. SEM "semana", vale o horário único em
//                   todos os dias (é como o sistema sempre funcionou: quem já está cadastrado não muda nada).
//   escala          (state.pontoEscala, só Administrador e RH gravam): { feriados: [{id, data, nome}],
//                   folgas: [{id, perfilId, data, motivo}] }
//
// Em dia que a pessoa não trabalha (descanso da semana, folga ou feriado) não existe atraso nem saída antecipada, e o
// que ela trabalhar conta como hora extra.
// =========================================================================

const DIAS_SEMANA = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

// 0 = domingo ... 6 = sábado, do dia civil AAAA-MM-DD (sem depender do fuso do aparelho).
function diaDaSemanaISO(diaISO) {
  const [a, m, d] = String(diaISO).slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d)).getUTCDay();
}

// A jornada que vale num dia para uma pessoa. Devolve null se a pessoa não tem jornada nenhuma.
// Motorista EM ROTA (v0.140.0): o RH marca o período em que a pessoa está viajando (escala.rotas). Nesses dias o
// dia continua com a jornada normal, mas sem batida não é falta: conta as horas da jornada do dia.
function rotaDoDia(escala, diaISO, perfilId) {
  const dia = String(diaISO).slice(0, 10);
  return (
    ((escala && escala.rotas) || []).find(
      (r) => r && perfilId && r.perfilId === perfilId && r.inicio <= dia && dia <= r.fim
    ) || null
  );
}
function jornadaDoDia(jornada, diaISO, escala, perfilId) {
  const jd = jornadaDoDiaBase(jornada, diaISO, escala, perfilId);
  if (!jd) return jd;
  const rota = rotaDoDia(escala, diaISO, perfilId);
  return rota ? { ...jd, emRota: true, obsRota: rota.obs || '' } : jd;
}
// Minutos que a jornada do dia manda trabalhar (saída − entrada − almoço).
function minutosDaJornadaDoDia(jd) {
  if (!jd || jd.trabalha === false || !jd.entrada || !jd.saida) return 0;
  const m = (h) => {
    const [a, b] = String(h).split(':').map(Number);
    return a * 60 + b;
  };
  const almoco = jd.almocoInicio && jd.almocoFim ? Math.max(0, m(jd.almocoFim) - m(jd.almocoInicio)) : 0;
  return Math.max(0, m(jd.saida) - m(jd.entrada) - almoco);
}
function jornadaDoDiaBase(jornada, diaISO, escala, perfilId) {
  if (!jornada) return null;
  const dia = String(diaISO).slice(0, 10);
  const tol = Number(jornada.toleranciaMin) || 0;
  const folgaDo = (motivo, extra = {}) => ({ trabalha: false, motivo, toleranciaMin: tol, ...extra });
  const feriado = ((escala && escala.feriados) || []).find((f) => f && f.data === dia);
  if (feriado) return folgaDo('feriado', { nomeFeriado: feriado.nome || 'Feriado' });
  const folga = ((escala && escala.folgas) || []).find(
    (f) => f && f.data === dia && perfilId && f.perfilId === perfilId
  );
  if (folga) return folgaDo('folga', { motivoFolga: folga.motivo || '' });
  if (jornada.semana && typeof jornada.semana === 'object') {
    const doDia = jornada.semana[String(diaDaSemanaISO(dia))];
    if (!doDia || !doDia.entrada || !doDia.saida) return folgaDo('descanso');
    return {
      trabalha: true,
      motivo: 'normal',
      entrada: doDia.entrada,
      saida: doDia.saida,
      almocoInicio: doDia.almocoInicio || '',
      almocoFim: doDia.almocoFim || '',
      toleranciaMin: tol,
    };
  }
  return {
    trabalha: true,
    motivo: 'normal',
    entrada: jornada.entrada,
    saida: jornada.saida,
    almocoInicio: jornada.almocoInicio || '',
    almocoFim: jornada.almocoFim || '',
    toleranciaMin: tol,
  };
}

// Texto curto de por que a pessoa não trabalha no dia (para a tela).
function textoFolga(jd) {
  if (!jd || jd.trabalha !== false) return '';
  if (jd.motivo === 'feriado') return `Feriado: ${jd.nomeFeriado}`;
  if (jd.motivo === 'folga') return jd.motivoFolga ? `Folga: ${jd.motivoFolga}` : 'Folga';
  return 'Dia de descanso';
}

// A semana-padrão do cadastro: segunda a sexta no horário informado, sábado só se tiver horário, domingo de descanso.
function semanaPadrao(base, sabado) {
  const util = {
    entrada: base.entrada,
    saida: base.saida,
    almocoInicio: base.almocoInicio || '',
    almocoFim: base.almocoFim || '',
  };
  const semana = { 0: null, 1: util, 2: { ...util }, 3: { ...util }, 4: { ...util }, 5: { ...util }, 6: null };
  if (sabado && sabado.entrada && sabado.saida) {
    semana[6] = {
      entrada: sabado.entrada,
      saida: sabado.saida,
      almocoInicio: sabado.almocoInicio || '',
      almocoFim: sabado.almocoFim || '',
    };
  }
  return semana;
}

// Resumo da jornada para listas ("Seg–Sex 08:00–17:00 · Sáb 08:00–12:00").
function resumoSemana(jornada) {
  if (!jornada) return 'Sem jornada';
  if (!jornada.semana) {
    const almoco =
      jornada.almocoInicio && jornada.almocoFim ? ` · almoço ${jornada.almocoInicio}–${jornada.almocoFim}` : '';
    return `${jornada.entrada || '08:00'}–${jornada.saida || '17:00'}${almoco}`;
  }
  const abrev = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  const chave = (d) => (d ? `${d.entrada}–${d.saida}` : '');
  const grupos = [];
  for (const i of [1, 2, 3, 4, 5, 6, 0]) {
    const d = jornada.semana[String(i)];
    const k = chave(d);
    if (!k) continue;
    const ult = grupos[grupos.length - 1];
    if (ult && ult.k === k && ult.fim === (i === 0 ? 6 : i - 1)) {
      ult.fim = i;
    } else grupos.push({ k, ini: i, fim: i });
  }
  if (!grupos.length) return 'Sem dias de trabalho';
  const folgas = [1, 2, 3, 4, 5, 6, 0].filter((i) => !chave(jornada.semana[String(i)])).map((i) => abrev[i]);
  return (
    grupos.map((g) => `${g.ini === g.fim ? abrev[g.ini] : `${abrev[g.ini]}–${abrev[g.fim]}`} ${g.k}`).join(' · ') +
    (folgas.length ? ` · folga ${folgas.join(', ')}` : '')
  );
}

// Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher, calendário gregoriano).
function domingoDePascoa(ano) {
  const a = ano % 19;
  const b = Math.floor(ano / 100);
  const c = ano % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31);
  const dia = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(ano, mes - 1, dia));
}

// Feriados nacionais do ano (lei federal). Carnaval e Corpus Christi são ponto facultativo nacional e ficam de fora:
// a empresa acrescenta à mão se der folga nesses dias, junto com os feriados do estado e da cidade.
function feriadosNacionais(ano) {
  const p = (m, d) => `${ano}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const sf = new Date(domingoDePascoa(ano).getTime() - 2 * 86400000); // data civil em UTC: não depende do fuso
  const sexta = p(sf.getUTCMonth() + 1, sf.getUTCDate());
  return [
    { data: p(1, 1), nome: 'Confraternização Universal' },
    { data: sexta, nome: 'Sexta-feira Santa' },
    { data: p(4, 21), nome: 'Tiradentes' },
    { data: p(5, 1), nome: 'Dia do Trabalho' },
    { data: p(9, 7), nome: 'Independência do Brasil' },
    { data: p(10, 12), nome: 'Nossa Senhora Aparecida' },
    { data: p(11, 2), nome: 'Finados' },
    { data: p(11, 15), nome: 'Proclamação da República' },
    { data: p(11, 20), nome: 'Dia Nacional de Zumbi e da Consciência Negra' },
    { data: p(12, 25), nome: 'Natal' },
  ].sort((x, y) => x.data.localeCompare(y.data));
}
