-- Contatos que o corretor escolhe mostrar na página pública dos imóveis dele (Instagram e e-mail; o WhatsApp continua em profiles.telefone)
alter table public.profiles add column if not exists contatos jsonb not null default '{}'::jsonb;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_contatos_tamanho') then
    alter table public.profiles add constraint profiles_contatos_tamanho check (jsonb_typeof(contatos) = 'object' and pg_column_size(contatos) < 2000);
  end if;
end $$;
grant update (contatos) on public.profiles to authenticated;

create or replace function public.imovel_publico(p_id uuid)
 returns jsonb language sql stable security definer set search_path to 'public'
as $function$
  select jsonb_build_object(
    'id', p.id,'titulo', p.titulo,'tipo', p.tipo,'finalidade', p.finalidade,'preco', p.preco,
    'bairro', p.bairro,'cidade', p.cidade,'quartos', p.quartos,'suites', p.suites,'vagas', p.vagas,
    'banheiros', p.banheiros,'area_m2', p.area_m2,'descricao', p.descricao,
    'diferenciais', coalesce(p.diferenciais, '[]'::jsonb),
    'fotos', coalesce(p.fotos, '[]'::jsonb),
    'corretor_nome', pr.nome,'corretor_creci', pr.creci,'corretor_telefone', pr.telefone,
    'corretor_contatos', coalesce(pr.contatos, '{}'::jsonb))
  from public.propriedades p left join public.profiles pr on pr.id = p.corretor_id
  where p.id = p_id
$function$;
