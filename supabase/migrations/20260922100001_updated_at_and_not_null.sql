-- Tier 2 fixes from the 2026-09-20 audit.
--
-- 1. updated_at on every table, auto-maintained by a trigger - previously
--    there was no way to tell *when* a row (a payment or withdrawal status,
--    in particular) was last modified, only that it was created. Verified
--    live before writing this that no existing row would violate the
--    NOT NULL constraints added below (0 properties.landlord_id, 0
--    rooms.property_id, 0 payments.tenant_id/room_id nulls).
--
-- 2. Foreign keys that should never legitimately be null (a property with
--    no landlord, a room with no property, a payment with no tenant/room
--    are all meaningless rows) are now NOT NULL.
--
-- deleted_at (soft deletes) is deliberately NOT added here. The audit
-- flagged it as worth having before building any *new* delete flow beyond
-- the existing one (rooms.delete() in handleDeleteRoom) - retrofitting the
-- existing hard-delete into a soft delete touches every query that reads
-- rooms, which is a bigger, separate change better done on its own with its
-- own testing pass, not folded into this migration.
begin;

create or replace function public.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

alter table public.landlords add column if not exists updated_at timestamptz not null default now();
alter table public.tenants add column if not exists updated_at timestamptz not null default now();
alter table public.properties add column if not exists updated_at timestamptz not null default now();
alter table public.rooms add column if not exists updated_at timestamptz not null default now();
alter table public.payments add column if not exists updated_at timestamptz not null default now();
alter table public.room_requests add column if not exists updated_at timestamptz not null default now();
alter table public.withdrawals add column if not exists updated_at timestamptz not null default now();

drop trigger if exists set_updated_at on public.landlords;
create trigger set_updated_at before update on public.landlords for each row execute function public.set_updated_at();
drop trigger if exists set_updated_at on public.tenants;
create trigger set_updated_at before update on public.tenants for each row execute function public.set_updated_at();
drop trigger if exists set_updated_at on public.properties;
create trigger set_updated_at before update on public.properties for each row execute function public.set_updated_at();
drop trigger if exists set_updated_at on public.rooms;
create trigger set_updated_at before update on public.rooms for each row execute function public.set_updated_at();
drop trigger if exists set_updated_at on public.payments;
create trigger set_updated_at before update on public.payments for each row execute function public.set_updated_at();
drop trigger if exists set_updated_at on public.room_requests;
create trigger set_updated_at before update on public.room_requests for each row execute function public.set_updated_at();
drop trigger if exists set_updated_at on public.withdrawals;
create trigger set_updated_at before update on public.withdrawals for each row execute function public.set_updated_at();

alter table public.properties alter column landlord_id set not null;
alter table public.rooms alter column property_id set not null;
alter table public.payments alter column tenant_id set not null;
alter table public.payments alter column room_id set not null;

commit;
