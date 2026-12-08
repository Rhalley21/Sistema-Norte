/* =========================================================
   SUPER ADMIN — licenciamento de novas Empresas
   -----------------------------------------------------------
   Tela visível só pra quem está na tabela `super_admins` (o dono da
   plataforma NORTE — Instituto INETRIS). Diferente de tudo mais no
   sistema, aqui NÃO se trabalha com o `state` normal (que é sempre
   isolado por empresa_id) — as consultas aqui são feitas direto ao
   Supabase, sem passar pelo blob de estado de uma Empresa específica.
   ========================================================= */
let _superAdminCarregando = false;
let _superAdminJaCarregou = false; // BUG CORRIGIDO abaixo (ver pageSuperAdmin)
let _superAdminEmpresas = [];
let _superAdminAssinaturas = []; // cobrança por link: a situação de cada empresa (só carrega com a cobrança ligada)
let _superAdminPagamentos = []; // cobrança por link: os pagamentos confirmados (a prova), só carrega com a cobrança ligada
let _superAdminCodigos = [];
let _superAdminMetricas = null;
let _superAdminPayloads = [];
let _superAdminSolicitacoes = [];
let _superAdminSolicitacoesContratacao = [];
let _superAdminChamados = [];
let _superAdminRotinas = null; // { diaria, chamados } (ISO) ou { indisponivel: true }

// Estado de uma rotina agendada: 'nunca' (talvez nem tenha sido agendada), 'ok' ou 'atrasada'.
function rotinaStatus(ultimaISO, limiteHoras, agora = Date.now()) {
  if (!ultimaISO) return 'nunca';
  return agora - new Date(ultimaISO).getTime() <= limiteHoras * 3600000 ? 'ok' : 'atrasada';
}

function rotinasStatusHtml() {
  const r = _superAdminRotinas;
  const linha = (titulo, detalhe, ultima, limiteHoras) => {
    const st = rotinaStatus(ultima, limiteHoras);
    const marca =
      st === 'ok'
        ? '<span class="pill pill-alavancar">rodando</span>'
        : st === 'atrasada'
          ? '<span class="pill pill-iniciar">atrasada</span>'
          : '<span class="pill pill-iniciar">nunca rodou</span>';
    const quando = ultima
      ? `última execução: ${new Date(ultima).toLocaleString('pt-BR')}`
      : 'nenhuma execução registrada — provavelmente ainda não foi agendada';
    return `<div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:8px 0;border-top:1px solid var(--line);"><div><b>${titulo}</b><div class="small-muted" style="font-size:12.5px;">${detalhe}</div></div><div style="text-align:right;">${marca}<div class="small-muted" style="font-size:12px;margin-top:2px;">${quando}</div></div></div>`;
  };
  return `<div class="card">
    <h3>Rotinas automáticas <small>rodam sozinhas no servidor — sem elas, lembretes e prazos só acontecem quando alguém abre uma tela</small></h3>
    ${
      !r || r.indisponivel
        ? '<div class="empty">Não foi possível consultar as rotinas. Confira se a função <b>rotinas-agendadas</b> foi implantada (docs/ROTINAS-AGENDADAS.md).</div>'
        : linha(
            'Rotina diária (8h)',
            'Lembretes de prazo das avaliações · escalonamento de justificativas do Ponto · prazo do banco de talentos · limpeza',
            r.diaria,
            26
          ) +
          linha(
            'Rotina de chamados (de hora em hora)',
            'Lembrar a equipe de chamados parados (com o assistente de IA ligado: também encerra chamados sem retorno e envia o resumo diário)',
            r.chamados,
            3
          )
    }
  </div>`;
}
let _superAdminNovoRotulo = '';
let _superAdminNovoPonto = false; // escolha sim/não do módulo Ponto pra empresa que usar este código

async function carregarDadosSuperAdmin() {
  _superAdminCarregando = true;
  render();
  await carregarSomentePontoSuperAdmin(); // à parte: não atrapalha a lista se o SQL 48 ainda não foi rodado
  const [
    { data: empresas, error: erroEmpresas },
    { data: codigos, error: erroCodigos },
    { data: payloads, error: erroPayloads },
    { data: solicitacoes },
    { data: solicitacoesContratacao },
    { data: chamados },
    { data: assinaturasCobranca },
    { data: pagamentosCobranca },
  ] = await Promise.all([
    sb
      .from('empresas')
      .select('id, nome_fantasia, cnpj, acesso_suspenso, suspensa_em, created_at, trial_ate, is_pagante')
      .order('created_at', { ascending: false }),
    sb
      .from('codigos_licenca_empresa')
      .select('id, codigo, nome_empresa_sugerido, usado, empresa_id, criado_em, usado_em, ponto_habilitado, trial_dias')
      .order('criado_em', { ascending: false }),
    // Métricas agregadas: os dados operacionais de cada Empresa vivem dentro
    // do "payload" (blob JSON), não em tabelas separadas — por isso a
    // consulta é direto em dados_sistema. Precisa da política de leitura
    // nova (ver sql/13-metricas-super-admin.sql).
    sb.from('dados_sistema').select('empresa_id, payload, atualizado_em'),
    sb
      .from('solicitacoes_teste')
      .select('id, nome_solicitante, email, nome_empresa, telefone, status, codigo_gerado, criado_em')
      .order('criado_em', { ascending: false }),
    sb
      .from('solicitacoes_contratacao')
      .select('id, nome_solicitante, email, nome_empresa, telefone, plano_desejado, observacoes, status, criado_em')
      .order('criado_em', { ascending: false }),
    sb
      .from('chamados_suporte')
      .select(
        'id, empresa_id, nome_solicitante, email, assunto, mensagem, status, resposta, criado_em, respondido_por_ia, feedback_cliente'
      )
      .order('criado_em', { ascending: false }),
    cobrancaLigada()
      ? sb
          .from('assinaturas')
          .select(
            'empresa_id, plano, status, primeira_cobranca_centavos, primeira_cobranca_em, proxima_cobranca_em, ultima_cobranca_em'
          )
      : Promise.resolve({ data: [] }),
    cobrancaLigada()
      ? sb
          .from('cobrancas')
          .select(
            'empresa_id, ciclo, valor_centavos, valor_pago_centavos, paga_em, capture_method, transaction_nsu, origem_confirmacao'
          )
          .eq('status', 'paga')
          .order('paga_em', { ascending: false })
          .limit(2000)
      : Promise.resolve({ data: [] }),
  ]);
  _superAdminSolicitacoes = solicitacoes || [];
  _superAdminAssinaturas = assinaturasCobranca || [];
  _superAdminPagamentos = pagamentosCobranca || [];
  _superAdminSolicitacoesContratacao = solicitacoesContratacao || [];
  _superAdminChamados = chamados || [];
  // Não bloqueia o painel: se a função ainda não existe, só mostra o aviso.
  sb.functions
    .invoke('rotinas-agendadas', { body: { action: 'status' } })
    .then(({ data, error }) => {
      _superAdminRotinas = !error && data && !data.error ? data : { indisponivel: true };
      render();
    })
    .catch(() => {
      _superAdminRotinas = { indisponivel: true };
    });
  if (erroEmpresas || erroCodigos || erroPayloads)
    showToast(
      'Não foi possível carregar os dados: ' + (erroEmpresas?.message || erroCodigos?.message || erroPayloads?.message)
    );
  _superAdminEmpresas = empresas || [];
  _superAdminCodigos = codigos || [];

  const listaPayloads = payloads || [];
  _superAdminPayloads = listaPayloads;
  _superAdminMetricas = {
    empresasAtivas: _superAdminEmpresas.filter((e) => !e.acesso_suspenso).length,
    empresasSuspensas: _superAdminEmpresas.filter((e) => e.acesso_suspenso).length,
    totalColaboradores: listaPayloads.reduce((soma, d) => soma + (d.payload?.colaboradores?.length || 0), 0),
    totalCiclosAbertos: listaPayloads.reduce(
      (soma, d) => soma + (d.payload?.ciclos?.filter((c) => c.estado !== 'Encerrado').length || 0),
      0
    ),
    totalCiclosEncerrados: listaPayloads.reduce(
      (soma, d) => soma + (d.payload?.ciclos?.filter((c) => c.estado === 'Encerrado').length || 0),
      0
    ),
  };
  const analytics = calcularAnalyticsPorEmpresa();
  const media = (campo) => {
    const valores = analytics.map((a) => a[campo]).filter((v) => v !== null);
    return valores.length ? Math.round(valores.reduce((a, b) => a + b, 0) / valores.length) : null;
  };
  _superAdminMetricas.taxaChurn = _superAdminEmpresas.length
    ? Math.round((analytics.filter((a) => a.emChurn).length / _superAdminEmpresas.length) * 100)
    : 0;
  _superAdminMetricas.engajamentoMedio = media('taxaConclusao');
  _superAdminMetricas.adocaoPDIMedia = media('taxaAdocaoPDI');

  _superAdminCarregando = false;
  _superAdminJaCarregou = true;
  render();
}

/* ---------- Analytics entre Empresas-clientes ----------
   Calcula, por empresa, indicadores de churn, engajamento no ciclo,
   adoção de PDI e um "score de maturidade" comparativo — tudo a partir
   dos mesmos payloads já carregados (sem consulta nova ao banco). */
function calcularAnalyticsPorEmpresa() {
  return _superAdminEmpresas.map((e) => {
    const registro = _superAdminPayloads.find((p) => p.empresa_id === e.id);
    const payload = registro?.payload || {};
    const colaboradores = payload.colaboradores || [];
    const ciclos = payload.ciclos || [];
    const colaboradoresAtivos = colaboradores.filter((c) => !c.inativo);

    const ciclosEncerrados = ciclos.filter((c) => c.estado === 'Encerrado');
    const taxaConclusao = ciclos.length ? Math.round((ciclosEncerrados.length / ciclos.length) * 100) : null;

    const ciclosComDiagnostico = ciclos.filter((c) => c.diagnostico);
    const ciclosComPDIAtivo = ciclosComDiagnostico.filter(
      (c) => (c.pdiDesenvolvimento || []).length || c.pdiMentalidade
    );
    const taxaAdocaoPDI = ciclosComDiagnostico.length
      ? Math.round((ciclosComPDIAtivo.length / ciclosComDiagnostico.length) * 100)
      : null;

    const pdisAprovados = ciclos.filter((c) => c.pdiAprovado).length;
    const taxaAprovacaoPDI = ciclosComPDIAtivo.length
      ? Math.round((pdisAprovados / ciclosComPDIAtivo.length) * 100)
      : null;

    // Cobertura: quantos colaboradores ativos já participaram de algum ciclo alguma vez.
    const colaboradoresComCiclo = new Set(ciclos.map((c) => c.colaboradorId));
    const taxaCobertura = colaboradoresAtivos.length
      ? Math.round(
          (colaboradoresAtivos.filter((c) => colaboradoresComCiclo.has(c.id)).length / colaboradoresAtivos.length) * 100
        )
      : null;

    // Última atividade registrada (proxy de engajamento recente).
    const ultimaAtividade = registro?.atualizado_em ? new Date(registro.atualizado_em) : null;
    const diasDesdeUltimaAtividade = ultimaAtividade
      ? Math.round((Date.now() - ultimaAtividade.getTime()) / (1000 * 60 * 60 * 24))
      : null;

    // Churn: suspensa ou com pagamento cancelado.
    const statusPagamento = payload.empresa?.faturamento?.statusPagamento;
    const emChurn = !!e.acesso_suspenso || statusPagamento === 'Cancelado';

    // Score de maturidade (0-100): média simples dos indicadores disponíveis
    // (RN da metodologia não define isso — é um indicador de produto nosso,
    // só pra comparar tenants entre si, não é nenhuma regra oficial).
    const indicadoresValidos = [taxaConclusao, taxaAdocaoPDI, taxaCobertura].filter((v) => v !== null);
    const scoreMaturidade = indicadoresValidos.length
      ? Math.round(indicadoresValidos.reduce((a, b) => a + b, 0) / indicadoresValidos.length)
      : null;

    return {
      id: e.id,
      nome: e.nome_fantasia || '(sem nome)',
      totalColaboradores: colaboradoresAtivos.length,
      totalCiclos: ciclos.length,
      taxaConclusao,
      taxaAdocaoPDI,
      taxaAprovacaoPDI,
      taxaCobertura,
      diasDesdeUltimaAtividade,
      emChurn,
      scoreMaturidade,
    };
  });
}

function gerarCodigoLicencaLetras() {
  // Código legível, fácil de ditar/copiar por telefone ou WhatsApp pro cliente.
  // BUG DE SEGURANÇA CORRIGIDO: Math.random() não é criptograficamente
  // seguro. Como esse código dá acesso pra criar uma Empresa nova na
  // plataforma, usamos crypto.getRandomValues() — a mesma família segura
  // já usada em uid() (via crypto.randomUUID()).
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sem 0/O/1/I pra evitar confusão
  const bytes = new Uint8Array(8);
  (window.crypto || window.msCrypto).getRandomValues(bytes);
  let c = 'NORTE-';
  for (let i = 0; i < 8; i++) {
    if (i === 4) c += '-';
    c += chars[bytes[i] % chars.length];
  }
  return c;
}

async function apagarDadosEmpresa(empresaId, nomeEmpresa) {
  // Dupla confirmação: exclusão é irreversível. Pede pra digitar o nome.
  const digitado = prompt(
    `ATENÇÃO: isto vai APAGAR PERMANENTEMENTE todos os dados de "${nomeEmpresa}" (colaboradores, cargos, ciclos, tudo). Não dá pra desfazer.\n\nPara confirmar, digite o nome da empresa exatamente:`
  );
  if (digitado === null) return;
  if (digitado.trim() !== (nomeEmpresa || '').trim()) {
    showToast('Nome não confere. Exclusão cancelada.');
    return;
  }
  const { error } = await sb.rpc('super_admin_apagar_empresa', { p_empresa_id: empresaId });
  if (error) {
    showToast('Falha ao apagar: ' + error.message);
    return;
  }
  showToast(`Dados de "${nomeEmpresa}" apagados.`);
  await carregarDadosSuperAdmin();
}

async function aprovarSolicitacaoTeste(solicitacaoId) {
  const s = _superAdminSolicitacoes.find((x) => x.id === solicitacaoId);
  if (!s) return;
  const codigo = gerarCodigoLicencaLetras();
  // Gera um código de licença marcado como teste (7 dias). Quando a pessoa
  // se cadastrar com ele, a empresa nasce com trial_ate = agora + 7 dias
  // (ver a trigger em sql/24-teste-gratis.sql).
  const { error: erroCodigo } = await sb.from('codigos_licenca_empresa').insert({
    codigo,
    nome_empresa_sugerido: s.nome_empresa,
    criado_por: meuPerfilId,
    trial_dias: 7,
  });
  if (erroCodigo) {
    showToast('Não foi possível gerar o código: ' + erroCodigo.message);
    return;
  }
  const { error: erroUpd } = await sb
    .from('solicitacoes_teste')
    .update({
      status: 'aprovada',
      codigo_gerado: codigo,
      decidido_em: new Date().toISOString(),
      decidido_por: meuPerfilId,
    })
    .eq('id', solicitacaoId);
  if (erroUpd) {
    showToast('Código gerado, mas falha ao atualizar a solicitação: ' + erroUpd.message);
  }

  // E-mail pra pessoa com o código e o passo a passo pra entrar no teste.
  sb.functions
    .invoke('enviar-email', {
      body: {
        destinatario: s.email,
        assunto: 'Seu teste grátis do INETRIS foi liberado 🎉',
        corpoHtml: `<p>Olá, ${escaparHtml(s.nome_solicitante)}!</p>
          <p>Seu teste grátis de 7 dias da plataforma INETRIS (Sistema de Gestão de Pessoas) foi liberado para a empresa <b>${escaparHtml(s.nome_empresa)}</b>.</p>
          <p>Para começar, acesse o sistema, clique em <b>Cadastrar</b> e use este código de licença:</p>
          <p style="font-size:20px;font-weight:bold;letter-spacing:1px;">${codigo}</p>
          <p>O teste vale por 7 dias a partir do seu cadastro. Qualquer dúvida, é só responder este e-mail.</p>
          <p>Instituto INETRIS</p>`,
      },
    })
    .catch(() => {});

  showToast(`Solicitação aprovada. Código ${codigo} gerado e e-mail enviado para ${s.email}.`);
  await carregarDadosSuperAdmin();
}

async function recusarSolicitacaoTeste(solicitacaoId) {
  if (!confirm('Recusar esta solicitação de teste?')) return;
  await sb
    .from('solicitacoes_teste')
    .update({ status: 'recusada', decidido_em: new Date().toISOString(), decidido_por: meuPerfilId })
    .eq('id', solicitacaoId);
  showToast('Solicitação recusada.');
  await carregarDadosSuperAdmin();
}

async function atualizarStatusContratacao(solicitacaoId) {
  const select = document.getElementById(`sc_status_${solicitacaoId}`);
  if (!select) return;
  const { error } = await sb
    .from('solicitacoes_contratacao')
    .update({ status: select.value, decidido_em: new Date().toISOString(), decidido_por: meuPerfilId })
    .eq('id', solicitacaoId);
  if (error) {
    console.error('Falha ao atualizar status da contratação', error);
    showToast('Não foi possível salvar. Verifique se a migration 30 foi aplicada.');
    return;
  }
  showToast('Status atualizado.');
  await carregarDadosSuperAdmin();
}

// Os mesmos 4 status do banco (sql/38) — um teste confere que não saem de sincronia.
const STATUS_CHAMADO_LABEL = {
  aberto: 'Aberto',
  respondido_ia: 'Respondido (IA)',
  em_andamento: 'Em andamento',
  resolvido: 'Resolvido',
};

async function atualizarChamadoSuporte(chamadoId) {
  const select = document.getElementById(`ch_status_${chamadoId}`);
  const textarea = document.getElementById(`ch_resposta_${chamadoId}`);
  if (!select || !textarea) return;
  const resposta = textarea.value.trim();
  const anterior = _superAdminChamados.find((c) => c.id === chamadoId);
  const respostaMudou = !!resposta && resposta !== (anterior?.resposta || '');
  const statusMudou = !!anterior && select.value !== anterior.status;
  const atualizacao = {
    status: select.value,
    resposta: resposta || null,
    atualizado_em: new Date().toISOString(),
    atualizado_por: meuPerfilId,
  };
  // Quando uma PESSOA escreve a resposta, ela deixa de ser "resposta da IA".
  if (respostaMudou) {
    atualizacao.respondido_por_ia = false;
    atualizacao.respondido_em = atualizacao.atualizado_em;
  }
  const { error } = await sb.from('chamados_suporte').update(atualizacao).eq('id', chamadoId);
  if (error) {
    console.error('Falha ao atualizar chamado', error);
    showToast('Não foi possível salvar. Verifique se a migration 34 foi aplicada.');
    return;
  }
  // O cliente é avisado por e-mail em qualquer mudança que importe a ele — não só quando há resposta nova.
  const chamado = anterior;
  if (chamado?.email && (respostaMudou || statusMudou)) {
    const protocolo = String(chamado.id).slice(0, 8).toUpperCase();
    const avisoDeStatus = {
      em_andamento: 'Nossa equipe já está trabalhando no seu chamado.',
      resolvido:
        'Seu chamado foi marcado como resolvido. Se ainda precisar de ajuda, é só abrir um novo chamado na Central de Ajuda.',
      aberto: 'Seu chamado foi reaberto e está na fila da nossa equipe.',
      respondido_ia: '',
    }[select.value];
    const corpo = respostaMudou
      ? `<p>Olá!</p><p>Sobre o chamado <b>"${escaparHtml(chamado.assunto)}"</b>, o suporte da INETRIS respondeu:</p><p>${escaparHtml(resposta).replace(/\n/g, '<br>')}</p>${avisoDeStatus ? `<p>${avisoDeStatus}</p>` : ''}<p>Protocolo: <b>#${protocolo}</b></p>`
      : `<p>Olá!</p><p>Atualização do chamado <b>"${escaparHtml(chamado.assunto)}"</b>: ${avisoDeStatus}</p><p>Protocolo: <b>#${protocolo}</b></p>`;
    sb.functions
      .invoke('enviar-email', {
        body: {
          destinatario: chamado.email,
          assunto: `${respostaMudou ? 'Resposta ao seu chamado' : 'Atualização do seu chamado'} #${protocolo}: ${chamado.assunto}`,
          corpoHtml: corpo,
        },
      })
      .catch(() => {});
  }
  showToast('Chamado atualizado.');
  await carregarDadosSuperAdmin();
}

async function gerarNovoCodigoLicenca() {
  const codigo = gerarCodigoLicencaLetras();
  const rotulo = _superAdminNovoRotulo.trim() || null;
  const { error } = await sb.from('codigos_licenca_empresa').insert({
    codigo,
    nome_empresa_sugerido: rotulo,
    criado_por: meuPerfilId,
    ponto_habilitado: _superAdminNovoPonto,
  });
  if (error) {
    showToast('Não foi possível gerar o código: ' + error.message);
    return;
  }
  _superAdminNovoRotulo = '';
  _superAdminNovoPonto = false;
  showToast('Código de licença gerado.');
  await carregarDadosSuperAdmin();
}

async function suspenderEmpresa(empresaId, nomeEmpresa) {
  // BUG DE SEGURANÇA CORRIGIDO: nada impedia o Super Admin de suspender a
  // própria empresa onde ele também está cadastrado como colaborador — o
  // que bloqueava o próprio login dele (a trava de suspensão vale pra
  // qualquer um vinculado àquela empresa, sem exceção pro Super Admin).
  if (empresaId === empresaIdAtual) {
    showToast(
      'Você não pode suspender a própria empresa por aqui — isso bloquearia seu próprio acesso. Se for realmente necessário, faça isso direto no banco de dados (SQL Editor do Supabase).'
    );
    return;
  }
  if (
    !confirm(
      `Suspender o acesso de "${nomeEmpresa}"? Ninguém dessa empresa consegue entrar no sistema até você reativar.`
    )
  )
    return;
  const { error } = await sb
    .from('empresas')
    .update({
      acesso_suspenso: true,
      suspensa_em: new Date().toISOString(),
      suspensa_por: meuPerfilId,
    })
    .eq('id', empresaId);
  if (error) {
    showToast('Não foi possível suspender: ' + error.message);
    return;
  }
  showToast(`Acesso de "${nomeEmpresa}" suspenso.`);
  await carregarDadosSuperAdmin();
}
// Converte uma empresa em teste grátis pra cliente pagante — libera o
// acesso de vez (não depende mais de trial_ate), sem apagar nada que já
// foi cadastrado durante o teste.
async function marcarEmpresaComoPagante(empresaId, nomeEmpresa) {
  if (
    !confirm(
      `Marcar "${nomeEmpresa}" como cliente pagante? O acesso passa a valer sem depender mais do prazo de teste grátis.`
    )
  )
    return;
  const { error } = await sb.from('empresas').update({ is_pagante: true }).eq('id', empresaId);
  if (error) {
    showToast('Não foi possível marcar como pagante: ' + error.message);
    return;
  }
  showToast(`"${nomeEmpresa}" agora é cliente pagante — acesso liberado.`);
  await carregarDadosSuperAdmin();
}

async function reativarEmpresa(empresaId, nomeEmpresa) {
  if (!confirm(`Reativar o acesso de "${nomeEmpresa}"?`)) return;
  const { error } = await sb
    .from('empresas')
    .update({
      acesso_suspenso: false,
      suspensa_em: null,
      suspensa_por: null,
    })
    .eq('id', empresaId);
  if (error) {
    showToast('Não foi possível reativar: ' + error.message);
    return;
  }
  showToast(`Acesso de "${nomeEmpresa}" reativado.`);
  await carregarDadosSuperAdmin();
}

function copiarCodigoLicenca(codigo) {
  navigator.clipboard?.writeText(codigo);
  showToast('Código copiado!');
}

async function revogarCodigoLicenca(id) {
  if (!confirm('Revogar este código? Ele deixa de poder ser usado (só funciona se ainda não tiver sido usado).'))
    return;
  const { error } = await sb.from('codigos_licenca_empresa').delete().eq('id', id).eq('usado', false);
  if (error) {
    showToast('Não foi possível revogar — talvez já tenha sido usado.');
    return;
  }
  showToast('Código revogado.');
  await carregarDadosSuperAdmin();
}

function pageSuperAdmin() {
  // BUG CORRIGIDO: antes, a condição pra buscar os dados era "os arrays
  // estão vazios" — mas arrays vazios também é o estado normal quando
  // ainda não existe nenhuma empresa ou código gerado! Isso fazia a tela
  // tentar carregar de novo a cada render, pra sempre, sem nunca "aceitar"
  // que zero resultados é uma resposta válida — travando em "Carregando…"
  // eternamente. Agora só carrega uma vez (`_superAdminJaCarregou`).
  if (!_superAdminJaCarregou && !_superAdminCarregando) {
    carregarDadosSuperAdmin();
  }
  const codigosDisponiveis = _superAdminCodigos.filter((c) => !c.usado);
  const codigosUsados = _superAdminCodigos.filter((c) => c.usado);

  return `
    <div class="page-head">
      <div class="eyebrow">Plataforma NORTE · Instituto INETRIS</div>
      <h1>Super Admin — Empresas licenciadas</h1>
      <p class="page-desc">Controla quais Empresas conseguem se cadastrar na plataforma. Sem um código de licença válido gerado aqui, ninguém consegue criar uma Empresa nova sozinho.</p>
      <button class="btn btn-ghost btn-sm" onclick="carregarDadosSuperAdmin()">↻ Atualizar</button>
    </div>

    ${
      _superAdminCarregando
        ? '<div class="empty">Carregando…</div>'
        : `

    <div class="kpi-grid">
      <div class="kpi"><div class="n">${_superAdminMetricas?.empresasAtivas ?? 0}</div><div class="l">Empresas ativas</div></div>
      <div class="kpi"><div class="n">${_superAdminMetricas?.empresasSuspensas ?? 0}</div><div class="l">Empresas suspensas</div></div>
      <div class="kpi"><div class="n">${_superAdminMetricas?.totalColaboradores ?? 0}</div><div class="l">Colaboradores na plataforma</div></div>
      <div class="kpi"><div class="n">${_superAdminMetricas?.totalCiclosAbertos ?? 0}</div><div class="l">Ciclos em andamento</div></div>
      <div class="kpi"><div class="n">${_superAdminMetricas?.totalCiclosEncerrados ?? 0}</div><div class="l">Ciclos encerrados (histórico)</div></div>
    </div>

    <div class="card">
      <h3>Analytics entre Empresas-clientes <small>Indicadores de produto — não fazem parte da metodologia NORTE, servem só pra você acompanhar adoção entre clientes</small></h3>
      <div class="kpi-grid">
        <div class="kpi"><div class="n" style="color:${(_superAdminMetricas?.taxaChurn || 0) > 20 ? 'var(--iniciar)' : 'inherit'};">${_superAdminMetricas?.taxaChurn ?? 0}%</div><div class="l">Churn (suspensas ou pagamento cancelado)</div></div>
        <div class="kpi"><div class="n">${_superAdminMetricas?.engajamentoMedio ?? '—'}${_superAdminMetricas?.engajamentoMedio !== null ? '%' : ''}</div><div class="l">Engajamento médio no ciclo (taxa de conclusão)</div></div>
        <div class="kpi"><div class="n">${_superAdminMetricas?.adocaoPDIMedia ?? '—'}${_superAdminMetricas?.adocaoPDIMedia !== null ? '%' : ''}</div><div class="l">Adoção média de PDI</div></div>
      </div>
      ${(() => {
        const analytics = calcularAnalyticsPorEmpresa().sort(
          (a, b) => (b.scoreMaturidade || 0) - (a.scoreMaturidade || 0)
        );
        if (!analytics.length) return '<div class="empty">Nenhuma empresa pra comparar ainda.</div>';
        return `
        <table><thead><tr>
          <th>Empresa</th><th>Colaboradores</th><th>Conclusão de ciclo</th><th>Adoção de PDI</th><th>Cobertura</th><th>Última atividade</th><th>Maturidade</th>
        </tr></thead><tbody>
          ${analytics
            .map(
              (a) => `<tr ${a.emChurn ? 'style="opacity:.55;"' : ''}>
            <td><b>${escaparHtml(a.nome)}</b>${a.emChurn ? ' <span class="pill pill-iniciar">Churn</span>' : ''}</td>
            <td>${a.totalColaboradores}</td>
            <td>${a.taxaConclusao !== null ? a.taxaConclusao + '%' : '<span class="small-muted">sem ciclo ainda</span>'}</td>
            <td>${a.taxaAdocaoPDI !== null ? a.taxaAdocaoPDI + '%' : '<span class="small-muted">—</span>'}</td>
            <td>${a.taxaCobertura !== null ? a.taxaCobertura + '%' : '<span class="small-muted">—</span>'}</td>
            <td class="small-muted">${a.diasDesdeUltimaAtividade !== null ? `há ${a.diasDesdeUltimaAtividade} dia(s)` : '—'}</td>
            <td>${a.scoreMaturidade !== null ? `<span class="pill ${a.scoreMaturidade >= 70 ? 'pill-alavancar' : a.scoreMaturidade >= 34 ? 'pill-desenvolver' : 'pill-iniciar'}">${a.scoreMaturidade}</span>` : '<span class="small-muted">—</span>'}</td>
          </tr>`
            )
            .join('')}
        </tbody></table>`;
      })()}
    </div>

    <div class="card">
      <h3>Cobrança por WhatsApp <small>Envie o link de pagamento da InfinitePay direto pro WhatsApp de cada empresa</small></h3>
      ${(() => {
        // Junta cada empresa (tabela) com o payload dela (faturamento + whatsapp).
        const porId = {};
        _superAdminPayloads.forEach((d) => (porId[d.empresa_id] = d.payload || {}));
        const linhas = _superAdminEmpresas.map((e) => {
          const p = porId[e.id] || {};
          const emp = p.empresa || {}; // os dados da empresa ficam em payload.empresa
          const f = emp.faturamento || {};
          return {
            id: e.id,
            nome: emp.nomeFantasia || e.nome_fantasia || 'Empresa',
            whatsapp: emp.whatsappCobranca || null,
            link: f.linkPagamento || null,
            status: f.statusPagamento || 'Pendente',
            valor: f.valorMensal || null,
            plano: f.plano || null,
          };
        });
        if (!linhas.length) return '<div class="empty">Nenhuma empresa cadastrada ainda.</div>';
        return `
        <table><thead><tr><th>Empresa</th><th>WhatsApp <small>(dono edita)</small></th><th>Status</th><th>Plano <small>(você define)</small></th><th>Link de pagamento <small>(você edita)</small></th><th></th></tr></thead><tbody>
          ${linhas
            .map((l) => {
              const podeCobrar = l.whatsapp && l.link;
              return `<tr>
              <td><b>${escaparHtml(l.nome)}</b></td>
              <td class="small-muted">${l.whatsapp ? escaparHtml(l.whatsapp) : '<span style="color:var(--iniciar-texto);">sem WhatsApp</span>'}</td>
              <td><span class="pill ${l.status === 'Em dia' ? 'pill-alavancar' : l.status === 'Atrasado' || l.status === 'Cancelado' ? 'pill-iniciar' : 'pill-neutral'}">${l.status}</span></td>
              <td>
                <select id="plano_${l.id}" style="min-width:130px;">
                  ${PLANOS_NORTE.map((p) => `<option value="${p.nome}" ${l.plano === p.nome ? 'selected' : ''}>${p.nome} (até ${p.limiteColaboradores})</option>`).join('')}
                </select>
                <button class="btn btn-sm btn-ghost" onclick="salvarPlanoEmpresa('${l.id}')">Salvar plano</button>
              </td>
              <td>
                <input id="link_pag_${l.id}" type="url" placeholder="https://invoice.infinitepay.io/..." value="${escaparHtml(l.link || '')}" style="min-width:220px;">
                <button class="btn btn-sm btn-ghost" onclick="salvarLinkPagamentoEmpresa('${l.id}')">Salvar link</button>
              </td>
              <td style="text-align:right;">
                <button class="btn btn-sm btn-primary" ${podeCobrar ? '' : 'disabled'} onclick="cobrarViaWhatsApp('${l.id}')">Cobrar via WhatsApp</button>
              </td>
            </tr>`;
            })
            .join('')}
        </tbody></table>
        <div class="notice info" style="margin-top:12px;">Você cola aqui o link de pagamento da InfinitePay de cada empresa (e clica "Salvar link"). O WhatsApp é o dono da empresa quem preenche, no cadastro dele. O botão "Cobrar" fica ativo quando a empresa tem os dois — WhatsApp e link.</div>`;
      })()}
    </div>

    <div class="card">
      <h3>Solicitações de teste grátis <small>${_superAdminSolicitacoes.filter((s) => s.status === 'pendente').length} pendente(s)</small></h3>
      ${
        _superAdminSolicitacoes.length
          ? `<table><thead><tr><th>Empresa</th><th>Solicitante</th><th>Contato</th><th>Quando</th><th>Status</th><th></th></tr></thead><tbody>
          ${_superAdminSolicitacoes
            .map(
              (s) => `<tr>
              <td><b>${escaparHtml(s.nome_empresa)}</b></td>
              <td class="small-muted">${escaparHtml(s.nome_solicitante)}</td>
              <td class="small-muted">${escaparHtml(s.email)}${s.telefone ? '<br>' + escaparHtml(s.telefone) : ''}</td>
              <td class="small-muted">${new Date(s.criado_em).toLocaleDateString('pt-BR')}</td>
              <td>${s.status === 'pendente' ? '<span class="pill pill-neutral">Pendente</span>' : s.status === 'aprovada' ? `<span class="pill pill-alavancar">Aprovada</span>${s.codigo_gerado ? `<br><span class="small-muted" style="font-family:var(--mono);">${s.codigo_gerado}</span>` : ''}` : '<span class="pill pill-iniciar">Recusada</span>'}</td>
              <td style="text-align:right;">${
                s.status === 'pendente'
                  ? `<button class="btn btn-sm btn-primary" onclick="aprovarSolicitacaoTeste('${s.id}')">Aprovar</button>
                     <button class="btn btn-sm btn-ghost" onclick="recusarSolicitacaoTeste('${s.id}')">Recusar</button>`
                  : '—'
              }</td>
            </tr>`
            )
            .join('')}
        </tbody></table>`
          : '<div class="empty">Nenhuma solicitação de teste ainda. Elas aparecem aqui quando alguém pede pelo site.</div>'
      }
    </div>

    <div class="card">
      <h3>Solicitações de contratação direta <small>${_superAdminSolicitacoesContratacao.filter((s) => s.status === 'pendente').length} pendente(s)</small></h3>
      <p class="page-desc">Quem clicou em "Quero contratar agora" na landing (em vez de pedir teste grátis) — combine o pagamento e ajuste o plano da empresa na tabela acima.</p>
      ${
        _superAdminSolicitacoesContratacao.length
          ? `<table><thead><tr><th>Empresa</th><th>Solicitante</th><th>Contato</th><th>Plano</th><th>Quando</th><th>Status</th><th></th></tr></thead><tbody>
          ${_superAdminSolicitacoesContratacao
            .map(
              (s) => `<tr>
              <td><b>${escaparHtml(s.nome_empresa)}</b>${s.observacoes ? `<br><span class="small-muted">"${escaparHtml(s.observacoes)}"</span>` : ''}</td>
              <td class="small-muted">${escaparHtml(s.nome_solicitante)}</td>
              <td class="small-muted">${escaparHtml(s.email)}${s.telefone ? '<br>' + escaparHtml(s.telefone) : ''}</td>
              <td><span class="pill pill-desenvolver">${escaparHtml(s.plano_desejado)}</span></td>
              <td class="small-muted">${new Date(s.criado_em).toLocaleDateString('pt-BR')}</td>
              <td>${
                s.status === 'pendente'
                  ? '<span class="pill pill-neutral">Pendente</span>'
                  : s.status === 'em_contato'
                    ? '<span class="pill pill-desenvolver">Em contato</span>'
                    : s.status === 'fechada'
                      ? '<span class="pill pill-alavancar">Fechada</span>'
                      : '<span class="pill pill-iniciar">Perdida</span>'
              }</td>
              <td style="text-align:right;white-space:nowrap;">
                <select id="sc_status_${s.id}" style="max-width:120px;">
                  ${['pendente', 'em_contato', 'fechada', 'perdida'].map((st) => `<option value="${st}" ${s.status === st ? 'selected' : ''}>${st === 'pendente' ? 'Pendente' : st === 'em_contato' ? 'Em contato' : st === 'fechada' ? 'Fechada' : 'Perdida'}</option>`).join('')}
                </select>
                <button class="btn btn-sm btn-ghost" onclick="atualizarStatusContratacao('${s.id}')">Salvar</button>
              </td>
            </tr>`
            )
            .join('')}
        </tbody></table>`
          : '<div class="empty">Nenhuma solicitação de contratação ainda. Elas aparecem aqui quando alguém clica em "Quero contratar agora" na landing.</div>'
      }
    </div>

    ${rotinasStatusHtml()}

    <div class="card">
      <h3>Chamados de suporte <small>${_superAdminChamados.filter((c) => c.status === 'aberto' || c.status === 'em_andamento').length} esperando a equipe · ${_superAdminChamados.filter((c) => c.status === 'respondido_ia').length} respondido(s) pela IA</small></h3>
      ${
        _superAdminChamados.length
          ? `<table><thead><tr><th>Empresa</th><th>Assunto</th><th>Status</th><th>Resposta</th><th></th></tr></thead><tbody>
          ${_superAdminChamados
            .map((c) => {
              const nomeEmpresa =
                _superAdminPayloads.find((e) => e.empresa_id === c.empresa_id)?.payload?.empresa?.nomeFantasia ||
                c.empresa_id;
              return `<tr>
              <td><b>${escaparHtml(nomeEmpresa)}</b></td>
              <td>${escaparHtml(c.assunto)}${c.respondido_por_ia ? ' <span class="pill pill-neutral" title="Respondido automaticamente pela IA">IA</span>' : ''}${c.feedback_cliente === 'nao_resolveu' ? ' <span class="pill pill-iniciar" title="O cliente disse que a resposta automática não resolveu">pediu humano</span>' : ''}<div class="small-muted" style="margin-top:2px;">${escaparHtml(c.mensagem)}</div></td>
              <td>
                <select id="ch_status_${c.id}" style="max-width:150px;">
                  ${Object.entries(STATUS_CHAMADO_LABEL)
                    .map(
                      ([st, rotulo]) => `<option value="${st}" ${c.status === st ? 'selected' : ''}>${rotulo}</option>`
                    )
                    .join('')}
                </select>
              </td>
              <td><textarea id="ch_resposta_${c.id}" rows="2" style="min-width:180px;" placeholder="Resposta para o cliente">${escaparHtml(c.resposta || '')}</textarea></td>
              <td><button class="btn btn-sm btn-ghost" onclick="atualizarChamadoSuporte('${c.id}')">Salvar</button></td>
            </tr>`;
            })
            .join('')}
        </tbody></table>`
          : '<div class="empty">Nenhum chamado de suporte ainda.</div>'
      }
    </div>

    <div class="card">
      <h3>Gerar novo código de licença</h3>
      <p class="page-desc">Cria um código de uso único. Envie por WhatsApp/e-mail pra empresa-cliente — ela usa esse código na tela de cadastro, no lugar de "Nome da empresa" sozinho.</p>
      <div class="field"><label>Rótulo (opcional, só pra você identificar depois — ex.: "Lacle")</label>
        <input value="${escaparHtml(_superAdminNovoRotulo)}" oninput="_superAdminNovoRotulo=this.value;" placeholder="Nome do cliente prospectado">
      </div>
      <label style="display:flex;align-items:center;gap:8px;font-size:13px;margin-bottom:14px;">
        <input type="checkbox" ${_superAdminNovoPonto ? 'checked' : ''} onchange="_superAdminNovoPonto=this.checked;">
        Habilitar o módulo de <b>Ponto</b> para esta empresa
      </label>
      <button class="btn btn-primary" onclick="gerarNovoCodigoLicenca()">Gerar código</button>
    </div>

    <div class="card">
      <h3>Códigos disponíveis <small>${codigosDisponiveis.length} ainda não usado(s)</small></h3>
      ${
        codigosDisponiveis.length
          ? `
        <table><thead><tr><th>Código</th><th>Rótulo</th><th>Ponto</th><th>Gerado em</th><th></th></tr></thead><tbody>
          ${codigosDisponiveis
            .map(
              (c) => `<tr>
            <td style="font-family:var(--mono);">${c.codigo}</td>
            <td class="small-muted">${escaparHtml(c.nome_empresa_sugerido) || '—'}</td>
            <td>${c.ponto_habilitado ? '<span class="pill pill-alavancar">Sim</span>' : '<span class="pill pill-neutral">Não</span>'}</td>
            <td class="small-muted">${new Date(c.criado_em).toLocaleDateString('pt-BR')}</td>
            <td style="display:flex;gap:6px;">
              <button class="btn btn-sm btn-ghost" onclick="copiarCodigoLicenca('${c.codigo}')">Copiar</button>
              <button class="btn btn-sm btn-ghost" onclick="revogarCodigoLicenca('${c.id}')">Revogar</button>
            </td>
          </tr>`
            )
            .join('')}
        </tbody></table>
      `
          : '<div class="empty">Nenhum código disponível — gere um acima.</div>'
      }
    </div>

    <div class="card">
      <h3>Empresas cadastradas na plataforma <small>${_superAdminEmpresas.length} no total</small></h3>
      ${
        _superAdminEmpresas.length
          ? `
        <table><thead><tr><th>Empresa</th><th>CNPJ</th><th>Status</th><th>Teste</th><th>Pagamento</th><th>Cadastrada em</th><th></th></tr></thead><tbody>
          ${_superAdminEmpresas
            .map((e) => {
              const statusPagamento = _superAdminPayloads.find((p) => p.empresa_id === e.id)?.payload?.empresa
                ?.faturamento?.statusPagamento;
              const corPagamento = {
                'Em dia': 'pill-alavancar',
                Pendente: 'pill-desenvolver',
                Atrasado: 'pill-iniciar',
                Cancelado: 'pill-neutral',
              };
              // Situação do teste grátis desta empresa.
              let seloTeste = '<span class="small-muted">—</span>';
              let trialExpirado = false;
              if (e.is_pagante) {
                seloTeste = '<span class="pill pill-alavancar">Pagante</span>';
              } else if (e.trial_ate) {
                const dias = Math.ceil((new Date(e.trial_ate) - new Date()) / (1000 * 60 * 60 * 24));
                if (dias >= 0) {
                  seloTeste = `<span class="pill pill-desenvolver">Teste · ${dias}d</span>`;
                } else {
                  seloTeste = '<span class="pill pill-iniciar">Teste expirado</span>';
                  trialExpirado = true;
                }
              }
              return `<tr>
            <td><b>${escaparHtml(e.nome_fantasia) || '(sem nome ainda)'}</b>${e.id === empresaIdAtual ? ' <span class="pill pill-neutral">sua empresa</span>' : ''}${seloSomentePonto(e.id)}</td>
            <td class="small-muted">${e.cnpj || '—'}</td>
            <td>${e.acesso_suspenso ? '<span class="pill pill-iniciar">Suspensa</span>' : '<span class="pill pill-alavancar">Ativa</span>'}</td>
            <td>${seloTeste}</td>
            <td>${statusPagamento ? `<span class="pill ${corPagamento[statusPagamento] || 'pill-neutral'}">${statusPagamento}</span>` : '<span class="small-muted">—</span>'}${cobrancaSeloSuperAdmin(e.id)}</td>
            <td class="small-muted">${e.created_at ? new Date(e.created_at).toLocaleDateString('pt-BR') : '—'}</td>
            <td style="display:flex;gap:6px;justify-content:flex-end;">${
              e.id === empresaIdAtual
                ? '<span class="small-muted">Não é possível suspender aqui</span>'
                : `${cobrancaBotaoConfirmar(e.id, e.nome_fantasia)}${botaoSomentePonto(e.id, e.nome_fantasia)}${
                    !e.is_pagante && e.trial_ate && !cobrancaTemAssinaturaPendente(e.id)
                      ? `<button class="btn btn-sm btn-primary" onclick="marcarEmpresaComoPagante('${e.id}','${escaparParaOnclick(e.nome_fantasia)}')">Marcar como pagante</button>`
                      : ''
                  }${
                    e.acesso_suspenso
                      ? `<button class="btn btn-sm btn-ghost" onclick="reativarEmpresa('${e.id}','${escaparParaOnclick(e.nome_fantasia)}')">Reativar</button>`
                      : `<button class="btn btn-sm btn-ghost" style="color:var(--iniciar-texto);" onclick="suspenderEmpresa('${e.id}','${escaparParaOnclick(e.nome_fantasia)}')">Suspender</button>`
                  }${
                    trialExpirado
                      ? `<button class="btn btn-sm btn-ghost" style="color:var(--iniciar-texto);" onclick="apagarDadosEmpresa('${e.id}','${escaparParaOnclick(e.nome_fantasia)}')">Apagar dados</button>`
                      : ''
                  }`
            }</td>
          </tr>`;
            })
            .join('')}
        </tbody></table>
      `
          : '<div class="empty">Nenhuma empresa cadastrada ainda.</div>'
      }
    </div>

    ${
      codigosUsados.length
        ? `
    <div class="card">
      <h3>Histórico de códigos já usados <small>${codigosUsados.length}</small></h3>
      <table><thead><tr><th>Código</th><th>Rótulo</th><th>Empresa que usou</th><th>Usado em</th></tr></thead><tbody>
        ${codigosUsados
          .map((c) => {
            const empresa = _superAdminEmpresas.find((e) => e.id === c.empresa_id);
            return `<tr>
            <td style="font-family:var(--mono);" class="small-muted">${c.codigo}</td>
            <td class="small-muted">${escaparHtml(c.nome_empresa_sugerido) || '—'}</td>
            <td>${empresa ? empresa.nome_fantasia : '—'}</td>
            <td class="small-muted">${c.usado_em ? new Date(c.usado_em).toLocaleDateString('pt-BR') : '—'}</td>
          </tr>`;
          })
          .join('')}
      </tbody></table>
    </div>
    `
        : ''
    }
    `
    }
  `;
}

/* ---------- Cobrança por WhatsApp (Fase 1) ----------
   Monta a mensagem com o link de pagamento e abre o WhatsApp "clique para
   conversar" (wa.me). Não envia sozinho — abre a conversa com o texto pronto
   pra você conferir e enviar. Grátis, sem API, sem risco de banimento. */
// Salva o link de pagamento de uma empresa direto pelo painel do Super Admin.
// Usa a função SQL super_admin_definir_link_pagamento (ver
// sql/23-super-admin-link-pagamento.sql), que só mexe nesse campo e só roda
// pra Super Admin. Depois recarrega os dados pra refletir na tela.
async function salvarLinkPagamentoEmpresa(empresaId) {
  const input = document.getElementById(`link_pag_${empresaId}`);
  if (!input) return;
  const link = input.value.trim();
  const { error } = await sb.rpc('super_admin_definir_link_pagamento', {
    p_empresa_id: empresaId,
    p_link: link,
  });
  if (error) {
    console.error('Falha ao salvar link', error);
    showToast('Não foi possível salvar o link. Verifique se a migration 23 foi aplicada.');
    return;
  }
  // Atualiza o payload em memória pra não precisar recarregar tudo.
  const d = _superAdminPayloads.find((p) => p.empresa_id === empresaId);
  if (d && d.payload) {
    d.payload.empresa = d.payload.empresa || {};
    d.payload.empresa.faturamento = d.payload.empresa.faturamento || {};
    d.payload.empresa.faturamento.linkPagamento = link || null;
  }
  showToast('Link de pagamento salvo.');
  render();
}

// Salva o plano de uma empresa direto pelo painel do Super Admin. Usa a
// função SQL super_admin_definir_plano (ver sql/29-super-admin-definir-plano.sql),
// que só mexe nesse campo e só roda pra Super Admin.
async function salvarPlanoEmpresa(empresaId) {
  const select = document.getElementById(`plano_${empresaId}`);
  if (!select) return;
  const plano = select.value;
  const { error } = await sb.rpc('super_admin_definir_plano', {
    p_empresa_id: empresaId,
    p_plano: plano,
  });
  if (error) {
    console.error('Falha ao salvar plano', error);
    showToast('Não foi possível salvar o plano. Verifique se a migration 29 foi aplicada.');
    return;
  }
  const d = _superAdminPayloads.find((p) => p.empresa_id === empresaId);
  if (d && d.payload) {
    d.payload.empresa = d.payload.empresa || {};
    d.payload.empresa.faturamento = d.payload.empresa.faturamento || {};
    d.payload.empresa.faturamento.plano = plano;
  }
  showToast(`Plano atualizado para ${plano}.`);
  render();
}

function cobrarViaWhatsApp(empresaId) {
  const empresa = _superAdminEmpresas.find((e) => e.id === empresaId);
  const payload = (_superAdminPayloads.find((d) => d.empresa_id === empresaId) || {}).payload || {};
  const emp = payload.empresa || {}; // os dados da empresa ficam em payload.empresa
  const f = emp.faturamento || {};
  const nome = emp.nomeFantasia || empresa?.nome_fantasia || 'Empresa';
  const whatsapp = emp.whatsappCobranca;
  const link = f.linkPagamento;

  if (!whatsapp || !link) {
    showToast('Esta empresa está sem WhatsApp ou sem link de pagamento. Preencha no Cadastro da Empresa.');
    return;
  }

  // Só dígitos; se não vier com código do país (55), adiciona.
  let numero = String(whatsapp).replace(/\D/g, '');
  if (numero.length <= 11) numero = '55' + numero;

  const valor = f.valorMensal
    ? parseFloat(f.valorMensal).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
    : null;

  const mensagem =
    `Olá! Aqui é do Instituto INETRIS. 👋\n\n` +
    `Segue o link para pagamento da sua assinatura da plataforma NORTE` +
    (nome ? ` (${nome})` : '') +
    (valor ? ` — mensalidade de ${valor}` : '') +
    `:\n\n${link}\n\n` +
    `Qualquer dúvida, estamos à disposição. Obrigado!`;

  const url = `https://wa.me/${numero}?text=${encodeURIComponent(mensagem)}`;
  window.open(url, '_blank', 'noopener');
  registrarAuditoria('cobranca.whatsapp_aberta', { empresaId, nome });
}
