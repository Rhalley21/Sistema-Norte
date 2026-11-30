// =========================================================================
// INETRIS — Edge Function "cobranca" (modelo por LINK de pagamento)
// =========================================================================
// O teste grátis continua SEM cartão. No fim dos 7 dias a pessoa recebe o link de pagamento do plano dela (mensalidade mais
// implantação, sem fidelidade) e PAGA se quiser continuar. Nada é cobrado sem a pessoa pagar por conta própria.
//
// Depois do primeiro pagamento o ciclo é mensal: a rotina diária avisa, marca em atraso e suspende; aqui o Super Admin só confirma.
// A implantação é combinada com o cliente pelo WhatsApp: o primeiro pagamento por link é só a mensalidade.
// Esta função atende o sistema (quem está logado) e o Super Admin:
//   resumo               a assinatura da minha empresa e, na hora certa, o link de pagamento do meu plano (Administrador);
//   escolher_plano       registra o plano escolhido e o ACEITE (o texto exato que a pessoa viu, gerado AQUI, nunca pelo navegador);
//   cancelar             cancela a assinatura (Administrador);
//   confirmar_pagamento  o Super Admin confirma que o pagamento caiu: a assinatura fica ativa e a empresa vira "pagante".
// Só o servidor escreve na assinatura (o navegador nunca grava direto: ver sql/46-cobranca.sql).
//
// Só funciona com o segredo COBRANCA_ATIVA = true. Sem ele, "resumo" responde { ativa: false } e as outras ações recusam.
//
// COMO IMPLANTAR
// 1) Supabase, Edge Functions, "cobranca". Aqui o "Verify JWT" fica DESLIGADO: o InfinitePay chama o aviso de pagamento sem login. Cada ação confere
//    quem chama (sessão, chave de serviço ou verificação no próprio InfinitePay).
// 2) Antes: rode o sql/46-cobranca.sql e carregue os links de pagamento (tabela links_pagamento).
// 3) Para ligar: Secrets, COBRANCA_ATIVA = true (e, no site, cobrancaAtiva: true no ambiente.js).
// =========================================================================
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
}

// ---- LÓGICA DA COBRANÇA (a parte pura: testada, sem rede nem banco) ----------------------------
const VERSAO_ACEITE = 'v2'; // v2: sem implantação neste pagamento (combinada por WhatsApp)
const WHATSAPP_SUPORTE = '558999857062'; // o MESMO número das outras funções e da tela de entrada
const DIAS_DA_JANELA_DO_LINK = 3; // o link aparece (e é avisado por e-mail) a partir de 3 dias antes do fim do teste
// Valores em CENTAVOS (inteiros: nunca dinheiro em número com vírgula). Sem fidelidade: a mensalidade é uma só.
// A IMPLANTAÇÃO não faz parte do pagamento por link: o valor é combinado com o cliente pelo WhatsApp (por isso 0 aqui). O primeiro
// pagamento é só a mensalidade, e o link de cada plano cobra exatamente esse valor.
const PLANOS = [
  { chave: 'essencial', nome: 'Essencial', ate: 10, detalhe: 'Até 10 colaboradores', mensalidade: 29700, implantacao: 0 },
  { chave: 'gestao', nome: 'Gestão', ate: 30, detalhe: '11 a 30 colaboradores', mensalidade: 59700, implantacao: 0 },
  { chave: 'estrategico', nome: 'Estratégico', ate: 60, detalhe: '31 a 60 colaboradores', mensalidade: 99700, implantacao: 0 },
];

function planoPorChave(chave: unknown) {
  return PLANOS.find((p) => p.chave === chave) || null;
}
// O plano que comporta esta quantidade de colaboradores (acima de 60 não há plano de tabela: proposta personalizada).
function planoParaColaboradores(n: number) {
  if (!Number.isFinite(n) || n < 1) return null;
  return PLANOS.find((p) => n <= p.ate) || null;
}
function valoresDoPlano(p: { mensalidade: number; implantacao: number }) {
  return { mensalidade: p.mensalidade, implantacao: p.implantacao, total: p.mensalidade + p.implantacao };
}
function formatarReais(centavos: number): string {
  const c = Math.round(Number(centavos) || 0);
  const reais = Math.floor(c / 100);
  const cent = c % 100;
  return `R$ ${String(reais).replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${String(cent).padStart(2, '0')}`;
}
// A data (AAAA-MM-DD) no horário de Brasília, de um instante qualquer.
function dataBrasilDe(iso: unknown): string | null {
  const d = new Date(String(iso));
  if (isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
function formatarDataBR(iso: string): string {
  const [a, m, d] = String(iso).slice(0, 10).split('-');
  return `${d}/${m}/${a}`;
}
function diasEntre(deISO: string, ateISO: string): number {
  const [a1, m1, d1] = deISO.slice(0, 10).split('-').map(Number);
  const [a2, m2, d2] = ateISO.slice(0, 10).split('-').map(Number);
  return Math.round((Date.UTC(a2, m2 - 1, d2) - Date.UTC(a1, m1 - 1, d1)) / 86400000);
}
// Um mês depois, no mesmo dia (31 de janeiro vira 28 ou 29 de fevereiro).
function somarUmMes(iso: string): string {
  const [a, m, d] = iso.slice(0, 10).split('-').map(Number);
  const ano = m === 12 ? a + 1 : a;
  const mes = m === 12 ? 1 : m + 1;
  const ultimo = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  return `${ano}-${String(mes).padStart(2, '0')}-${String(Math.min(d, ultimo)).padStart(2, '0')}`;
}
const DIAS_ATE_SUSPENDER = 7; // mensalidade em atraso há 7 dias: o acesso é suspenso
function somarDias(iso: string, n: number): string {
  const [a, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d + n)).toISOString().slice(0, 10);
}
type CicloAssinatura = { ultima_cobranca_em?: string | null; proxima_cobranca_em?: string | null; primeira_cobranca_em: string };
// A data do ciclo atual: o fim do teste (primeiro pagamento) ou o vencimento da mensalidade (depois de já ter pago uma vez).
function dataDoCiclo(a: CicloAssinatura): string {
  return a.ultima_cobranca_em && a.proxima_cobranca_em ? a.proxima_cobranca_em : a.primeira_cobranca_em;
}
// Qual link vale: o do primeiro pagamento ou o da mensalidade.
function tipoDoLink(a: { ultima_cobranca_em?: string | null }): 'primeira' | 'mensalidade' {
  return a.ultima_cobranca_em ? 'mensalidade' : 'primeira';
}
// O próximo vencimento depois de um pagamento confirmado: na primeira vez, um mês a partir de hoje; depois, um mês depois do
// vencimento que foi pago (o dia do mês não anda); se o cliente atrasou tanto que isso já passou, um mês a partir de hoje.
function proximoVencimento(a: CicloAssinatura, hojeISO: string): string {
  if (!a.ultima_cobranca_em || !a.proxima_cobranca_em) return somarUmMes(hojeISO);
  const n = somarUmMes(a.proxima_cobranca_em);
  return n > hojeISO ? n : somarUmMes(hojeISO);
}
// O texto que a pessoa vê e aceita. Fica guardado inteiro: é a prova do que foi combinado.
function textoDoAceite(p: { nome: string; detalhe: string; mensalidade: number; implantacao: number }, dataISO: string): string {
  const v = valoresDoPlano(p);
  const comImplantacao = v.implantacao > 0;
  const parteImplantacao = comImplantacao
    ? ` e implantação de ${formatarReais(v.implantacao)} (cobrada uma única vez)`
    : '. A taxa de implantação é combinada separadamente com você, pelo WhatsApp, e não faz parte deste pagamento';
  return (
    `Plano ${p.nome} (${p.detalhe.toLowerCase()}): mensalidade de ${formatarReais(v.mensalidade)}, sem fidelidade${parteImplantacao}. ` +
    `Seu teste grátis termina em ${formatarDataBR(dataISO)}. Nessa data você receberá o link para pagar ${formatarReais(v.total)} ${comImplantacao ? '(implantação e primeira mensalidade)' : '(a primeira mensalidade)'} pelo cartão. ` +
    'Nada é cobrado automaticamente: o acesso continua se você pagar e, se não pagar, o acesso é pausado e seus dados ficam guardados. Você pode cancelar quando quiser.'
  );
}
// Quem pode trocar de plano: ainda não pagou (ou cancelou e voltou).
function podeEscolherPlano(status: string | null): boolean {
  return status === null || status === 'agendada' || status === 'aguardando_pagamento' || status === 'cancelada';
}
function podeCancelar(status: string): boolean {
  return status !== 'cancelada';
}
// Quem já está ativa só pode ter o pagamento confirmado dentro da janela do aviso (pagou a mensalidade adiantado).
function podeConfirmarPagamento(status: string, dataCicloISO: string, hojeISO: string): boolean {
  if (status === 'agendada' || status === 'aguardando_pagamento' || status === 'em_atraso' || status === 'suspensa') return true;
  if (status === 'ativa') return diasEntre(hojeISO, dataCicloISO) <= DIAS_DA_JANELA_DO_LINK;
  return false;
}
// Na data do fim do teste (ou depois), a assinatura passa a aguardar o pagamento.
function statusParaData(dataCobrancaISO: string, hojeISO: string): string {
  return hojeISO >= dataCobrancaISO ? 'aguardando_pagamento' : 'agendada';
}
// O link só aparece perto do vencimento (fim do teste ou mensalidade), ou depois dele: nunca logo depois de pagar.
function janelaDoLink(status: string, dataCobrancaISO: string, hojeISO: string): boolean {
  if (status === 'aguardando_pagamento' || status === 'em_atraso' || status === 'suspensa') return true;
  if (status === 'agendada' || status === 'ativa') return diasEntre(hojeISO, dataCobrancaISO) <= DIAS_DA_JANELA_DO_LINK;
  return false;
}
function montarResumo(a: Record<string, any>, link: string | null, hojeISO: string) {
  const p = planoPorChave(a.plano);
  const ciclo = tipoDoLink(a);
  const dataCiclo = dataDoCiclo(a as CicloAssinatura);
  const janela = janelaDoLink(a.status, dataCiclo, hojeISO);
  return {
    status: a.status,
    plano: { chave: a.plano, nome: p ? p.nome : a.plano, detalhe: p ? p.detalhe : '' },
    mensalidade: formatarReais(a.mensalidade_centavos),
    implantacao: a.implantacao_centavos > 0 ? formatarReais(a.implantacao_centavos) : 'Combinada pelo WhatsApp',
    total: formatarReais(ciclo === 'mensalidade' ? a.mensalidade_centavos : a.primeira_cobranca_centavos),
    ciclo,
    cicloEm: dataCiclo,
    cicloEmBR: formatarDataBR(dataCiclo),
    suspensaoEmBR: formatarDataBR(somarDias(dataCiclo, DIAS_ATE_SUSPENDER)),
    primeiraCobrancaEm: a.primeira_cobranca_em,
    primeiraCobrancaEmBR: formatarDataBR(a.primeira_cobranca_em),
    diasParaCobranca: diasEntre(hojeISO, dataCiclo),
    link: janela ? link : null,
    linkIndisponivel: janela && !link && a.status !== 'cancelada',
    whatsapp: `https://wa.me/${WHATSAPP_SUPORTE}?text=${encodeURIComponent('Olá! Tenho uma dúvida sobre o pagamento do INETRIS.')}`,
    podeTrocarPlano: podeEscolherPlano(a.status),
    podeCancelar: podeCancelar(a.status),
    aceiteEm: a.aceite_em,
    aceiteTexto: a.aceite_texto,
    pagoEm: a.pago_em || null,
    canceladaEm: a.cancelada_em || null,
    proximaCobrancaEm: a.proxima_cobranca_em || null,
  };
}
function listaDePlanos() {
  return PLANOS.map((p) => {
    const v = valoresDoPlano(p);
    return {
      chave: p.chave,
      nome: p.nome,
      detalhe: p.detalhe,
      ate: p.ate,
      mensalidade: formatarReais(v.mensalidade),
      implantacao: v.implantacao > 0 ? formatarReais(v.implantacao) : 'Combinada pelo WhatsApp',
      total: formatarReais(v.total),
    };
  });
}
// ---- InfinitePay (Checkout Integrado): criar o link, ler o aviso, avaliar a verificação e montar os e-mails ----
// Pix só nas MENSALIDADES; o primeiro pagamento (fim do teste) é só cartão. O cliente paga exatamente o valor do plano à vista:
// a taxa do cartão à vista fica com o INETRIS (assured_installments = 1); o juro de parcelamento, se houver, é do cliente.
const SITE_PADRAO = 'https://rhalley21.github.io/Sistema-Norte/'; // vale se o segredo URL_SITE não existir
const INFINITEPAY_API = 'https://api.checkout.infinitepay.io';
const METODOS_POR_CICLO: Record<string, string[]> = { primeira: ['credit_card'], mensalidade: ['credit_card', 'pix'] };
const EVENTOS_DO_AVISO = ['paid', 'refunded', 'canceled'];
const DIAS_VALIDADE_LINK = 120; // o InfinitePay aceita no máximo 1 ano
const ORDER_NSU_FORMATO = /^ins-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LINK_HTTPS = /^https:\/\/[^\s"'<>]+$/;

function escaparHtml(t: string): string {
  return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function baseDoSite(urlSite: string | undefined | null): string {
  const u = String(urlSite || '').trim() || SITE_PADRAO;
  return u.endsWith('/') ? u : `${u}/`;
}
function metodosDoCiclo(ciclo: string): string[] {
  return METODOS_POR_CICLO[ciclo] || METODOS_POR_CICLO.primeira;
}
// Como o banco guarda os métodos da cobrança: só cartão, ou cartão e Pix.
function nomeDosMetodos(metodos: string[]): string {
  return metodos.includes('pix') ? 'cartao_pix' : 'cartao';
}
function metodosDaCobranca(nome: string): string[] {
  return nome === 'cartao_pix' ? ['credit_card', 'pix'] : ['credit_card'];
}
// Até quantas parcelas o INETRIS absorve a taxa (padrão 1: à vista). Vem do segredo INFINITEPAY_PARCELAS_ABSORVIDAS, de 0 a 12.
function parcelasAbsorvidas(valor: string | undefined | null): number {
  const texto = String(valor ?? '').trim();
  if (texto === '') return 1; // sem o segredo: padrão à vista (Number('') daria 0, e o cliente passaria a pagar a taxa)
  const n = Number(texto);
  return Number.isInteger(n) && n >= 0 && n <= 12 ? n : 1;
}
// O valor da cobrança do ciclo atual: a mensalidade (depois do primeiro pagamento) ou o primeiro pagamento.
function valorDoCiclo(a: { ultima_cobranca_em?: string | null; mensalidade_centavos: number; primeira_cobranca_centavos: number }): number {
  return a.ultima_cobranca_em ? a.mensalidade_centavos : a.primeira_cobranca_centavos;
}
function novoOrderNsu(): string {
  return `ins-${crypto.randomUUID()}`;
}
function descricaoDoLink(nomePlano: string, ciclo: string, vencimentoISO: string): string {
  const base = ciclo === 'mensalidade' ? `INETRIS plano ${nomePlano}: mensalidade com vencimento em ${formatarDataBR(vencimentoISO)}` : `INETRIS plano ${nomePlano}: primeira mensalidade`;
  return base.slice(0, 128);
}
// O pedido de criação do link, no formato da documentação do Checkout Integrado. Nenhum dado pessoal do cliente vai no pedido: quem
// paga informa os dados dele na página do InfinitePay.
function montarPayloadLink(d: { orderNsu: string; descricao: string; valorCentavos: number; ciclo: string; redirectUrl: string; webhookUrl: string; validoAteISO: string; parcelasAbsorvidas: number }): Record<string, unknown> {
  return {
    order_nsu: d.orderNsu,
    items: [{ description: d.descricao.slice(0, 128), quantity: 1, price: d.valorCentavos }],
    redirect_url: d.redirectUrl,
    webhook: { url: d.webhookUrl, events: EVENTOS_DO_AVISO },
    options: {
      assured_installments: d.parcelasAbsorvidas,
      single_payment: true,
      valid_until: `${d.validoAteISO}T23:59:59-03:00`,
      payment_methods_enabled: metodosDoCiclo(d.ciclo),
    },
  };
}
type Aviso = { evento: string; orderNsu: string; transactionNsu: string | null; slug: string | null; amount: number | null; paidAmount: number | null; captureMethod: string | null; receiptUrl: string | null };
// O aviso do InfinitePay, lido com desconfiança (ele NÃO tem assinatura: qualquer um pode mandar um): só se aproveita o que tem o
// formato certo; nada daqui vale como prova de pagamento, que só vem da verificação no próprio InfinitePay.
function lerAviso(corpo: unknown): Aviso | null {
  if (!corpo || typeof corpo !== 'object') return null;
  const c = corpo as Record<string, unknown>;
  const txt = (v: unknown, n: number): string => (typeof v === 'string' ? v.trim().slice(0, n) : '');
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null);
  const evento = txt(c.event_type, 40);
  const orderNsu = txt(c.order_nsu, 80);
  if (!evento || !ORDER_NSU_FORMATO.test(orderNsu)) return null;
  const recibo = txt(c.receipt_url, 500);
  return {
    evento,
    orderNsu,
    transactionNsu: txt(c.transaction_nsu, 80) || null,
    slug: txt(c.slug, 80) || txt(c.invoice_slug, 80) || null,
    amount: num(c.amount),
    paidAmount: num(c.paid_amount),
    captureMethod: txt(c.capture_method, 20) || null,
    receiptUrl: LINK_HTTPS.test(recibo) ? recibo : null,
  };
}
// Conferência da resposta da verificação (payment_check) contra a cobrança que o NOSSO sistema criou. Só confirma se TUDO bate:
// pago, valor original igual ao da cobrança, valor pago não menor (pode ser maior: juros de parcelamento) e método permitido.
function avaliarVerificacao(resp: unknown, cobranca: { valor_centavos: number; metodos: string }): { confirmado: boolean; motivo: string } {
  const r = (resp && typeof resp === 'object' ? resp : {}) as Record<string, unknown>;
  if (r.success !== true || r.paid !== true) return { confirmado: false, motivo: 'nao_pago' };
  if (typeof r.amount !== 'number' || !Number.isInteger(r.amount) || r.amount !== cobranca.valor_centavos) return { confirmado: false, motivo: 'valor_diferente' };
  if (typeof r.paid_amount !== 'number' || !Number.isInteger(r.paid_amount) || r.paid_amount < r.amount) return { confirmado: false, motivo: 'valor_pago_menor' };
  if (typeof r.capture_method !== 'string' || !metodosDaCobranca(cobranca.metodos).includes(r.capture_method)) return { confirmado: false, motivo: 'metodo_nao_permitido' };
  return { confirmado: true, motivo: 'ok' };
}
const NOMES_FORMA: Record<string, string> = { credit_card: 'Cartão', pix: 'Pix' };
function nomeDaForma(m: string | null): string {
  return (m && NOMES_FORMA[m]) || 'não informada';
}
// E-mail à equipe a cada pagamento confirmado (a prova, com o número da transação para bater com o painel do InfinitePay).
function montarEmailEquipePagamento(d: { empresa: string; plano: string; ciclo: string; valor: string; valorPago: string; forma: string; transacao: string; recibo: string | null; origem: string; proximo: string }): { assunto: string; corpoHtml: string } {
  const { empresa, plano, ciclo, valor, valorPago, forma, transacao, recibo, origem, proximo } = d;
  return {
    assunto: `Pagamento confirmado: ${empresa.replace(/\s+/g, ' ').slice(0, 70)} (${valor}, ${forma})`,
    corpoHtml: `<p>O sistema <b>confirmou um pagamento</b> depois de conferir no InfinitePay.</p>
<table style="border-collapse:collapse;font-size:14px;"><tr><td style="padding:3px 14px 3px 0;color:#555;">Empresa</td><td><b>${escaparHtml(empresa)}</b></td></tr><tr><td style="padding:3px 14px 3px 0;color:#555;">Plano</td><td><b>${escaparHtml(plano)}</b></td></tr><tr><td style="padding:3px 14px 3px 0;color:#555;">Pagamento</td><td><b>${escaparHtml(ciclo)}</b></td></tr><tr><td style="padding:3px 14px 3px 0;color:#555;">Valor da cobrança</td><td><b>${escaparHtml(valor)}</b></td></tr><tr><td style="padding:3px 14px 3px 0;color:#555;">Valor pago</td><td><b>${escaparHtml(valorPago)}</b></td></tr><tr><td style="padding:3px 14px 3px 0;color:#555;">Forma</td><td><b>${escaparHtml(forma)}</b></td></tr><tr><td style="padding:3px 14px 3px 0;color:#555;">Transação</td><td><b>${escaparHtml(transacao)}</b></td></tr><tr><td style="padding:3px 14px 3px 0;color:#555;">Comprovante</td><td><b>${escaparHtml(recibo || 'não informado')}</b></td></tr><tr><td style="padding:3px 14px 3px 0;color:#555;">Chegou por</td><td><b>${escaparHtml(origem)}</b></td></tr><tr><td style="padding:3px 14px 3px 0;color:#555;">Próximo vencimento</td><td><b>${escaparHtml(proximo)}</b></td></tr></table>
<p style="color:#666;font-size:12px;">Use o número da transação para conferir no painel do InfinitePay.</p>`,
  };
}
// E-mail de ATENÇÃO à equipe: algo que o sistema NÃO resolve sozinho (valor diferente, estorno, pagamento duplicado...).
function montarEmailAlerta(d: { titulo: string; empresa: string; motivo: string; valor: string; transacao: string }): { assunto: string; corpoHtml: string } {
  const { titulo, empresa, motivo, valor, transacao } = d;
  return {
    assunto: `ATENÇÃO: ${titulo.replace(/\s+/g, ' ').slice(0, 80)} (${empresa.replace(/\s+/g, ' ').slice(0, 60)})`,
    corpoHtml: `<p><b>${escaparHtml(titulo)}</b></p>
<table style="border-collapse:collapse;font-size:14px;"><tr><td style="padding:3px 14px 3px 0;color:#555;">Empresa</td><td><b>${escaparHtml(empresa)}</b></td></tr><tr><td style="padding:3px 14px 3px 0;color:#555;">O que aconteceu</td><td><b>${escaparHtml(motivo)}</b></td></tr><tr><td style="padding:3px 14px 3px 0;color:#555;">Valor</td><td><b>${escaparHtml(valor)}</b></td></tr><tr><td style="padding:3px 14px 3px 0;color:#555;">Transação</td><td><b>${escaparHtml(transacao)}</b></td></tr></table>
<p>Nenhuma alteração automática foi feita na assinatura por causa deste aviso. Confira no painel do InfinitePay e decida.</p>`,
  };
}
// E-mail ao Administrador: recebemos o pagamento (com o comprovante).
function montarEmailPagamentoCliente(d: { nome: string; empresa: string; valor: string; proximo: string; recibo: string | null }): { assunto: string; corpoHtml: string } {
  const { nome, empresa, valor, proximo, recibo } = d;
  return {
    assunto: 'Recebemos o seu pagamento do INETRIS',
    corpoHtml: `<p>Olá, ${escaparHtml(nome)}!</p>
<p>Recebemos o pagamento de <b>${escaparHtml(valor)}</b> da empresa <b>${escaparHtml(empresa)}</b>. Obrigado por continuar com o INETRIS!</p>
<p>A próxima mensalidade vence em <b>${escaparHtml(proximo)}</b>; o link de pagamento chega no seu e-mail 3 dias antes.</p>
<p>${recibo && LINK_HTTPS.test(recibo) ? `<a href="${escaparHtml(recibo)}">Ver o comprovante</a>` : 'O comprovante também fica disponível no e-mail do InfinitePay.'}</p>
<p>Instituto INETRIS</p>`,
  };
}
// ---- fim: lógica da cobrança ----------------------------------------------------------------------

// deno-lint-ignore no-explicit-any
type Banco = any;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ConfigInfinitePay = { apiKey: string; handle: string; parcelas: number; siteBase: string; supabaseUrl: string };
function configInfinitePay(): ConfigInfinitePay {
  return {
    apiKey: Deno.env.get('INFINITEPAY_API_KEY') || '',
    handle: Deno.env.get('INFINITEPAY_HANDLE') || '',
    parcelas: parcelasAbsorvidas(Deno.env.get('INFINITEPAY_PARCELAS_ABSORVIDAS')),
    siteBase: baseDoSite(Deno.env.get('URL_SITE')),
    supabaseUrl: Deno.env.get('SUPABASE_URL') || '',
  };
}

async function dentroDoLimite(admin: Banco, chave: string, acao: string, maxTentativas: number, janelaHoras: number): Promise<boolean> {
  const desde = new Date(Date.now() - janelaHoras * 3600000).toISOString();
  const { count } = await admin.from('rate_limit_log').select('*', { count: 'exact', head: true }).eq('chave', chave).eq('acao', acao).gte('criado_em', desde);
  if ((count || 0) >= maxTentativas) return false;
  await admin.from('rate_limit_log').insert({ chave, acao });
  return true;
}
function ipDoRequisitante(req: Request): string {
  const encaminhado = req.headers.get('x-forwarded-for');
  if (encaminhado) return encaminhado.split(',')[0].trim();
  return req.headers.get('cf-connecting-ip') || 'desconhecido';
}
// Só o servidor (a rotina diária) chama as ações de sistema: a prova é a chave de serviço, que nenhum navegador tem.
function ehChamadaDoServidor(req: Request): boolean {
  const chave = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  return !!chave && (req.headers.get('Authorization') || '') === `Bearer ${chave}`;
}
async function enviarEmail(para: string, assunto: string, corpoHtml: string): Promise<boolean> {
  try {
    const resp = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/enviar-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}` },
      body: JSON.stringify({ destinatario: para, assunto, corpoHtml }),
    });
    if (!resp.ok) console.error('enviar-email recusou o e-mail da cobrança:', resp.status);
    return resp.ok;
  } catch (e) {
    console.error('Falha ao chamar enviar-email (cobrança):', e);
    return false;
  }
}
async function avisarEquipe(email: { assunto: string; corpoHtml: string }) {
  await enviarEmail(Deno.env.get('EMAIL_EQUIPE') || 'inetris25@gmail.com', email.assunto, email.corpoHtml);
}

async function linkDoPlano(admin: Banco, plano: string, tipo: string): Promise<string | null> {
  const { data } = await admin.from('links_pagamento').select('url').eq('plano', plano).eq('tipo', tipo).maybeSingle();
  return data && typeof data.url === 'string' ? data.url : null;
}
async function registrarEvento(admin: Banco, empresaId: string, tipo: string, chave: string, detalhes: Record<string, unknown>): Promise<boolean> {
  const { error } = await admin.from('assinaturas_eventos').insert({ empresa_id: empresaId, tipo, chave, detalhes });
  if (!error) return true;
  if (!/duplicate|unique/i.test(String(error.message))) console.error('Falha ao registrar evento de cobrança:', error.message);
  return false;
}

// ---- Conversa com o InfinitePay (a chave nunca é registrada nem devolvida) ----
async function criarLinkNoInfinitePay(cfg: ConfigInfinitePay, payload: Record<string, unknown>): Promise<{ url: string | null; erro?: string }> {
  try {
    const resp = await fetch(`${INFINITEPAY_API}/links`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Api-Key': cfg.apiKey }, body: JSON.stringify(payload) });
    if (!resp.ok) return { url: null, erro: `o InfinitePay recusou o pedido (HTTP ${resp.status})` };
    const j = await resp.json();
    const url = j && typeof j.url === 'string' ? j.url : '';
    return LINK_HTTPS.test(url) ? { url } : { url: null, erro: 'a resposta não trouxe um link válido' };
  } catch (_) {
    return { url: null, erro: 'falha de rede ao falar com o InfinitePay' };
  }
}
async function verificarNoInfinitePay(cfg: ConfigInfinitePay, orderNsu: string, transactionNsu: string, slug: string): Promise<{ ok: boolean; dados: unknown }> {
  try {
    const resp = await fetch(`${INFINITEPAY_API}/payment_check`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ handle: cfg.handle, order_nsu: orderNsu, transaction_nsu: transactionNsu, slug }) });
    if (!resp.ok) return { ok: false, dados: null };
    return { ok: true, dados: await resp.json() };
  } catch (_) {
    return { ok: false, dados: null };
  }
}

// Garante a cobrança do ciclo atual (uma por empresa, ciclo, vencimento e valor) com o link PRÓPRIO dela. Sem a chave do InfinitePay
// configurada, ou se o InfinitePay falhar, cai no link fixo do plano (nesse caso a confirmação é manual no Super Admin).
async function garantirCobranca(admin: Banco, a: Record<string, any>, hojeISO: string): Promise<{ link: string | null; origem: 'api' | 'fixo' | null; paga?: boolean }> {
  const ciclo = tipoDoLink(a);
  const vencimento = dataDoCiclo(a as CicloAssinatura);
  if (!janelaDoLink(a.status, vencimento, hojeISO)) return { link: null, origem: null };
  const fixo = async () => ({ link: await linkDoPlano(admin, a.plano, ciclo), origem: 'fixo' as const });
  const cfg = configInfinitePay();
  if (!cfg.apiKey || !cfg.handle || !cfg.supabaseUrl) return await fixo();
  const valor = valorDoCiclo(a as { ultima_cobranca_em?: string | null; mensalidade_centavos: number; primeira_cobranca_centavos: number });
  const buscar = async () => (await admin.from('cobrancas').select('*').eq('empresa_id', a.empresa_id).eq('ciclo', ciclo).eq('vencimento', vencimento).eq('valor_centavos', valor).maybeSingle()).data;
  let c = await buscar();
  if (c && c.status === 'paga') return { link: null, origem: null, paga: true };
  if (c && c.status === 'cancelada') return await fixo();
  if (c && c.link_url && c.link_valido_ate && c.link_valido_ate >= hojeISO) return { link: c.link_url, origem: 'api' };
  const orderNsu = novoOrderNsu();
  if (!c) {
    const { error } = await admin.from('cobrancas').insert({ empresa_id: a.empresa_id, ciclo, vencimento, valor_centavos: valor, metodos: nomeDosMetodos(metodosDoCiclo(ciclo)), order_nsu: orderNsu });
    c = await buscar();
    if (!c) {
      console.error('Não consegui criar a cobrança:', error ? error.message : 'sem motivo');
      return await fixo();
    }
    if (c.link_url && c.link_valido_ate && c.link_valido_ate >= hojeISO) return { link: c.link_url, origem: 'api' }; // outra chamada criou ao mesmo tempo
  } else {
    // o link anterior venceu: o pedido ganha um código novo (o antigo não pode mais ser pago)
    await admin.from('cobrancas').update({ order_nsu: orderNsu, link_url: null, link_valido_ate: null }).eq('id', c.id).eq('status', 'aberta');
    c = { ...c, order_nsu: orderNsu };
  }
  const validoAteISO = somarDias(hojeISO, DIAS_VALIDADE_LINK);
  const plano = planoPorChave(a.plano);
  const payload = montarPayloadLink({
    orderNsu: c.order_nsu,
    descricao: descricaoDoLink(plano ? plano.nome : String(a.plano), ciclo, vencimento),
    valorCentavos: valor,
    ciclo,
    redirectUrl: `${cfg.siteBase}pagamento-retorno.html`,
    webhookUrl: `${cfg.supabaseUrl}/functions/v1/cobranca?acao=aviso`,
    validoAteISO,
    parcelasAbsorvidas: cfg.parcelas,
  });
  const r = await criarLinkNoInfinitePay(cfg, payload);
  if (!r.url) {
    console.error('Falha ao criar o link no InfinitePay:', r.erro);
    return await fixo();
  }
  await admin.from('cobrancas').update({ link_url: r.url, link_valido_ate: validoAteISO }).eq('id', c.id);
  return { link: r.url, origem: 'api' };
}

async function resumoDaEmpresa(admin: Banco, empresaId: string, hojeISO: string) {
  const { data: a } = await admin.from('assinaturas').select('*').eq('empresa_id', empresaId).maybeSingle();
  if (!a) return null;
  const janela = janelaDoLink(a.status, dataDoCiclo(a), hojeISO);
  const link = janela ? (await garantirCobranca(admin, a, hojeISO)).link : null;
  return montarResumo(a, link, hojeISO);
}

// A mesma confirmação para o clique do Super Admin e para o pagamento verificado: a assinatura fica ativa, o vencimento anda um
// mês, a empresa é cliente e SÓ quem foi suspenso pela cobrança volta a ter acesso. Devolve a mensagem de erro, ou null.
async function confirmarAssinatura(admin: Banco, empresaId: string, a: Record<string, any>, por: string | null, agoraISO: string, hojeISO: string): Promise<string | null> {
  const { error: erroA } = await admin
    .from('assinaturas')
    .update({ status: 'ativa', pago_em: agoraISO, pago_confirmado_por: por, ultima_cobranca_em: hojeISO, proxima_cobranca_em: proximoVencimento(a as CicloAssinatura, hojeISO) })
    .eq('empresa_id', empresaId);
  if (erroA) return erroA.message;
  const { error: erroE } = await admin.from('empresas').update(a.status === 'suspensa' ? { is_pagante: true, acesso_suspenso: false } : { is_pagante: true }).eq('id', empresaId);
  if (erroE) return `Pagamento registrado, mas não consegui liberar a empresa: ${erroE.message}`;
  // o link aberto deste ciclo (de outro valor, por exemplo) não pode mais ser pago por engano
  await admin.from('cobrancas').update({ status: 'cancelada' }).eq('empresa_id', empresaId).eq('vencimento', dataDoCiclo(a as CicloAssinatura)).eq('status', 'aberta');
  return null;
}

type ResultadoPagamento = { estado: 'confirmado' | 'ja_processada' | 'pendente' | 'divergente' | 'erro_verificacao' | 'sem_efeito' };
// O coração: confere o pagamento NO INFINITEPAY (o aviso, sozinho, não vale nada) e só então confirma. Cada saída anormal deixa
// registro e avisa a equipe; nada além do óbvio muda a assinatura sozinho.
async function processarPagamento(admin: Banco, c: Record<string, any>, dados: { transactionNsu: string | null; slug: string | null; recibo: string | null }, origem: 'aviso' | 'retorno', agoraISO: string, hojeISO: string): Promise<ResultadoPagamento> {
  if (c.status === 'paga') return { estado: 'ja_processada' };
  if (!dados.transactionNsu || !dados.slug) return { estado: 'erro_verificacao' };
  const cfg = configInfinitePay();
  if (!cfg.handle) return { estado: 'erro_verificacao' };
  const v = await verificarNoInfinitePay(cfg, c.order_nsu, dados.transactionNsu, dados.slug);
  if (!v.ok) return { estado: 'erro_verificacao' };
  const av = avaliarVerificacao(v.dados, c as { valor_centavos: number; metodos: string });
  const { data: empresa } = await admin.from('empresas').select('nome_fantasia').eq('id', c.empresa_id).maybeSingle();
  const nomeEmpresa = (empresa && empresa.nome_fantasia) || 'empresa sem nome';
  const r = (v.dados && typeof v.dados === 'object' ? v.dados : {}) as Record<string, any>;
  if (!av.confirmado) {
    if (av.motivo === 'nao_pago') return { estado: 'pendente' };
    const motivos: Record<string, string> = {
      valor_diferente: 'o valor cobrado no InfinitePay é diferente do valor da cobrança',
      valor_pago_menor: 'o valor pago é menor que o valor da cobrança',
      metodo_nao_permitido: 'a forma de pagamento não é permitida nesta cobrança (primeiro pagamento: só cartão)',
    };
    if (await registrarEvento(admin, c.empresa_id, 'pagamento_divergente', dados.transactionNsu, { motivo: av.motivo, order_nsu: c.order_nsu, amount: r.amount ?? null, paid_amount: r.paid_amount ?? null, metodo: r.capture_method ?? null })) {
      await avisarEquipe(montarEmailAlerta({ titulo: 'Pagamento divergente: NÃO foi confirmado', empresa: nomeEmpresa, motivo: motivos[av.motivo] || av.motivo, valor: formatarReais(Number(r.amount) || 0), transacao: dados.transactionNsu }));
    }
    return { estado: 'divergente' };
  }
  // Prova feita. Marca a cobrança como paga (só uma vez, mesmo com dois avisos ao mesmo tempo) e só então mexe na assinatura.
  const { data: marcadas, error: erroMarca } = await admin
    .from('cobrancas')
    .update({ status: 'paga', paga_em: agoraISO, transaction_nsu: dados.transactionNsu, slug: dados.slug, capture_method: r.capture_method, valor_pago_centavos: r.paid_amount, receipt_url: dados.recibo, origem_confirmacao: origem })
    .eq('id', c.id)
    .neq('status', 'paga')
    .select('id');
  if (erroMarca) {
    if (/duplicate|unique/i.test(String(erroMarca.message))) {
      // a MESMA transação do InfinitePay já confirmou outra cobrança: nunca confirma duas
      if (await registrarEvento(admin, c.empresa_id, 'pagamento_divergente', dados.transactionNsu, { motivo: 'transacao_ja_usada', order_nsu: c.order_nsu })) {
        await avisarEquipe(montarEmailAlerta({ titulo: 'Pagamento divergente: NÃO foi confirmado', empresa: nomeEmpresa, motivo: 'esta transação do InfinitePay já foi usada para confirmar outra cobrança', valor: formatarReais(Number(r.amount) || 0), transacao: dados.transactionNsu }));
      }
      return { estado: 'divergente' };
    }
    console.error('Não consegui marcar a cobrança como paga:', erroMarca.message);
    return { estado: 'erro_verificacao' };
  }
  if (!marcadas || marcadas.length === 0) return { estado: 'ja_processada' };

  const { data: a } = await admin.from('assinaturas').select('*').eq('empresa_id', c.empresa_id).maybeSingle();
  const valorTxt = formatarReais(c.valor_centavos);
  const valorPagoTxt = formatarReais(r.paid_amount);
  const semEfeito = async (motivo: string): Promise<ResultadoPagamento> => {
    await registrarEvento(admin, c.empresa_id, 'pagamento_sem_efeito', dados.transactionNsu as string, { motivo, order_nsu: c.order_nsu, valor: c.valor_centavos });
    await avisarEquipe(montarEmailAlerta({ titulo: 'Pagamento recebido que NÃO alterou a assinatura', empresa: nomeEmpresa, motivo, valor: valorPagoTxt, transacao: dados.transactionNsu as string }));
    return { estado: 'sem_efeito' };
  };
  if (!a) return await semEfeito('a empresa não tem assinatura');
  if (a.status === 'cancelada') return await semEfeito('a assinatura está cancelada (talvez seja preciso devolver o valor)');
  if (c.status === 'cancelada' || c.vencimento !== dataDoCiclo(a) || c.valor_centavos !== valorDoCiclo(a) || !podeConfirmarPagamento(a.status, dataDoCiclo(a), hojeISO)) {
    return await semEfeito('este pagamento não corresponde ao ciclo atual da assinatura (já confirmado antes ou valor de outro plano)');
  }
  const erro = await confirmarAssinatura(admin, c.empresa_id, a, null, agoraISO, hojeISO);
  if (erro) {
    console.error('Pagamento verificado, mas falhou ao confirmar a assinatura:', erro);
    return { estado: 'erro_verificacao' };
  }
  const proximo = formatarDataBR(proximoVencimento(a as CicloAssinatura, hojeISO));
  await registrarEvento(admin, c.empresa_id, 'pagamento_confirmado', dados.transactionNsu, { via: 'infinitepay', origem, order_nsu: c.order_nsu, ciclo: c.ciclo, valor: c.valor_centavos, valor_pago: r.paid_amount, metodo: r.capture_method, slug: dados.slug });
  const plano = planoPorChave(a.plano);
  const eq = montarEmailEquipePagamento({
    empresa: nomeEmpresa,
    plano: plano ? plano.nome : String(a.plano),
    ciclo: c.ciclo === 'mensalidade' ? 'mensalidade' : 'primeiro pagamento',
    valor: valorTxt,
    valorPago: valorPagoTxt,
    forma: nomeDaForma(r.capture_method),
    transacao: dados.transactionNsu,
    recibo: dados.recibo,
    origem: origem === 'aviso' ? 'aviso do InfinitePay (conferido)' : 'retorno do cliente (conferido)',
    proximo,
  });
  await avisarEquipe(eq);
  const { data: donos } = await admin.from('perfis').select('nome, email').eq('empresa_id', c.empresa_id).eq('papel', 'owner').eq('desativado', false);
  for (const d of (donos || []).filter((x: { email: string | null }) => x.email)) {
    const e = montarEmailPagamentoCliente({ nome: d.nome || '', empresa: nomeEmpresa, valor: valorTxt, proximo, recibo: dados.recibo });
    await enviarEmail(d.email, e.assunto, e.corpoHtml);
  }
  return { estado: 'confirmado' };
}

// O aviso do InfinitePay (webhook). Responde 200 quando tratou (inclusive quando ignorou), e 400 quando o InfinitePay deve tentar de
// novo (verificação indisponível ou pagamento ainda não aprovado).
async function tratarAviso(req: Request, admin: Banco, agoraISO: string, hojeISO: string): Promise<Response> {
  if (!(await dentroDoLimite(admin, ipDoRequisitante(req), 'cobranca_aviso', 600, 1))) return jsonResponse({ error: 'Muitas notificações.' }, 429);
  const texto = await req.text();
  if (texto.length > 20000) return jsonResponse({ error: 'Corpo grande demais.' }, 413);
  let corpo: unknown;
  try {
    corpo = JSON.parse(texto);
  } catch (_) {
    return jsonResponse({ error: 'JSON inválido.' }, 400);
  }
  const aviso = lerAviso(corpo);
  if (!aviso) return jsonResponse({ ignorado: 'formato' });
  const { data: c } = await admin.from('cobrancas').select('*').eq('order_nsu', aviso.orderNsu).maybeSingle();
  if (!c) return jsonResponse({ ignorado: 'pedido_desconhecido' });
  if (aviso.evento === 'paid') {
    const r = await processarPagamento(admin, c, { transactionNsu: aviso.transactionNsu, slug: aviso.slug, recibo: aviso.receiptUrl }, 'aviso', agoraISO, hojeISO);
    return jsonResponse({ estado: r.estado }, r.estado === 'pendente' || r.estado === 'erro_verificacao' ? 400 : 200);
  }
  if (aviso.evento === 'refunded' || aviso.evento === 'canceled') {
    // Estorno e cancelamento NÃO são desfeitos sozinhos: a documentação não diz como a verificação responde depois deles.
    const { data: empresa } = await admin.from('empresas').select('nome_fantasia').eq('id', c.empresa_id).maybeSingle();
    const tipo = aviso.evento === 'refunded' ? 'estorno_informado' : 'cancelamento_informado';
    const chave = aviso.transactionNsu || aviso.orderNsu;
    if (await registrarEvento(admin, c.empresa_id, tipo, chave, { order_nsu: aviso.orderNsu, valor: c.valor_centavos, verificado: false })) {
      await avisarEquipe(montarEmailAlerta({ titulo: aviso.evento === 'refunded' ? 'O InfinitePay informou um ESTORNO' : 'O InfinitePay informou um cancelamento', empresa: (empresa && empresa.nome_fantasia) || 'empresa sem nome', motivo: 'informação do InfinitePay, ainda não verificada', valor: formatarReais(c.valor_centavos), transacao: chave }));
    }
    return jsonResponse({ registrado: true });
  }
  return jsonResponse({ ignorado: 'evento' });
}

// O retorno do cliente depois de pagar: a página de retorno manda os dados da transação e o sistema confere do mesmo jeito.
async function tratarRetorno(corpo: Record<string, any>, req: Request, admin: Banco, agoraISO: string, hojeISO: string): Promise<Response> {
  if (!(await dentroDoLimite(admin, ipDoRequisitante(req), 'cobranca_retorno', 120, 1))) return jsonResponse({ error: 'Muitas tentativas.' }, 429);
  const orderNsu = String(corpo.order_nsu || '').trim();
  const transactionNsu = String(corpo.transaction_nsu || '').trim().slice(0, 80);
  const slug = String(corpo.slug || '').trim().slice(0, 80);
  if (!ORDER_NSU_FORMATO.test(orderNsu) || !/^[0-9a-zA-Z-]{8,80}$/.test(transactionNsu) || !/^[0-9a-zA-Z_-]{3,80}$/.test(slug)) return jsonResponse({ estado: 'desconhecido' });
  const { data: c } = await admin.from('cobrancas').select('*').eq('order_nsu', orderNsu).maybeSingle();
  if (!c) return jsonResponse({ estado: 'desconhecido' });
  const recibo = String(corpo.receipt_url || '').trim().slice(0, 500);
  const r = await processarPagamento(admin, c, { transactionNsu, slug, recibo: LINK_HTTPS.test(recibo) ? recibo : null }, 'retorno', agoraISO, hojeISO);
  const estado = r.estado === 'confirmado' || r.estado === 'ja_processada' || r.estado === 'sem_efeito' ? 'confirmado' : r.estado === 'divergente' ? 'divergente' : 'pendente';
  return jsonResponse({ estado });
}

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    const aviso = new URL(req.url).searchParams.get('acao') === 'aviso';
    if (Deno.env.get('COBRANCA_ATIVA') !== 'true') {
      // desligada: o "resumo" diz isso (o site esconde tudo) e as demais ações recusam
      let acao = '';
      if (!aviso) {
        try {
          acao = String((await req.json())?.action || '');
        } catch (_) {
          /* corpo vazio */
        }
      }
      return acao === 'resumo' ? jsonResponse({ ativa: false }) : jsonResponse({ error: 'A cobrança ainda não está ativa.' }, 403);
    }
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const agoraISO = new Date().toISOString();
    const hojeISO = dataBrasilDe(agoraISO) as string;

    // ---- Pública: o aviso do InfinitePay (nada vale sem a verificação no próprio InfinitePay) ----
    if (aviso) return await tratarAviso(req, admin, agoraISO, hojeISO);

    let body: Record<string, any>;
    try {
      body = await req.json();
    } catch (_) {
      return jsonResponse({ error: 'Corpo da requisição inválido.' }, 400);
    }
    const action = String(body?.action || '');

    // ---- Pública: o retorno do cliente depois de pagar (também conferido no InfinitePay) ----
    if (action === 'retorno') return await tratarRetorno(body, req, admin, agoraISO, hojeISO);

    // ---- De sistema: a rotina diária pede o link da cobrança (só com a chave de serviço) ----
    if (action === 'garantir_cobranca') {
      if (!ehChamadaDoServidor(req)) return jsonResponse({ error: 'Ação restrita ao servidor.' }, 403);
      const empresaId = String(body?.empresa_id || '');
      if (!UUID.test(empresaId)) return jsonResponse({ error: 'empresa_id inválido.' }, 400);
      const { data: a } = await admin.from('assinaturas').select('*').eq('empresa_id', empresaId).maybeSingle();
      if (!a) return jsonResponse({ link: null, origem: null });
      const g = await garantirCobranca(admin, a, hojeISO);
      return jsonResponse({ link: g.link, origem: g.origem });
    }

    // ---- Quem está chamando? (a sessão de quem está logado) ----
    const auth = req.headers.get('Authorization') || '';
    const principal = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } });
    const {
      data: { user },
    } = await principal.auth.getUser();
    if (!user) return jsonResponse({ error: 'Sessão inválida ou expirada.' }, 401);

    // ---- Ação do Super Admin ----
    if (action === 'confirmar_pagamento') {
      const { data: sa } = await admin.from('super_admins').select('id').eq('id', user.id).maybeSingle();
      if (!sa) return jsonResponse({ error: 'Só o Super Admin confirma pagamentos.' }, 403);
      const empresaId = String(body?.empresa_id || '');
      if (!UUID.test(empresaId)) return jsonResponse({ error: 'empresa_id inválido.' }, 400);
      const { data: a } = await admin.from('assinaturas').select('status, primeira_cobranca_em, proxima_cobranca_em, ultima_cobranca_em').eq('empresa_id', empresaId).maybeSingle();
      if (!a) return jsonResponse({ error: 'Esta empresa não tem assinatura.' }, 404);
      if (!podeConfirmarPagamento(a.status, dataDoCiclo(a), hojeISO)) return jsonResponse({ error: `Não dá para confirmar pagamento de uma assinatura "${a.status}" que ainda não está perto do vencimento.` }, 409);
      const erro = await confirmarAssinatura(admin, empresaId, a, user.id, agoraISO, hojeISO);
      if (erro) return jsonResponse({ error: erro }, 500);
      await registrarEvento(admin, empresaId, 'pagamento_confirmado', agoraISO, { via: 'manual', por: user.id, dia: hojeISO });
      return jsonResponse({ ok: true, resumo: await resumoDaEmpresa(admin, empresaId, hojeISO) });
    }

    // ---- Ações do Administrador da empresa ----
    const { data: perfil } = await admin.from('perfis').select('id, empresa_id, papel, desativado').eq('id', user.id).maybeSingle();
    if (!perfil || perfil.desativado) return jsonResponse({ error: 'Perfil não encontrado.' }, 403);
    if (perfil.papel !== 'owner') return jsonResponse({ error: 'Só o Administrador da empresa vê e altera a cobrança.' }, 403);
    const empresaId = perfil.empresa_id as string;

    if (action === 'resumo') {
      const { data: empresa } = await admin.from('empresas').select('trial_ate, is_pagante').eq('id', empresaId).maybeSingle();
      return jsonResponse({
        ativa: true,
        assinatura: await resumoDaEmpresa(admin, empresaId, hojeISO),
        planos: listaDePlanos(),
        trialAte: empresa && empresa.trial_ate ? dataBrasilDe(empresa.trial_ate) : null,
        ehPagante: !!(empresa && empresa.is_pagante),
      });
    }

    if (action === 'escolher_plano') {
      const plano = planoPorChave(body?.plano);
      if (!plano) return jsonResponse({ error: 'Plano inválido.' }, 400);
      const { data: empresa } = await admin.from('empresas').select('trial_ate, is_pagante').eq('id', empresaId).maybeSingle();
      if (!empresa) return jsonResponse({ error: 'Empresa não encontrada.' }, 404);
      if (empresa.is_pagante) return jsonResponse({ error: 'Esta empresa já é cliente.' }, 409);
      if (!empresa.trial_ate) return jsonResponse({ error: 'Esta empresa não está em teste grátis.' }, 400);
      const { data: existente } = await admin.from('assinaturas').select('status').eq('empresa_id', empresaId).maybeSingle();
      if (!podeEscolherPlano(existente ? existente.status : null)) return jsonResponse({ error: 'O plano não pode mais ser trocado por aqui. Fale com a gente.' }, 409);
      const fimDoTeste = dataBrasilDe(empresa.trial_ate) as string;
      const dataCobranca = fimDoTeste > hojeISO ? fimDoTeste : hojeISO;
      const v = valoresDoPlano(plano);
      const { error: erro } = await admin.from('assinaturas').upsert(
        {
          empresa_id: empresaId,
          plano: plano.chave,
          mensalidade_centavos: v.mensalidade,
          implantacao_centavos: v.implantacao,
          primeira_cobranca_centavos: v.total,
          primeira_cobranca_em: dataCobranca,
          status: statusParaData(dataCobranca, hojeISO),
          aceite_em: agoraISO,
          aceite_por: user.id,
          aceite_versao: VERSAO_ACEITE,
          aceite_texto: textoDoAceite(plano, dataCobranca),
          cancelada_em: null,
          cancelada_por: null,
          motivo_cancelamento: null,
        },
        { onConflict: 'empresa_id' }
      );
      if (erro) return jsonResponse({ error: erro.message }, 500);
      await registrarEvento(admin, empresaId, 'plano_escolhido', agoraISO, { plano: plano.chave, total: v.total, data: dataCobranca, versao: VERSAO_ACEITE, por: user.id });
      return jsonResponse({ ok: true, resumo: await resumoDaEmpresa(admin, empresaId, hojeISO) });
    }

    if (action === 'cancelar') {
      const { data: a } = await admin.from('assinaturas').select('status').eq('empresa_id', empresaId).maybeSingle();
      if (!a) return jsonResponse({ error: 'Não há assinatura para cancelar.' }, 404);
      if (podeCancelar(a.status)) {
        const motivo = String(body?.motivo || '').trim().slice(0, 300) || null;
        const { error } = await admin.from('assinaturas').update({ status: 'cancelada', cancelada_em: agoraISO, cancelada_por: user.id, motivo_cancelamento: motivo }).eq('empresa_id', empresaId);
        if (error) return jsonResponse({ error: error.message }, 500);
        await registrarEvento(admin, empresaId, 'cancelada', agoraISO, { por: user.id, estava: a.status });
      }
      return jsonResponse({ ok: true, resumo: await resumoDaEmpresa(admin, empresaId, hojeISO) });
    }

    return jsonResponse({ error: `Ação desconhecida: "${action}".` }, 400);
  } catch (e) {
    console.error('Erro na função cobranca:', e);
    return jsonResponse({ error: 'Erro interno: ' + String(e) }, 500);
  }
});
