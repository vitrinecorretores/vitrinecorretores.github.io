-- Funil de ativação (16/12/2026): cadastro -> primeiro carrossel -> primeira publicação -> ativado
-- (publicou até 7 dias após o cadastro). Lê de profiles e carrosseis; não cria tabela.
-- Só o service role executa. Exclui por padrão as contas de teste do dono (p_excluir).
-- APLICADA no banco do projeto vitrine em 16/12/2026.
create or replace function public.funil_ativacao(
  p_desde timestamptz default now() - interval '90 days',
  p_excluir uuid[] default array['23a594ba-af4a-47a1-967b-c307e0cfd7d4','f13c2703-8848-485a-ae60-97e139a2b0a6','299ca2ca-a8b5-4463-a060-dd46f2c3a30c']::uuid[]
)
returns table (etapa text, corretores bigint)
language sql stable security definer set search_path = ''
as $$
  with base as (
    select p.id,
      p.created_at as cadastrado_em,
      (select min(c.created_at) from public.carrosseis c where c.corretor_id = p.id) as primeiro_carrossel_em,
      (select min(c.data_publicada) from public.carrosseis c
         where c.corretor_id = p.id and c.status::text = 'publicado') as primeiro_publicado_em
    from public.profiles p
    where p.created_at >= p_desde
      and not (p.id = any (p_excluir))
  )
  select 'cadastrados'::text, count(*) from base
  union all select 'criou_carrossel', count(*) from base where primeiro_carrossel_em is not null
  union all select 'publicou', count(*) from base where primeiro_publicado_em is not null
  union all select 'ativado_7d', count(*) from base where primeiro_publicado_em <= cadastrado_em + interval '7 days'
$$;
revoke all on function public.funil_ativacao(timestamptz, uuid[]) from public, anon, authenticated;
grant execute on function public.funil_ativacao(timestamptz, uuid[]) to service_role;
