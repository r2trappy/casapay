begin;

do $$
declare
  v_property uuid;
  v_room uuid;
  v_tenant uuid;
  v_a uuid;
  v_b uuid;
  v_c uuid;
  v_d uuid;
  v_status text;
  v_state text;
  v_failures text[] := '{}';
begin
  select pr.id into v_property
    from public.properties pr
    join public.landlords l on l.id = pr.landlord_id
    where coalesce(l.email, '') not ilike '%+landlord2@%'
    limit 1;
  if v_property is null then
    raise exception 'No property found to build the test room on.';
  end if;

  select t.id into v_tenant
    from public.tenants t
    where coalesce(t.email, '') not ilike '%+tenant2@%'
    limit 1;

  insert into public.rooms (property_id, room_number, rent_amount)
    values (v_property, 'TRIGGER-TEST-delete-me', 100)
    returning id into v_room;

  insert into public.payments (tenant_id, room_id, amount, method, status, paid_for_month, external_ref, provider_transaction_id, note)
    values (v_tenant, v_room, 40, 'trigger test', 'pending', '2030-01-01', gen_random_uuid()::text, gen_random_uuid()::text, 'trigger test A')
    returning id into v_a;
  begin
    update public.payments set status = 'paid', paid_at = now() where id = v_a;
    raise notice 'PASS 1: first partial payment of 40 on rent 100 is accepted';
  exception when others then
    v_failures := v_failures || format('1: first partial payment was rejected (%s)', sqlerrm);
  end;

  insert into public.payments (tenant_id, room_id, amount, method, status, paid_for_month, external_ref, provider_transaction_id, note)
    values (v_tenant, v_room, 60, 'trigger test', 'pending', '2030-01-01', gen_random_uuid()::text, gen_random_uuid()::text, 'trigger test B')
    returning id into v_b;
  begin
    update public.payments set status = 'paid', paid_at = now() where id = v_b;
    raise notice 'PASS 2: second partial payment of 60 that makes exactly 100 is accepted';
  exception when others then
    v_failures := v_failures || format('2: second partial payment was rejected (%s)', sqlerrm);
  end;

  insert into public.payments (tenant_id, room_id, amount, method, status, paid_for_month, external_ref, provider_transaction_id, note)
    values (v_tenant, v_room, 10, 'trigger test', 'pending', '2030-01-01', gen_random_uuid()::text, gen_random_uuid()::text, 'trigger test C')
    returning id into v_c;
  begin
    update public.payments set status = 'paid', paid_at = now() where id = v_c;
    v_failures := v_failures || '3: a payment that takes the month over the rent was accepted';
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate;
    if v_state = 'CR002' then
      raise notice 'PASS 3: a payment over the rent is rejected with SQLSTATE CR002: %', sqlerrm;
    else
      v_failures := v_failures || format('3: rejected with the wrong SQLSTATE %s (%s)', v_state, sqlerrm);
    end if;
  end;

  select status into v_status from public.payments where id = v_c;
  if v_status = 'pending' then
    raise notice 'PASS 4: the rejected payment is still pending, not paid';
  else
    v_failures := v_failures || format('4: the rejected payment has status %s', v_status);
  end if;

  begin
    update public.payments set note = 'trigger test A edited' where id = v_a;
    raise notice 'PASS 5: editing an already paid row is not blocked';
  exception when others then
    v_failures := v_failures || format('5: editing a paid row was blocked (%s)', sqlerrm);
  end;

  begin
    update public.rooms set rent_amount = 50 where id = v_room;
    raise notice 'PASS 6: lowering the rent below what was already paid is not blocked';
  exception when others then
    v_failures := v_failures || format('6: a rent change was blocked (%s)', sqlerrm);
  end;

  insert into public.payments (tenant_id, room_id, amount, method, status, paid_for_month, external_ref, provider_transaction_id, note)
    values (v_tenant, v_room, 50, 'trigger test', 'pending', '2030-02-01', gen_random_uuid()::text, gen_random_uuid()::text, 'trigger test D')
    returning id into v_d;
  begin
    update public.payments set status = 'paid', paid_at = now() where id = v_d;
    raise notice 'PASS 7: a payment for a different month is counted separately';
  exception when others then
    v_failures := v_failures || format('7: a payment for another month was rejected (%s)', sqlerrm);
  end;

  if array_length(v_failures, 1) is not null then
    raise exception 'TRIGGER TEST FAILED: %', array_to_string(v_failures, ' | ');
  end if;
  raise notice 'ALL 7 CHECKS PASSED';
end
$$;

rollback;

select count(*) as leftover_test_rows
from public.payments
where note like 'trigger test%'
   or room_id in (select id from public.rooms where room_number = 'TRIGGER-TEST-delete-me');
