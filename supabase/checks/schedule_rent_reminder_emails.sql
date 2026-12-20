select cron.schedule(
  'send-rent-reminder-emails-daily',
  '0 9 * * *',
  $$
  select net.http_post(
    url := 'https://uxigwsuhfcqdxdascpor.functions.supabase.co/send-rent-reminder-emails',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret_send_rent_reminders')
    ),
    body := '{}'::jsonb
  );
  $$
) where not exists (select 1 from cron.job where jobname = 'send-rent-reminder-emails-daily');

select jobid, jobname, schedule, active from cron.job order by jobid;
