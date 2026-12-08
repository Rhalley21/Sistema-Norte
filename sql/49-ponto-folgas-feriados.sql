-- =========================================================================
-- 49 - FOLGAS E FERIADOS DO PONTO
-- -------------------------------------------------------------------------
-- Cria a area "pontoEscala" no documento da empresa (feriados da empresa e folgas por pessoa). So o Administrador e o
-- RH gravam: o colaborador e o lider NAO conseguem se dar folga nem criar feriado (o banco recusa e registra).
-- O sabado com horario proprio fica dentro da jornada de cada pessoa e nao precisa de nada no banco.
-- Recria a funcao salvar_dados_areas (sql/45) igual, so acrescentando 'pontoEscala' para owner e rh.
-- Seguro rodar mais de uma vez.
-- =========================================================================

create or replace function salvar_dados_areas(p_areas jsonb, p_versao bigint)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_emp uuid := empresa_do_usuario();
  v_papel text := meu_papel();
  v_permitidas text[];
  v_gravar jsonb := '{}'::jsonb;
  v_rejeitadas text[] := array[]::text[];
  v_chave text;
  v_versao bigint;
begin
  if v_emp is null or v_papel is null then
    raise exception 'sem_acesso' using errcode = '42501';
  end if;
  if p_areas is null or jsonb_typeof(p_areas) <> 'object' then
    raise exception 'areas_invalidas' using errcode = '22023';
  end if;
  v_permitidas := case v_papel
    when 'owner' then array['empresa', 'estrutura', 'cultura', 'cargos', 'colaboradores', 'bancoAcoes', 'ciclos', 'configuracoes', 'feedbackContinuo', 'pesquisasClima', 'nr1', 'rs', 'pontoEscala']
    when 'rh' then array['estrutura', 'cultura', 'cargos', 'colaboradores', 'bancoAcoes', 'ciclos', 'configuracoes', 'feedbackContinuo', 'pesquisasClima', 'nr1', 'rs', 'pontoEscala']
    when 'lider' then array['colaboradores', 'bancoAcoes', 'ciclos', 'feedbackContinuo', 'pesquisasClima', 'rs']
    else array['colaboradores', 'bancoAcoes', 'ciclos', 'feedbackContinuo', 'pesquisasClima']
  end;
  for v_chave in select jsonb_object_keys(p_areas) loop
    if v_chave = any(v_permitidas) then
      v_gravar := v_gravar || jsonb_build_object(v_chave, p_areas -> v_chave);
    else
      v_rejeitadas := v_rejeitadas || v_chave;
    end if;
  end loop;
  if cardinality(v_rejeitadas) > 0 then
    insert into seguranca_log (empresa_id, perfil_id, papel, evento, detalhes)
    values (v_emp, auth.uid(), v_papel, 'area_rejeitada', jsonb_build_object('areas', to_jsonb(v_rejeitadas)));
  end if;
  if v_gravar = '{}'::jsonb then
    return jsonb_build_object('conflito', false, 'versao', p_versao, 'rejeitadas', to_jsonb(v_rejeitadas));
  end if;
  if coalesce(p_versao, 0) = 0 then
    -- o documento ainda não existe (empresa nova): só Administrador e RH criam
    if v_papel not in ('owner', 'rh') then
      raise exception 'sem_acesso' using errcode = '42501';
    end if;
    begin
      insert into dados_sistema (empresa_id, payload) values (v_emp, v_gravar) returning versao into v_versao;
    exception when unique_violation then
      return jsonb_build_object('conflito', true, 'rejeitadas', to_jsonb(v_rejeitadas));
    end;
  else
    update dados_sistema
       set payload = payload || v_gravar, atualizado_em = now()
     where empresa_id = v_emp and versao = p_versao
    returning versao into v_versao;
    if v_versao is null then
      return jsonb_build_object('conflito', true, 'rejeitadas', to_jsonb(v_rejeitadas));
    end if;
  end if;
  return jsonb_build_object('conflito', false, 'versao', v_versao, 'rejeitadas', to_jsonb(v_rejeitadas));
end;
$fn$;

revoke all on function salvar_dados_areas(jsonb, bigint) from public, anon;
grant execute on function salvar_dados_areas(jsonb, bigint) to authenticated;

insert into migrations_aplicadas (arquivo) values ('49-ponto-folgas-feriados.sql')
  on conflict (arquivo) do nothing;
