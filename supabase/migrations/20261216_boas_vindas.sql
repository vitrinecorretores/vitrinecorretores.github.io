-- Boas-vindas do dia seguinte por e-mail (função boas-vindas), todo dia às 10h17 de Fortaleza.
-- Nasce DESLIGADA: para ligar, mude agente_config.boas_vindas_ativo para 'sim'
-- (antes, desligue a tarefa antiga do claude.ai para ninguém receber duas mensagens).
insert into public.agente_config (chave, valor) values ('boas_vindas_ativo', 'nao') on conflict (chave) do nothing;

select cron.schedule('boas-vindas', '17 13 * * *', $$
select net.http_post(
  url := 'https://qbfmozumntequvecttfs.supabase.co/functions/v1/boas-vindas',
  headers := jsonb_build_object('Content-Type','application/json','x-monitor-chave',(select valor from public.config_privada where chave = 'monitor_chave')),
  body := '{}'::jsonb,
  timeout_milliseconds := 60000
);
$$);
