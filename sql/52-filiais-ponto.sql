-- =========================================================================
-- 52 - FILIAIS DO PONTO
-- -------------------------------------------------------------------------
-- filiais: cada filial da empresa (nome, cidade) com um RESPONSAVEL (uma conta da empresa). Quem trabalha em cada
--   filial fica no cadastro da pessoa (colaboradores[].filialId no documento da empresa).
--   Todo mundo da empresa le (para mostrar o nome da filial); so o Administrador e o RH criam, mudam e apagam.
-- filiais_pin: o PIN do tablet de cada filial (so o resumo com sal). Nenhuma politica: so a Edge Function "ponto" le.
-- filial_salvar_rotas: o responsavel da filial marca os motoristas DA FILIAL DELE em rota. A funcao confere que quem
--   chama e o responsavel e que todas as pessoas sao da filial, e troca so as rotas dessas pessoas.
-- Seguro rodar mais de uma vez.
-- =========================================================================

create table if not exists filiais (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas(id) on delete cascade,
  nome text not null,
  cidade text,
  responsavel_perfil_id uuid references perfis(id) on delete set null,
  ativa boolean not null default true,
  criado_em timestamptz not null default now(),
  constraint filiais_nome_tamanho check (char_length(nome) between 1 and 80),
  constraint filiais_cidade_tamanho check (cidade is null or char_length(cidade) <= 80)
);
create index if not exists filiais_empresa on filiais (empresa_id);
create index if not exists filiais_responsavel on filiais (responsavel_perfil_id);
alter table filiais enable row level security;

-- o responsavel tem de ser uma conta da MESMA empresa
create or replace function filiais_confere_responsavel()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
begin
  if new.responsavel_perfil_id is not null and not exists (
    select 1 from perfis p where p.id = new.responsavel_perfil_id and p.empresa_id = new.empresa_id
  ) then
    raise exception 'responsavel_de_outra_empresa' using errcode = '42501';
  end if;
  return new;
end;
$fn$;
drop trigger if exists trg_filiais_confere_responsavel on filiais;
create trigger trg_filiais_confere_responsavel before insert or update on filiais
  for each row execute function filiais_confere_responsavel();

drop policy if exists filiais_le on filiais;
create policy filiais_le on filiais for select
  using (empresa_id = empresa_do_usuario());
drop policy if exists filiais_cria on filiais;
create policy filiais_cria on filiais for insert
  with check (empresa_id = empresa_do_usuario() and meu_papel() in ('owner', 'rh'));
drop policy if exists filiais_atualiza on filiais;
create policy filiais_atualiza on filiais for update
  using (empresa_id = empresa_do_usuario() and meu_papel() in ('owner', 'rh'))
  with check (empresa_id = empresa_do_usuario() and meu_papel() in ('owner', 'rh'));
drop policy if exists filiais_apaga on filiais;
create policy filiais_apaga on filiais for delete
  using (empresa_id = empresa_do_usuario() and meu_papel() in ('owner', 'rh'));

create table if not exists filiais_pin (
  filial_id uuid primary key references filiais(id) on delete cascade,
  empresa_id uuid not null,
  pin_hash text,
  pin_salt text,
  definido_em timestamptz,
  definido_por uuid,
  falhas integer not null default 0,
  bloqueado_ate timestamptz
);
alter table filiais_pin enable row level security;
revoke all on table filiais_pin from anon, authenticated;

create or replace function filial_salvar_rotas(p_rotas jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_emp uuid := empresa_do_usuario();
  v_filial uuid;
  v_membros text[];
  v_payload jsonb;
  v_r jsonb;
  v_outras jsonb;
begin
  if v_emp is null then
    raise exception 'sem_acesso' using errcode = '42501';
  end if;
  select f.id into v_filial from filiais f
   where f.empresa_id = v_emp and f.responsavel_perfil_id = auth.uid() and f.ativa
   limit 1;
  if v_filial is null then
    raise exception 'nao_e_responsavel_de_filial' using errcode = '42501';
  end if;
  if p_rotas is null or jsonb_typeof(p_rotas) <> 'array' or jsonb_array_length(p_rotas) > 500 then
    raise exception 'rotas_invalidas' using errcode = '22023';
  end if;
  select payload into v_payload from dados_sistema where empresa_id = v_emp for update;
  if v_payload is null then
    raise exception 'sem_dados' using errcode = '22023';
  end if;
  select coalesce(array_agg(c ->> 'perfilId'), array[]::text[]) into v_membros
    from jsonb_array_elements(coalesce(v_payload -> 'colaboradores', '[]'::jsonb)) c
   where c ->> 'filialId' = v_filial::text and coalesce(c ->> 'perfilId', '') <> ''
     and coalesce((c ->> 'inativo')::boolean, false) = false;
  for v_r in select * from jsonb_array_elements(p_rotas) loop
    if not ((v_r ->> 'perfilId') = any(v_membros))
       -- data AAAA-MM-DD: 10 caracteres no formato certo (sem "$" no padrao, para o SQL sem aspas funcionar)
       or length(coalesce(v_r ->> 'inicio', '')) <> 10 or (v_r ->> 'inicio') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
       or length(coalesce(v_r ->> 'fim', '')) <> 10 or (v_r ->> 'fim') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
       or (v_r ->> 'fim') < (v_r ->> 'inicio') then
      raise exception 'rota_fora_da_filial_ou_invalida' using errcode = '42501';
    end if;
  end loop;
  -- mantem as rotas de quem NAO e da filial; troca as da filial pelas enviadas
  select coalesce(jsonb_agg(r), '[]'::jsonb) into v_outras
    from jsonb_array_elements(coalesce(v_payload #> '{pontoEscala,rotas}', '[]'::jsonb)) r
   where not ((r ->> 'perfilId') = any(v_membros));
  update dados_sistema
     set payload = jsonb_set(
           payload,
           '{pontoEscala}',
           coalesce(payload -> 'pontoEscala', '{}'::jsonb) || jsonb_build_object('rotas', v_outras || p_rotas)
         ),
         atualizado_em = now()
   where empresa_id = v_emp;
  return jsonb_build_object('ok', true, 'filial', v_filial);
end;
$fn$;
revoke all on function filial_salvar_rotas(jsonb) from public, anon;
grant execute on function filial_salvar_rotas(jsonb) to authenticated;

insert into migrations_aplicadas (arquivo) values ('52-filiais-ponto.sql')
  on conflict (arquivo) do nothing;
