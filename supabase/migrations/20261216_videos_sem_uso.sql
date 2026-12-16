-- Lista vídeos do Storage sem uso há mais de 30 dias (usada por manutencao-diaria). Só lê; quem apaga é a função, pela API do Storage.
-- Já aplicada no banco em 16/12/2026 (migração videos_sem_uso).
-- Fica de fora: vídeo citado em qualquer carrosseis.video_url, vídeo na pasta de carrossel agendado/aguardando aprovação
-- e vídeo na pasta de carrossel publicado há menos de 30 dias.
create or replace function public.videos_sem_uso(p_limite int default 50)
returns table (caminho text, bytes bigint)
language sql stable security definer set search_path = ''
as $$
  select o.name, (o.metadata->>'size')::bigint
  from storage.objects o
  left join public.carrosseis c on c.id::text = split_part(o.name, '/', 2)
  where o.bucket_id = 'slides-render'
    and o.metadata->>'mimetype' = 'video/mp4'
    and o.created_at < now() - interval '30 days'
    and not exists (select 1 from public.carrosseis v where v.video_url is not null and position(o.name in v.video_url) > 0)
    and (c.id is null or c.status::text = 'rascunho'
         or (c.status::text = 'publicado' and c.data_publicada < now() - interval '30 days'))
  order by o.created_at
  limit least(greatest(p_limite, 1), 100)
$$;
revoke all on function public.videos_sem_uso(int) from public, anon, authenticated;
grant execute on function public.videos_sem_uso(int) to service_role;
