-- =========================================================================
-- 50 - PONTO SO NO TABLET
-- -------------------------------------------------------------------------
-- Chave da empresa: ligada, o ponto so vale no tablet da entrada (com a conferencia de rosto). O celular de cada
-- pessoa passa a mostrar apenas as horas e o servidor recusa a batida feita fora do tablet.
-- Fica na tabela empresa_ponto_seguranca (sql/22), que o navegador nao le: quem le e grava e a Edge Function "ponto",
-- conferindo que quem muda e o Administrador ou o RH.
-- Seguro rodar mais de uma vez.
-- =========================================================================

alter table empresa_ponto_seguranca
  add column if not exists so_tablet boolean not null default false;

insert into migrations_aplicadas (arquivo) values ('50-ponto-tablet.sql')
  on conflict (arquivo) do nothing;
