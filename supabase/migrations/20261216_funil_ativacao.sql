-- Funil de ativação (16/12/2026): cadastro -> primeiro carrossel -> primeira publicação -> ativado
-- (publicou até 7 dias após o cadastro). Lê de profiles e carrosseis que já existem; não cria tabela.
-- Só o service role executa (relatórios/painel). Contas de teste do dono NÃO são excluídas aqui:
-- excluir pelo id na consulta, se for preciso.
-- NÃO aplicada no banco ainda.
create or replace function public.funil_ativacao(p_desde timestamptz default now() - interval '90 days')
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
  )
  select 'cadastrados'::text, count(*) from base
  union all select 'criou_carrossel', count(*) from base where primeiro_carrossel_em is not null
  union all select 'publicou', count(*) from base where primeiro_publicado_em is not null
  union all select 'ativado_7d', count(*) from base where primeiro_publicado_em <= cadastrado_em + interval '7 days'
$$;
revoke all on function public.funil_ativacao(timestamptz) from public, anon, authenticated;
grant execute on function public.funil_ativacao(timestamptz) to service_role;
