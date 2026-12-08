-- =========================================================================
-- NORTE — PONTO — Tablet de ponto com conferência de rosto (v0.138.0)
-- =========================================================================
-- Rode no SQL Editor do BANCO DE PONTO (o projeto separado, vpfesgdeykpaomewqqsm), depois do 06-escalonamento.sql.
--
-- 1) rostos_ponto: o rosto cadastrado de cada pessoa. Guarda o "código" do rosto (descritores numéricos, que não
--    permitem montar a foto de volta), o caminho da foto de referência no bucket privado selfies-ponto e quando e
--    por quem a pessoa deu o consentimento (LGPD: dado biométrico é dado sensível).
--    RLS ligado e NENHUMA política: só a Edge Function "ponto" (service_role) lê e grava. O navegador não enxerga.
-- 2) Colunas novas em registros_ponto para a batida feita no tablet: se o rosto conferiu, a distância medida, se a
--    batida espera a conferência do RH e quem estava logado no tablet.
-- 3) registros_ponto_recusados: batida do tablet que o RH recusou sai do cálculo de horas e fica guardada aqui.
-- Seguro rodar mais de uma vez.
-- =========================================================================

create table if not exists rostos_ponto (
  empresa_id uuid not null,
  perfil_id uuid not null,
  descritores jsonb not null,
  foto_path text,
  consentimento_em timestamptz not null,
  consentimento_versao text not null,
  cadastrado_por uuid not null,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  primary key (empresa_id, perfil_id),
  constraint rostos_ponto_descritores_lista check (jsonb_typeof(descritores) = 'array')
);
alter table rostos_ponto enable row level security;
revoke all on table rostos_ponto from anon, authenticated;

alter table registros_ponto add column if not exists rosto_status text;
alter table registros_ponto add column if not exists rosto_distancia real;
alter table registros_ponto add column if not exists conferencia_rosto text;
alter table registros_ponto add column if not exists registrado_por uuid;
alter table registros_ponto add column if not exists conferido_por uuid;
alter table registros_ponto add column if not exists conferido_em timestamptz;

alter table registros_ponto drop constraint if exists registros_ponto_rosto_status_valido;
alter table registros_ponto add constraint registros_ponto_rosto_status_valido
  check (rosto_status is null or rosto_status in ('conferido', 'nao_conferido', 'sem_cadastro'));
alter table registros_ponto drop constraint if exists registros_ponto_conferencia_rosto_valida;
alter table registros_ponto add constraint registros_ponto_conferencia_rosto_valida
  check (conferencia_rosto is null or conferencia_rosto in ('pendente', 'aprovada'));

create index if not exists registros_ponto_conferencia_pendente
  on registros_ponto (empresa_id, registrado_em) where conferencia_rosto = 'pendente';

create table if not exists registros_ponto_recusados (
  id uuid primary key,
  empresa_id uuid not null,
  perfil_id uuid not null,
  tipo text not null,
  registrado_em timestamptz not null,
  selfie_path text,
  rosto_status text,
  rosto_distancia real,
  registrado_por uuid,
  recusado_por uuid not null,
  recusado_em timestamptz not null default now()
);
alter table registros_ponto_recusados enable row level security;
revoke all on table registros_ponto_recusados from anon, authenticated;
