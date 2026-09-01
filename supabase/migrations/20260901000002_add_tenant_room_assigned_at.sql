alter table public.tenants add column if not exists room_assigned_at timestamptz;
-- Best-effort backfill for tenants already in a room before this column
-- existed — the real approval timestamp isn't recoverable, so this is an
-- approximation for existing data only. All new approvals set it accurately.
update public.tenants set room_assigned_at = created_at where room_id is not null and room_assigned_at is null;
