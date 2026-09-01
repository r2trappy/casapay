-- Schedules the send-rent-reminders Edge Function to run daily at 09:00 UTC.
-- The function is protected by a shared secret (x-cron-secret header) rather
-- than verify_jwt, since it's triggered by this cron job, not a logged-in
-- user. The secret value itself lives in Supabase Vault (created out-of-band
-- via `supabase db query`, named 'cron_secret_send_rent_reminders') and in
-- the CRON_SECRET function secret — never committed in plaintext here.
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule(
  'send-rent-reminders-daily',
  '0 9 * * *',
  $$
  select net.http_post(
    url := 'https://uxigwsuhfcqdxdascpor.functions.supabase.co/send-rent-reminders',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret_send_rent_reminders')
    ),
    body := '{}'::jsonb
  );
  $$
) where not exists (select 1 from cron.job where jobname = 'send-rent-reminders-daily');
