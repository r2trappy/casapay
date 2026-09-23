-- Vacating a room was two separate writes from the app (App.tsx
-- handleVacateRoom, and the same pattern in handleSaveRoom): clear the
-- tenant's room_id, then mark the room not occupied. A failure between
-- them left a tenant unassigned from a room still marked occupied, or the
-- reverse. Same fix as approve_room_request (20260923000000): one
-- transaction, SECURITY DEFINER with its own ownership check, user-facing
-- errors raised as SQLSTATE 'CR001'.
--
-- Note a room marked occupied with no tenant is NOT necessarily
-- inconsistent: landlords can deliberately mark a room "Taken" for a
-- tenant who doesn't use the app. This function works for those rooms
-- too (there's simply no tenant row to clear).
begin;

create or replace function public.vacate_room(p_room_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_landlord_id uuid := public.current_landlord_id();
begin
  if v_landlord_id is null then
    raise exception 'Only landlords can vacate rooms.' using errcode = 'CR001';
  end if;

  perform 1 from public.rooms r
    join public.properties p on p.id = r.property_id
    where r.id = p_room_id and p.landlord_id = v_landlord_id
    for update of r;
  if not found then
    raise exception 'That room could not be found.' using errcode = 'CR001';
  end if;

  update public.tenants set room_id = null where room_id = p_room_id;
  update public.rooms set is_occupied = false where id = p_room_id;
end;
$$;

revoke all on function public.vacate_room(uuid) from public, anon;
grant execute on function public.vacate_room(uuid) to authenticated;

commit;
