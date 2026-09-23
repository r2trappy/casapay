-- Approving a room request used to be four separate writes from the app
-- (App.tsx approveRequestCore): assign the tenant's room_id, mark the room
-- occupied, approve the request, decline the tenant's other pending
-- requests. A failure part-way left inconsistent state - e.g. a room marked
-- occupied with no tenant in it (two such rooms, R2 and B2, exist live as
-- of 2026-09-23).
--
-- Worse, since RLS was enabled (20260914000001) the first write can't work
-- at all for a new tenant: tenants_update_by_landlord's USING clause only
-- matches a tenant whose *current* room_id is already one of the landlord's
-- rooms, so a tenant with room_id = null matches zero rows. PostgREST
-- reports that as success, not an error, so the app went on to mark the
-- room occupied and the request approved while the tenant was never
-- assigned. No approval has happened since RLS was enabled (last one
-- 2026-09-02), which is why this never surfaced.
--
-- This function does all four writes in one transaction. It's SECURITY
-- DEFINER (so it isn't subject to that USING clause) and does its own
-- authorization instead: the caller must be the landlord who owns the
-- requested room. Rows are locked FOR UPDATE so two concurrent approvals
-- can't both put a tenant in the same room.
--
-- Errors meant for the user are raised with SQLSTATE 'CR001', which
-- supabaseErrors.ts shows verbatim; anything else falls back to its
-- generic message.
begin;

create or replace function public.approve_room_request(p_request_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_landlord_id uuid := public.current_landlord_id();
  v_request public.room_requests%rowtype;
  v_room_occupied boolean;
  v_tenant_room_id uuid;
begin
  if v_landlord_id is null then
    raise exception 'Only landlords can approve room requests.' using errcode = 'CR001';
  end if;

  select * into v_request from public.room_requests where id = p_request_id for update;
  -- Same message whether the request doesn't exist or belongs to another
  -- landlord, so this can't be used to probe other landlords' requests.
  if not found or not exists (
    select 1 from public.rooms r
    join public.properties p on p.id = r.property_id
    where r.id = v_request.room_id and p.landlord_id = v_landlord_id
  ) then
    raise exception 'That request could not be found.' using errcode = 'CR001';
  end if;
  if v_request.status <> 'pending' then
    raise exception 'This request has already been %.', v_request.status using errcode = 'CR001';
  end if;
  if v_request.tenant_id is null then
    raise exception 'This request has no linked tenant profile and cannot be approved.' using errcode = 'CR001';
  end if;

  select is_occupied into v_room_occupied from public.rooms where id = v_request.room_id for update;
  if v_room_occupied then
    raise exception 'This room is already occupied.' using errcode = 'CR001';
  end if;

  select room_id into v_tenant_room_id from public.tenants where id = v_request.tenant_id for update;
  if v_tenant_room_id is not null then
    raise exception 'This tenant already has a room. They need to be moved out of it first.' using errcode = 'CR001';
  end if;

  update public.tenants
    set room_id = v_request.room_id, room_assigned_at = now()
    where id = v_request.tenant_id;
  update public.rooms set is_occupied = true where id = v_request.room_id;
  update public.room_requests set status = 'approved' where id = p_request_id;
  -- A tenant can only hold one room, so their other pending requests no longer apply.
  update public.room_requests
    set status = 'declined'
    where tenant_id = v_request.tenant_id and status = 'pending' and id <> p_request_id;
end;
$$;

revoke all on function public.approve_room_request(uuid) from public, anon;
grant execute on function public.approve_room_request(uuid) to authenticated;

commit;
