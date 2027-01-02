-- 02/01/2027 (aplicada em produção como instagram_contas_separadas_e_origem)
-- Números da Vitrine separados por conta, alcance de quem não segue e origem do cadastro.
-- resumo_dia_vitrine, relatorio_semanal_vitrine: liam ig_metricas_conta/carrosseis por corretor_id e misturavam os dois perfis;
--   agora filtram pela conta @vitrinecorretores. handle_new_user: grava raw_user_meta_data->>'origem' em profiles.origem_cadastro.
-- Desfazer: trocar os filtros de conta de volta por corretor_id = vit; as colunas novas podem ficar.
alter table public.ig_metricas_conta add column if not exists alcance_seguidores integer, add column if not exists alcance_nao_seguidores integer;
alter table public.ig_metricas_posts add column if not exists conta_id uuid;
alter table public.profiles add column if not exists origem_cadastro text;
create or replace function public.registrar_origem(p_origem text) returns void
language plpgsql security definer set search_path to 'public', 'pg_temp' as $f$
declare v text := left(regexp_replace(lower(coalesce(p_origem, '')), '[^a-z0-9._-]', '', 'g'), 40);
begin
  if auth.uid() is null or v = '' then return; end if;
  update public.profiles set origem_cadastro = v
   where id = auth.uid() and origem_cadastro is null and created_at > now() - interval '1 day';
end $f$;
revoke all on function public.registrar_origem(text) from public, anon;
grant execute on function public.registrar_origem(text) to authenticated;
