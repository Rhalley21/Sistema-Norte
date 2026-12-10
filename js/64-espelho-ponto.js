// =========================================================================
// ESPELHO DE PONTO DO MÊS (v0.139.0)
// -------------------------------------------------------------------------
// Na Conferência de Ponto (Administrador e RH): escolhe o mês e gera um PDF com UMA PÁGINA POR PESSOA (todo mundo
// ativo, ou uma pessoa só), com as batidas de cada dia, horas, atrasos, extras, faltas e as linhas de assinatura.
// O RH imprime no fim do mês e cada um assina.
// A conta de cada dia é a MESMA das outras telas: jornada do dia (js/61: sábado, folga, feriado), horas com almoço
// descontado e atraso/extra (js/29). As batidas vêm da função "ponto" (ação "semana", que aceita qualquer período).
// =========================================================================

const DIAS_ABREV = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const NOMES_MES = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];
const TIPOS_ABONO = {
  atestado: 'Atestado',
  falta: 'Falta justificada',
  atraso_saida: 'Atraso/saída justificados',
  ajuste_ponto: 'Ajuste de ponto',
};

let _espelhoGerando = false;

function horaCurtaLocal(iso) {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
function mesAnteriorISO(hojeISO) {
  const [a, m] = hojeISO.split('-').map(Number);
  return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, '0')}`;
}
function textoCompetencia(comp) {
  const [a, m] = comp.split('-').map(Number);
  return `${NOMES_MES[m - 1]}/${a}`;
}

// Monta o espelho de UMA pessoa num mês. Puro (sem tela): fácil de testar.
//   registros: batidas da pessoa no mês [{tipo, registrado_em}]
//   abonos: Map/obj dia -> tipo da justificativa aprovada
//   hojeISO: dias depois de hoje não contam falta
function montarEspelho({ jornada, perfilId, admissao, registros, abonos, competencia, escala, hojeISO }) {
  const [ano, mes] = competencia.split('-').map(Number);
  const diasNoMes = new Date(ano, mes, 0).getDate();
  const porDia = {};
  (registros || [])
    .slice()
    .sort((a, b) => a.registrado_em.localeCompare(b.registrado_em))
    .forEach((r) => {
      const dia = diaLocalDoRegistro(r.registrado_em);
      (porDia[dia] = porDia[dia] || []).push(r);
    });
  const totais = { trabalhadoMin: 0, atrasoMin: 0, extraMin: 0, faltas: 0, incompletos: 0, diasTrabalhados: 0 };
  const linhas = [];
  for (let d = 1; d <= diasNoMes; d++) {
    const dia = `${competencia}-${String(d).padStart(2, '0')}`;
    const doDia = porDia[dia] || [];
    const jd = jornada ? jornadaDoDia(jornada, dia, escala, perfilId) : null;
    const abono = abonos ? abonos[dia] : null;
    const marcacoes = doDia.map((r) => horaCurtaLocal(r.registrado_em));
    const linha = {
      dia,
      diaSemana: DIAS_ABREV[diaDaSemanaISO(dia)],
      marcacoes,
      trabalhado: '',
      atraso: '',
      extra: '',
      obs: '',
    };
    const obs = [];
    if (jd && jd.trabalha === false) obs.push(textoFolga(jd));
    if (jd && jd.emRota) obs.push(jd.obsRota ? `Em rota: ${jd.obsRota}` : 'Em rota');
    if (abono) obs.push(TIPOS_ABONO[abono] || 'Abonado');
    if (doDia.length) {
      totais.diasTrabalhados++;
      const min = Math.round(minutosLiquidosDia(doDia, jd));
      totais.trabalhadoMin += min;
      linha.trabalhado = formatarMinutos(min);
      if (doDia.length % 2 === 1) {
        totais.incompletos++;
        obs.push('Marcação incompleta');
      }
      const an = jd ? analisarDiaVsJornada(doDia, jd, !!abono) : null;
      if (an) {
        if (an.atrasoMin > 0) {
          totais.atrasoMin += Math.round(an.atrasoMin);
          linha.atraso = formatarMinutos(Math.round(an.atrasoMin));
        }
        if (an.extraMin > 0) {
          totais.extraMin += Math.round(an.extraMin);
          linha.extra = formatarMinutos(Math.round(an.extraMin));
        }
      }
    } else if (jd && jd.emRota && jd.trabalha !== false) {
      // motorista em rota (marcado pelo RH) e sem batida: conta as horas da jornada do dia, sem falta
      const min = minutosDaJornadaDoDia(jd);
      totais.trabalhadoMin += min;
      totais.diasEmRota = (totais.diasEmRota || 0) + 1;
      linha.trabalhado = formatarMinutos(min);
    } else if (jd && jd.trabalha !== false && !abono && dia <= hojeISO && (!admissao || dia >= admissao)) {
      // cadastro antigo (sem a semana): fim de semana não conta falta
      const fimDeSemana = !jornada.semana && [0, 6].includes(diaDaSemanaISO(dia));
      if (!fimDeSemana) {
        totais.faltas++;
        obs.push('Sem marcação');
      }
    }
    linha.obs = obs.join(' · ');
    linhas.push(linha);
  }
  return { linhas, totais };
}

// Pessoas do espelho: ativas, com acesso (as batidas são da conta), em ordem de nome.
function pessoasDoEspelho() {
  return (state.colaboradores || [])
    .filter((c) => !c.inativo && !c.anonimizado && c.perfilId)
    .filter((c) => typeof noMeuEscopoDoPonto !== 'function' || noMeuEscopoDoPonto(c)) // responsável de filial: só a filial
    .sort((a, b) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR'));
}

function renderCardEspelhoPonto() {
  const pessoas = pessoasDoEspelho();
  const padrao = hojeLocalISO().slice(0, 7); // o mês atual (o anterior se escolhe no campo)
  return `
    <div class="card">
      <h3>Espelho de ponto do mês <small>Uma página por pessoa, com as batidas e o espaço para assinar</small></h3>
      <div class="grid3" style="align-items:end;">
        <div class="field" style="margin:0;"><label for="esp_mes">Mês</label><input id="esp_mes" type="month" value="${padrao}" max="${hojeLocalISO().slice(0, 7)}" /></div>
        <div class="field" style="margin:0;"><label for="esp_pessoa">Quem</label>
          <select id="esp_pessoa"><option value="todos">Todos (${pessoas.length})</option>${pessoas
            .map((c) => `<option value="${c.perfilId}">${escaparHtml(c.nome)}</option>`)
            .join('')}</select></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn btn-primary" onclick="gerarEspelhoPonto('imprimir')">Imprimir</button>
          <button class="btn btn-ghost" onclick="gerarEspelhoPonto('baixar')">Baixar PDF</button>
        </div>
      </div>
    </div>`;
}

async function gerarEspelhoPonto(modo) {
  if (_espelhoGerando) return;
  const competencia = document.getElementById('esp_mes')?.value || '';
  const escolha = document.getElementById('esp_pessoa')?.value || 'todos';
  if (!/^\d{4}-\d{2}$/.test(competencia)) return showToast('Escolha o mês.');
  const pessoas = pessoasDoEspelho().filter((c) => escolha === 'todos' || c.perfilId === escolha);
  if (!pessoas.length) return showToast('Ninguém com acesso ao ponto para gerar o espelho.');
  _espelhoGerando = true;
  showToast('Gerando o espelho de ponto…');
  try {
    const [a, m] = competencia.split('-').map(Number);
    const inicio = new Date(a, m - 1, 1);
    const fim = new Date(a, m, 1);
    const [resp, respAbonos] = await Promise.all([
      sb.functions.invoke('ponto', {
        body: { action: 'semana', inicioISO: inicio.toISOString(), fimISO: fim.toISOString() },
      }),
      sb.functions.invoke('ponto', {
        body: {
          action: 'justificativa_abonos',
          inicioISO: inicio.toISOString(),
          fimISO: fim.toISOString(),
          todaEmpresa: true,
        },
      }),
    ]);
    if (resp.error || resp.data?.error) {
      showToast('Não foi possível carregar as batidas do mês.');
      return;
    }
    const porPerfil = {};
    (resp.data.registros || []).forEach((r) => (porPerfil[r.perfil_id] = porPerfil[r.perfil_id] || []).push(r));
    const totalBatidas = pessoas.reduce((t, c) => t + (porPerfil[c.perfilId] || []).length, 0);
    if (
      !totalBatidas &&
      !confirm(
        `Não tem nenhuma batida em ${textoCompetencia(competencia)} para ${pessoas.length === 1 ? pessoas[0].nome : 'essas pessoas'}. Confira se o mês está certo. Gerar mesmo assim (com as folhas em branco)?`
      )
    )
      return;
    const abonos = {};
    if (!respAbonos.error && respAbonos.data && !respAbonos.data.error)
      (respAbonos.data.abonos || []).forEach(
        (x) => ((abonos[x.perfil_id] = abonos[x.perfil_id] || {})[x.data_ref] = x.tipo)
      );

    await garantirJsPDF();
    const doc = desenharEspelhosPDF(
      pessoas.map((c) => ({
        colab: c,
        espelho: montarEspelho({
          jornada: c.jornada || null,
          perfilId: c.perfilId,
          admissao: c.admissao || '',
          registros: porPerfil[c.perfilId] || [],
          abonos: abonos[c.perfilId] || {},
          competencia,
          escala: state.pontoEscala,
          hojeISO: hojeLocalISO(),
        }),
      })),
      competencia
    );
    registrarAuditoria('ponto.espelho_gerado', { competencia, pessoas: pessoas.length, modo });
    if (modo === 'imprimir') {
      doc.autoPrint();
      const janela = window.open(doc.output('bloburl'), '_blank');
      if (!janela) {
        doc.save(`espelho_ponto_${competencia}.pdf`);
        showToast('O navegador bloqueou a janela de impressão: o PDF foi baixado. Abra e imprima.');
      }
    } else {
      doc.save(
        `espelho_ponto_${competencia}${pessoas.length === 1 ? '_' + semAcentoArquivo(pessoas[0].nome) : ''}.pdf`
      );
      showToast('Espelho de ponto baixado.');
    }
  } catch (e) {
    console.error('Espelho de ponto', e);
    showToast('Não foi possível gerar o espelho de ponto.');
  } finally {
    _espelhoGerando = false;
  }
}
function semAcentoArquivo(t) {
  return String(t || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 40);
}

function desenharEspelhosPDF(itens, competencia) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const cor =
    typeof hexParaRgb === 'function'
      ? hexParaRgb(state.configuracoes?.identidadeVisual?.corPrimaria || '#092646')
      : [9, 38, 70];
  const emp = state.empresa || {};
  const cargoDe = (c) => c.funcao || (state.cargos || []).find((x) => x.id === c.cargoId)?.nome || '';
  itens.forEach(({ colab, espelho }, i) => {
    if (i > 0) doc.addPage();
    // Cabeçalho
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.text('Espelho de ponto', 12, 14);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text(`${emp.razaoSocial || emp.nomeFantasia || ''}${emp.cnpj ? `  ·  CNPJ ${emp.cnpj}` : ''}`, 12, 19);
    doc.text(`Competência: ${textoCompetencia(competencia)}`, 12, 24);
    if (typeof desenharLogoNoPDF === 'function') desenharLogoNoPDF(doc, 168, 7, 30, 16);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text(colab.nome || '', 12, 32);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    const linhaInfo = [
      cargoDe(colab) && `Função: ${cargoDe(colab)}`,
      colab.admissao && `Admissão: ${String(colab.admissao).split('-').reverse().join('/')}`,
      `Jornada: ${typeof resumoSemana === 'function' ? resumoSemana(colab.jornada) : ''}`,
    ]
      .filter(Boolean)
      .join('   ·   ');
    doc.text(doc.splitTextToSize(linhaInfo, 186), 12, 37);

    // Dias
    const maxMarc = Math.max(4, ...espelho.linhas.map((l) => l.marcacoes.length));
    const colsMarc = Math.min(6, maxMarc % 2 ? maxMarc + 1 : maxMarc);
    const rotMarc = Array.from(
      { length: colsMarc },
      (_, k) => `${k % 2 ? 'Saída' : 'Entrada'} ${Math.floor(k / 2) + 1}`
    );
    const corpo = espelho.linhas.map((l) => {
      const marc = l.marcacoes.slice(0, colsMarc);
      if (l.marcacoes.length > colsMarc) marc[colsMarc - 1] += ` (+${l.marcacoes.length - colsMarc})`;
      while (marc.length < colsMarc) marc.push('');
      return [
        `${l.dia.slice(8, 10)}/${l.dia.slice(5, 7)}`,
        l.diaSemana,
        ...marc,
        l.trabalhado,
        l.atraso,
        l.extra,
        l.obs,
      ];
    });
    const fimDeSemanaOuFolga = espelho.linhas.map((l) => /Feriado|Folga|Dia de descanso/.test(l.obs));
    doc.autoTable({
      startY: 42,
      head: [['Data', 'Dia', ...rotMarc, 'Horas', 'Atraso', 'Extra', 'Observação']],
      body: corpo,
      theme: 'grid',
      margin: { left: 12, right: 12 },
      styles: {
        fontSize: 7.2,
        cellPadding: 1.05,
        halign: 'center',
        valign: 'middle',
        lineColor: [205, 210, 218],
        lineWidth: 0.15,
      },
      headStyles: { fillColor: cor, textColor: 255, fontSize: 7, fontStyle: 'bold' },
      columnStyles: { [colsMarc + 5]: { halign: 'left', cellWidth: 38 } },
      didParseCell: (h) => {
        if (h.section === 'body' && fimDeSemanaOuFolga[h.row.index]) h.cell.styles.fillColor = [242, 244, 247];
        if (h.section === 'body' && h.column.index === colsMarc + 3 && h.cell.raw)
          h.cell.styles.textColor = [181, 72, 47];
        if (h.section === 'body' && h.column.index === colsMarc + 4 && h.cell.raw)
          h.cell.styles.textColor = [31, 122, 77];
      },
    });

    // Totais
    const t = espelho.totais;
    let y = doc.lastAutoTable.finalY + 5;
    doc.autoTable({
      startY: y,
      head: [
        ['Horas trabalhadas', 'Atrasos', 'Horas extras', 'Saldo do mês', 'Faltas (dias)', 'Marcações incompletas'],
      ],
      body: [
        [
          formatarMinutos(t.trabalhadoMin),
          formatarMinutos(t.atrasoMin),
          formatarMinutos(t.extraMin),
          `${t.extraMin - t.atrasoMin < 0 ? '-' : ''}${formatarMinutos(Math.abs(t.extraMin - t.atrasoMin))}`,
          String(t.faltas),
          String(t.incompletos),
        ],
      ],
      theme: 'grid',
      margin: { left: 12, right: 12 },
      styles: {
        fontSize: 8,
        halign: 'center',
        cellPadding: 1.6,
        fontStyle: 'bold',
        lineColor: [205, 210, 218],
        lineWidth: 0.15,
      },
      headStyles: { fillColor: [235, 238, 243], textColor: 30, fontSize: 7, fontStyle: 'normal' },
    });

    // Assinaturas
    y = Math.max(doc.lastAutoTable.finalY + 8, 262);
    if (y > 272) {
      doc.addPage();
      y = 30;
    }
    doc.setFontSize(7.5);
    doc.setTextColor(70);
    doc.text('Declaro que as marcações acima conferem com os horários que trabalhei neste mês.', 12, y);
    doc.setTextColor(0);
    doc.setDrawColor(120);
    doc.line(12, y + 16, 95, y + 16);
    doc.line(115, y + 16, 198, y + 16);
    doc.setFontSize(8);
    doc.text(colab.nome || 'Colaborador', 12, y + 20);
    doc.text('Responsável / RH', 115, y + 20);
    doc.setFontSize(7);
    doc.setTextColor(120);
    doc.text(`Gerado em ${new Date().toLocaleString('pt-BR')} · ${i + 1} de ${itens.length} pessoas`, 12, 290);
    doc.setTextColor(0);
  });
  return doc;
}
