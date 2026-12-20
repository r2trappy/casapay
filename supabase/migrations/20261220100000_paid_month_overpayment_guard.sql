begin;

create or replace function public.payments_guard_paid_total() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_rent numeric;
  v_rent_pesewas bigint;
  v_others_pesewas bigint;
  v_this_pesewas bigint;
begin
  if new.room_id is null or new.paid_for_month is null then
    return new;
  end if;

  select rent_amount into v_rent from public.rooms where id = new.room_id for update;
  if v_rent is null then
    return new;
  end if;

  v_rent_pesewas := round(v_rent * 100)::bigint;
  v_this_pesewas := round(new.amount * 100)::bigint;
  select coalesce(sum(round(p.amount * 100)::bigint), 0) into v_others_pesewas
    from public.payments p
    where p.room_id = new.room_id
      and p.paid_for_month = new.paid_for_month
      and p.status = 'paid'
      and p.id <> new.id;

  if v_others_pesewas + v_this_pesewas > v_rent_pesewas then
    raise exception 'Paid total for this room and month would exceed the rent (amounts in pesewas: rent %, already paid %, this payment %).',
      v_rent_pesewas, v_others_pesewas, v_this_pesewas
      using errcode = 'CR002';
  end if;

  return new;
end;
$$;

revoke all on function public.payments_guard_paid_total() from public, anon, authenticated;

drop trigger if exists payments_guard_paid_total on public.payments;
create trigger payments_guard_paid_total
  before update on public.payments
  for each row
  when (new.status = 'paid' and old.status is distinct from 'paid')
  execute function public.payments_guard_paid_total();

notify pgrst, 'reload schema';

commit;
