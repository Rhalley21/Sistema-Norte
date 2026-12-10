-- =========================================================================
-- 51 - PIN DO TABLET DE PONTO (DA EMPRESA)
-- -------------------------------------------------------------------------
-- O PIN do tablet passa a ser UM por empresa, criado e trocado so pelo Administrador, e guardado aqui (so o "resumo"
-- do PIN, com sal; o PIN em si nao fica em lugar nenhum). Todos os tablets da empresa usam o mesmo PIN.
-- Tem um contador de erros: 5 PINs errados seguidos bloqueiam por 5 minutos.
-- A tabela empresa_ponto_seguranca (sql/22) o navegador nao le: quem le e grava e a Edge Function "ponto".
-- Seguro rodar mais de uma vez.
-- =========================================================================

alter table empresa_ponto_seguranca add column if not exists pin_tablet_hash text;
alter table empresa_ponto_seguranca add column if not exists pin_tablet_salt text;
alter table empresa_ponto_seguranca add column if not exists pin_tablet_definido_em timestamptz;
alter table empresa_ponto_seguranca add column if not exists pin_tablet_definido_por uuid;
alter table empresa_ponto_seguranca add column if not exists pin_tablet_falhas integer not null default 0;
alter table empresa_ponto_seguranca add column if not exists pin_tablet_bloqueado_ate timestamptz;

insert into migrations_aplicadas (arquivo) values ('51-ponto-pin-tablet.sql')
  on conflict (arquivo) do nothing;
