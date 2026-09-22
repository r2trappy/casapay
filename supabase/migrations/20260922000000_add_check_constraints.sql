-- Tier 1 fix from the 2026-09-20 engineering-standards audit: the schema
-- had zero CHECK constraints anywhere, so nothing at the database level
-- stopped a negative or zero money amount (or an invalid status string)
-- from being written directly via a crafted REST call under any valid
-- authenticated session - RLS only restricts *who* can write, not *what
-- values* are valid. App-layer checks (parseFloat(...) > 0 etc.) were the
-- only thing preventing this, which a direct API call bypasses entirely.
--
-- Checked live data before writing this: no existing payments/withdrawals/
-- rooms rows have amount <= 0, and the only status values ever actually
-- written are the ones listed below (payments: pending/paid/failed,
-- confirmed via `select distinct status`; withdrawals: pending/paid/declined
-- per the original migration's own comment, table currently empty;
-- room_requests: pending/approved/declined, confirmed via `select distinct
-- status`) - so these constraints are safe to apply immediately.
begin;

alter table public.payments add constraint payments_amount_positive check (amount > 0);
alter table public.payments add constraint payments_status_valid check (status in ('pending', 'paid', 'failed'));

alter table public.withdrawals add constraint withdrawals_amount_positive check (amount > 0);
alter table public.withdrawals add constraint withdrawals_status_valid check (status in ('pending', 'paid', 'declined'));

alter table public.rooms add constraint rooms_rent_amount_positive check (rent_amount > 0);

alter table public.room_requests add constraint room_requests_status_valid check (status in ('pending', 'approved', 'declined'));

commit;
