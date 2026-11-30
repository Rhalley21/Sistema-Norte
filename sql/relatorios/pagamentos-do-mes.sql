-- =========================================================================
-- RELATORIO: pagamentos confirmados no MES PASSADO (para o financeiro e o contador).
-- Cole no SQL Editor do Supabase e rode. Nao altera nada, so le.
-- Cada linha e um pagamento que o sistema CONFERIU no InfinitePay. Compare a coluna transacao_infinitepay com o extrato do InfinitePay.
-- Para outro mes, troque o 1 de make_interval(months => 1) por 2 (dois meses atras), 3, e assim por diante; o fim do periodo
-- tambem acompanha (troque os dois numeros).
-- =========================================================================
with periodo as (
  select
    (date_trunc('month', now() at time zone 'America/Sao_Paulo') - make_interval(months => 1)) at time zone 'America/Sao_Paulo' as inicio,
    date_trunc('month', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo' as fim
)
select
  e.nome_fantasia as empresa,
  c.ciclo as pagamento,
  round(c.valor_centavos / 100.0, 2) as valor_da_cobranca,
  round(c.valor_pago_centavos / 100.0, 2) as valor_pago,
  case c.capture_method when 'pix' then 'Pix' else 'Cartao' end as forma,
  to_char(c.paga_em at time zone 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') as pago_em,
  c.transaction_nsu as transacao_infinitepay,
  c.origem_confirmacao as confirmado_por
from cobrancas c
join empresas e on e.id = c.empresa_id
cross join periodo p
where c.status = 'paga' and c.paga_em >= p.inicio and c.paga_em < p.fim
order by c.paga_em;
