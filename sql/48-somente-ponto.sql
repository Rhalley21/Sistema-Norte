-- =========================================================================
-- 48 - EMPRESA "SOMENTE PONTO"
-- -------------------------------------------------------------------------
-- Para a empresa que contratou apenas o controle de ponto: o sistema mostra so o que serve para o ponto (cadastro da
-- empresa, usuarios, colaboradores, as telas de ponto, pagamento, configuracoes e ajuda) e o cadastro de colaborador fica
-- simples (nome, funcao escrita a mao e jornada, sem estrutura, cargo nem desenho de cargo).
--
-- Quem decide: so o Super Admin. A empresa NAO consegue mudar esta coluna, porque o gatilho de protecao de empresas
-- (sql/45) recusa qualquer coluna fora do cadastro basico para quem nao e Super Admin.
-- Somente ponto exige o ponto ligado (a restricao abaixo garante).
-- Seguro rodar mais de uma vez.
-- =========================================================================

alter table empresas
  add column if not exists somente_ponto boolean not null default false;

alter table empresas drop constraint if exists empresas_somente_ponto_exige_ponto;
alter table empresas
  add constraint empresas_somente_ponto_exige_ponto check (not somente_ponto or ponto_habilitado);

insert into migrations_aplicadas (arquivo) values ('48-somente-ponto.sql')
  on conflict (arquivo) do nothing;
