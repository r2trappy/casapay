begin;

alter table public.landlord_verification_audit add column if not exists id_name text;

do $$
declare
  v_name text;
begin
  for v_name in
    select c.conname
    from pg_constraint c
    where c.conrelid = 'public.landlord_verification_audit'::regclass
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ilike '%decision%'
  loop
    execute format('alter table public.landlord_verification_audit drop constraint %I', v_name);
  end loop;
end;
$$;

alter table public.landlord_verification_audit
  add constraint landlord_verification_audit_decision_check
  check (decision in ('approved', 'rejected', 'more_info'));

create or replace function public.review_landlord(
  p_landlord_id uuid,
  p_decision text,
  p_reason text,
  p_id_name text
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_admin uuid := auth.uid();
  v_landlord public.landlords%rowtype;
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
  v_id_name text := nullif(regexp_replace(trim(coalesce(p_id_name, '')), '\s+', ' ', 'g'), '');
begin
  if not public.is_admin() then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  if p_decision not in ('approved', 'rejected', 'more_info') then
    raise exception 'Decision must be approved, rejected or more_info.' using errcode = 'CR001';
  end if;
  if p_decision in ('rejected', 'more_info') and v_reason is null then
    raise exception 'A reason is required for this decision.' using errcode = 'CR001';
  end if;
  if p_decision = 'approved' and v_id_name is null then
    raise exception 'The name on the Ghana Card is required to approve.' using errcode = 'CR001';
  end if;
  if v_id_name is not null and length(v_id_name) > 200 then
    raise exception 'The name on the Ghana Card is too long.' using errcode = 'CR001';
  end if;

  select * into v_landlord from public.landlords
    where id = p_landlord_id and deleted_at is null for update;
  if v_landlord.id is null then
    raise exception 'Landlord not found.' using errcode = 'CR001';
  end if;
  if v_landlord.kyc_status is distinct from 'pending' then
    raise exception 'This landlord is not awaiting review.' using errcode = 'CR001';
  end if;
  if p_decision = 'approved' and (
    v_landlord.payout_account_name is null
    or v_landlord.payout_resolved_at is null
    or v_landlord.payout_resolved_at < now() - interval '1 hour'
  ) then
    raise exception 'The payout number has not been confirmed with Paystack. Check the number again before approving.' using errcode = 'CR001';
  end if;

  update public.landlords set
    kyc_status = case when p_decision = 'approved' then 'approved' else 'rejected' end,
    kyc_reviewed_at = now(),
    kyc_reviewed_by = v_admin,
    kyc_rejection_reason = case
      when p_decision = 'rejected' then v_reason
      when p_decision = 'more_info' then 'More information needed: ' || v_reason
      else null
    end,
    kyc_verified_at = case when p_decision = 'approved' then now() else null end
  where id = v_landlord.id;

  insert into public.landlord_verification_audit (landlord_id, admin_id, decision, reason, id_name)
    values (v_landlord.id, v_admin, p_decision, v_reason, v_id_name);

  return jsonb_build_object('email', v_landlord.email, 'first_name', v_landlord.first_name);
end;
$$;

revoke all on function public.review_landlord(uuid, text, text, text) from public, anon;
grant execute on function public.review_landlord(uuid, text, text, text) to authenticated;

create or replace function public.admin_landlord_history(p_landlord_id uuid) returns table (
  entry_key text,
  entry_type text,
  action text,
  admin_email text,
  reason text,
  id_name text,
  detail text,
  created_at timestamptz
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  return query
    select h.* from (
    select 'd-' || a.id::text as entry_key, 'decision'::text as entry_type, a.decision as action,
           u.email::text as admin_email, a.reason as reason, a.id_name as id_name, null::text as detail,
           a.created_at as created_at
    from public.landlord_verification_audit a
    left join auth.users u on u.id = a.admin_id
    where a.landlord_id = p_landlord_id
    union all
    select 'a-' || l.id::text, 'access'::text, l.action, u.email::text, null::text, null::text,
           case when l.action = 'view_document' then l.new_value ->> 'document' else null end,
           l.created_at
    from public.admin_audit_log l
    left join auth.users u on u.id = l.admin_id
    where l.target_type = 'landlord'
      and l.target_id = p_landlord_id::text
      and l.action in ('reveal_ghana_card', 'view_document')
    ) h
    order by h.created_at desc, h.entry_key desc;
end;
$$;

revoke all on function public.admin_landlord_history(uuid) from public, anon;
grant execute on function public.admin_landlord_history(uuid) to authenticated;

notify pgrst, 'reload schema';

commit;
