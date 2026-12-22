-- Tipo de cadastro (imobiliária ou pessoal) e trava de cadastro repetido pelo celular.
-- 1) profiles.tipo_conta: 'imobiliaria' | 'pessoal' | null (cadastro antigo, de antes da opção existir).
--    O corretor não consegue mudar sozinho (a coluna não está no GRANT de UPDATE do authenticated).
-- 2) Um celular (DDD + 8 últimos dígitos, com ou sem o 9) só cria uma conta.
--    Não conta: contas de teste do dono, contas com e-mail nunca confirmado (ex.: errou o e-mail e refez)
--    e corretor convidado por uma equipe (pode usar o número da imobiliária).
-- 3) Conta sem celular (ex.: entrou pelo Google) completa o cadastro em completar_cadastro(); a mesma trava vale ali.

alter table public.profiles add column if not exists tipo_conta text
  check (tipo_conta in ('imobiliaria', 'pessoal'));
comment on column public.profiles.tipo_conta is 'Como a pessoa se cadastrou: imobiliaria (gestor, teste de equipe) ou pessoal. Null = cadastro antigo, sem a opção.';

create or replace function public.fone_chave(t text) returns text
language sql immutable set search_path to 'public', 'pg_temp' as $$
  select case when length(d) >= 10 then left(d, 2) || right(d, 8) end
  from (select case when length(x) >= 12 and left(x, 2) = '55' then substr(x, 3) else x end as d
        from (select regexp_replace(coalesce(t, ''), '\D', '', 'g') as x) a) b
$$;

create or replace function public.fone_em_uso(p_tel text, p_ignorar uuid default null) returns boolean
language sql stable security definer set search_path to 'public', 'pg_temp' as $$
  select public.fone_chave(p_tel) is not null and exists (
    select 1 from public.profiles p join auth.users u on u.id = p.id
    where public.fone_chave(p.telefone) = public.fone_chave(p_tel)
      and p.id is distinct from p_ignorar
      and not coalesce(p.conta_teste, false)
      and u.email_confirmed_at is not null)
$$;
revoke all on function public.fone_em_uso(text, uuid) from public, anon, authenticated;

create or replace function public.handle_new_user()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare v_plano uuid; v_nome text; v_tel text; v_tipo text;
begin
  v_nome := coalesce(nullif(new.raw_user_meta_data->>'nome',''), nullif(new.raw_user_meta_data->>'full_name',''), nullif(new.raw_user_meta_data->>'name',''), split_part(new.email, '@', 1));
  v_tel := nullif(regexp_replace(coalesce(new.raw_user_meta_data->>'telefone', ''), '\D', '', 'g'), '');
  v_tipo := case when coalesce(new.raw_user_meta_data->>'conta', '') = 'imobiliaria' then 'imobiliaria' else 'pessoal' end;
  -- mesmo corretor com outro e-mail: o site mostra a mensagem certa (o Supabase devolve "Database error saving new user")
  if v_tel is not null and public.fone_em_uso(v_tel, new.id)
     and not exists (select 1 from public.equipe_membros m where lower(m.email) = lower(new.email) and m.status in ('convidado', 'ativo')) then
    raise exception 'VITRINE_CELULAR_EM_USO';
  end if;
  insert into public.profiles (id, nome, email, telefone, trial_limite, trial_expira_em, tipo_conta)
  values (new.id, v_nome, new.email, v_tel, 5, now() + interval '7 days', v_tipo);
  if v_tipo = 'imobiliaria' then
    select id into v_plano from public.planos where slug = 'imob-10';
  end if;
  if v_plano is not null then
    insert into public.assinaturas (corretor_id, status, plano_id, periodo, data_inicio, data_fim, teste_equipe)
    values (new.id, 'ativa', v_plano, 'mensal', now(), now() + interval '14 days', true);
    insert into public.equipes (dono_id, nome, plano_id, max_corretores, ativa)
    values (new.id, 'Equipe ' || v_nome, v_plano, 10, true);
  else
    insert into public.assinaturas (corretor_id, status) values (new.id, 'trial');
  end if;
  return new;
end; $function$;

-- cadastro pelo Google com "Sou gestor(a) de imobiliária" marcado: também guarda o tipo
create or replace function public.ativar_teste_equipe()
 returns boolean
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare v_uid uuid := auth.uid(); v_plano uuid; v_nome text;
begin
  if v_uid is null then return false; end if;
  if not exists (select 1 from profiles where id = v_uid and created_at > now() - interval '30 minutes') then return false; end if;
  if exists (select 1 from assinaturas where corretor_id = v_uid and (teste_equipe or status <> 'trial')) then return false; end if;
  if exists (select 1 from equipes where dono_id = v_uid) then return false; end if;
  select id into v_plano from planos where slug = 'imob-10';
  select nome into v_nome from profiles where id = v_uid;
  if v_plano is null then return false; end if;
  update assinaturas set status='ativa', plano_id=v_plano, periodo='mensal', data_inicio=now(), data_fim=now()+interval '14 days', teste_equipe=true where corretor_id = v_uid;
  insert into equipes (dono_id, nome, plano_id, max_corretores, ativa) values (v_uid, 'Equipe ' || coalesce(v_nome,'Imobiliária'), v_plano, 10, true);
  update profiles set tipo_conta = 'imobiliaria' where id = v_uid;
  return true;
end; $function$;

-- conta sem celular (Google ou cadastro antigo) informa o WhatsApp antes de usar a Vitrine
create or replace function public.completar_cadastro(p_telefone text) returns text
language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
declare v_uid uuid := auth.uid(); v_email text; v_tel text;
begin
  if v_uid is null then raise exception 'Entre na sua conta de novo.'; end if;
  v_tel := regexp_replace(coalesce(p_telefone, ''), '\D', '', 'g');
  if length(v_tel) >= 12 and left(v_tel, 2) = '55' then v_tel := substr(v_tel, 3); end if;
  if v_tel !~ '^[1-9]{2}9?[0-9]{8}$' then raise exception 'Informe um celular válido com DDD, ex.: (85) 99999-9999.'; end if;
  select email into v_email from profiles where id = v_uid;
  if public.fone_em_uso(v_tel, v_uid)
     and not exists (select 1 from equipe_membros m where (m.corretor_id = v_uid or lower(m.email) = lower(v_email)) and m.status in ('convidado', 'ativo')) then
    raise exception 'Esse celular já tem uma conta na Vitrine. Entre com o e-mail que você usou no primeiro cadastro ou fale com a gente no WhatsApp.';
  end if;
  update profiles set telefone = case when length(v_tel) = 11 then '(' || left(v_tel, 2) || ') ' || substr(v_tel, 3, 5) || '-' || right(v_tel, 4)
                                      else '(' || left(v_tel, 2) || ') ' || substr(v_tel, 3, 4) || '-' || right(v_tel, 4) end
   where id = v_uid;
  return 'ok';
end $$;
revoke all on function public.completar_cadastro(text) from public, anon;
grant execute on function public.completar_cadastro(text) to authenticated;

-- contas que já existiam: imobiliária se marcou a opção ou já tem equipe; pessoal se o cadastro é de quando a opção já existia (04/11/2026)
update public.profiles p set tipo_conta = case
    when u.raw_user_meta_data->>'conta' = 'imobiliaria' or exists (select 1 from public.equipes e where e.dono_id = p.id) then 'imobiliaria'
    when p.created_at >= '2026-11-04 17:48:42+00' then 'pessoal'
    else null end
  from auth.users u where u.id = p.id and p.tipo_conta is null;
