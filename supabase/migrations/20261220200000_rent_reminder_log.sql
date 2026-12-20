begin;

create table if not exists public.rent_reminder_log (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  paid_for_month date not null,
  occasion text not null,
  created_at timestamptz not null default now(),
  constraint rent_reminder_log_once unique (tenant_id, paid_for_month, occasion)
);

alter table public.rent_reminder_log enable row level security;
revoke all on public.rent_reminder_log from anon, authenticated;
grant select on public.rent_reminder_log to authenticated;

drop policy if exists "rent_reminder_log_select" on public.rent_reminder_log;
create policy "rent_reminder_log_select" on public.rent_reminder_log for select
  to authenticated using (public.is_admin());

notify pgrst, 'reload schema';

commit;
