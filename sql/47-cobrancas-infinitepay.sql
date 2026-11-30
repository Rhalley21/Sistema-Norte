-- =========================================================================
-- 47 - COBRANCAS (uma por empresa e por ciclo) PARA O CHECKOUT INTEGRADO DO INFINITEPAY
-- -------------------------------------------------------------------------
-- Cada empresa recebe, a cada vencimento, um link de pagamento SO DELA, criado pela API do InfinitePay, com um codigo de pedido
-- (order_nsu) unico e impossivel de adivinhar. Quando o pagamento acontece, o InfinitePay avisa o sistema e o proprio sistema
-- CONFERE no InfinitePay antes de confirmar. Esta tabela guarda o que foi pedido e, depois, o que foi pago (a prova):
--   ciclo               primeira (fim do teste) ou mensalidade; metodos: so cartao (primeira) ou cartao e Pix (mensalidade);
--   order_nsu           o codigo do pedido que volta no aviso e no retorno;
--   transaction_nsu     a transacao do InfinitePay (unica: o mesmo pagamento nunca confirma duas cobrancas);
--   valor_centavos      o valor da cobranca; valor_pago_centavos pode ser maior (juros de parcelamento pagos pelo cliente).
-- Quem le: o Administrador (owner) da propria empresa e o Super Admin. Quem escreve: so o servidor (funcao cobranca).
-- Seguro rodar mais de uma vez.
-- =========================================================================

create table if not exists cobrancas (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas (id) on delete cascade,
  ciclo text not null check (ciclo in ('primeira', 'mensalidade')),
  vencimento date not null,
  valor_centavos integer not null check (valor_centavos > 0),
  metodos text not null default 'cartao' check (metodos in ('cartao', 'cartao_pix')),
  order_nsu text not null unique check (order_nsu ~ '^ins-[0-9a-f-]+'),
  link_url text check (link_url is null or (link_url ~ '^https://.' and link_url !~ '[[:space:]]')),
  link_valido_ate date,
  status text not null default 'aberta' check (status in ('aberta', 'paga', 'cancelada')),
  criada_em timestamptz not null default now(),
  paga_em timestamptz,
  transaction_nsu text unique,
  slug text,
  capture_method text check (capture_method is null or capture_method in ('credit_card', 'pix')),
  valor_pago_centavos integer check (valor_pago_centavos is null or valor_pago_centavos > 0),
  receipt_url text check (receipt_url is null or (receipt_url ~ '^https://.' and receipt_url !~ '[[:space:]]')),
  origem_confirmacao text check (origem_confirmacao is null or origem_confirmacao in ('aviso', 'retorno')),
  constraint cobrancas_unica_por_ciclo unique (empresa_id, ciclo, vencimento, valor_centavos),
  constraint cobrancas_paga_coerente check ((status = 'paga') = (paga_em is not null and transaction_nsu is not null))
);

alter table cobrancas enable row level security;

drop policy if exists cobrancas_le_dono on cobrancas;
create policy cobrancas_le_dono on cobrancas for select
  using (empresa_id = empresa_do_usuario() and meu_papel() = 'owner');
drop policy if exists cobrancas_le_super on cobrancas;
create policy cobrancas_le_super on cobrancas for select
  using (sou_super_admin());

revoke all on table cobrancas from anon;
revoke insert, update, delete, truncate on table cobrancas from authenticated;
grant select on table cobrancas to authenticated;

insert into migrations_aplicadas (arquivo) values ('47-cobrancas-infinitepay.sql')
  on conflict (arquivo) do nothing;
