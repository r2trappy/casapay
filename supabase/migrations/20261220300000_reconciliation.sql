begin;

create table if not exists public.reconciliation_runs (
  id bigint generated always as identity primary key,
  run_at timestamptz not null default now(),
  window_from timestamptz not null,
  window_to timestamptz not null,
  paystack_count integer not null default 0,
  db_count integer not null default 0,
  issue_count integer not null default 0,
  issues jsonb not null default '[]'::jsonb,
  error text
);

create index if not exists reconciliation_runs_window_idx on public.reconciliation_runs (window_from, run_at desc);

alter table public.reconciliation_runs enable row level security;
revoke all on public.reconciliation_runs from anon, authenticated;
grant select on public.reconciliation_runs to authenticated;

drop policy if exists "reconciliation_runs_admin_select" on public.reconciliation_runs;
create policy "reconciliation_runs_admin_select" on public.reconciliation_runs for select
  to authenticated using (public.is_admin());

select cron.schedule(
  'reconcile-payments-daily',
  '0 6 * * *',
  $$
  select net.http_post(
    url := 'https://uxigwsuhfcqdxdascpor.functions.supabase.co/reconcile-payments',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret_send_rent_reminders')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
  $$
) where not exists (select 1 from cron.job where jobname = 'reconcile-payments-daily');

notify pgrst, 'reload schema';

commit;
