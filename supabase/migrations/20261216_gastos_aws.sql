-- Gastos da AWS: segunda e quinta às 7h34 de Fortaleza. Sem os secrets AWS_GASTOS_*, a função não faz nada.
select cron.schedule('gastos-aws', '34 10 * * 1,4', $$
select net.http_post(
  url := 'https://qbfmozumntequvecttfs.supabase.co/functions/v1/gastos-aws',
  headers := jsonb_build_object('Content-Type','application/json','x-monitor-chave',(select valor from public.config_privada where chave = 'monitor_chave')),
  body := '{}'::jsonb,
  timeout_milliseconds := 60000
);
$$);
