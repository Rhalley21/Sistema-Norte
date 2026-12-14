-- =========================================================================
-- NORTE — PONTO — Tablet sem internet (v0.143.0)
-- =========================================================================
-- Rode no SQL Editor do BANCO DE PONTO (o projeto separado, vpfesgdeykpaomewqqsm), depois do 07-rosto-tablet.sql.
--
-- Quando a internet cai, o tablet guarda a batida (rosto, foto e hora) e envia sozinho quando ela volta.
-- 1) sem_internet: marca a batida que foi guardada no tablet e enviada depois.
-- 2) id_local: o código que o tablet deu à batida. Se a resposta do envio se perder e o tablet mandar de novo,
--    o índice único impede a batida duplicada.
-- 3) offline_desvio_segundos: quanto o relógio do tablet estava errado (a hora gravada já vem corrigida).
-- registrado_em continua sendo a hora da batida; created_at é a hora em que ela chegou ao servidor.
-- Seguro rodar mais de uma vez.
-- =========================================================================

alter table registros_ponto add column if not exists sem_internet boolean not null default false;
alter table registros_ponto add column if not exists id_local text;
alter table registros_ponto add column if not exists offline_desvio_segundos integer;

alter table registros_ponto drop constraint if exists registros_ponto_id_local_valido;
alter table registros_ponto add constraint registros_ponto_id_local_valido
  check (id_local is null or (length(id_local) between 8 and 64 and id_local !~ '[^A-Za-z0-9-]'));

create unique index if not exists registros_ponto_id_local_unico
  on registros_ponto (empresa_id, id_local) where id_local is not null;
