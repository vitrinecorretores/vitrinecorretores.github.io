-- 15/12/2026: foto nova de Fortaleza/Ceará entra desativada e só vale depois de revisada à mão
-- (a busca "Fortaleza" trazia fortes de outros países, gato, comida etc.).
create or replace function public.banco_fotos_revisar_local() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if new.categoria in ('fortaleza','fortaleza_praia') then new.ativo := false; end if;
  return new;
end $$;
drop trigger if exists banco_fotos_revisar_local on public.banco_fotos;
create trigger banco_fotos_revisar_local before insert on public.banco_fotos
  for each row execute function public.banco_fotos_revisar_local();
