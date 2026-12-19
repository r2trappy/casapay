alter table public.payout_change_requests add column if not exists approval_note text;

create or replace function public.review_landlord(
  p_landlord_id uuid,
  p_decision text,
  p_reason text
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_admin uuid := auth.uid();
  v_landlord public.landlords%rowtype;
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
begin
  if not public.is_admin() then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  if p_decision not in ('approved', 'rejected') then
    raise exception 'Decision must be approved or rejected.' using errcode = 'CR001';
  end if;
  if p_decision = 'rejected' and v_reason is null then
    raise exception 'A reason is required when rejecting.' using errcode = 'CR001';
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
    kyc_status = p_decision,
    kyc_reviewed_at = now(),
    kyc_reviewed_by = v_admin,
    kyc_rejection_reason = case when p_decision = 'rejected' then v_reason else null end,
    kyc_verified_at = case when p_decision = 'approved' then now() else null end
  where id = v_landlord.id;

  insert into public.landlord_verification_audit (landlord_id, admin_id, decision, reason)
    values (v_landlord.id, v_admin, p_decision, v_reason);

  return jsonb_build_object('email', v_landlord.email, 'first_name', v_landlord.first_name);
end;
$$;

revoke all on function public.review_landlord(uuid, text, text) from public, anon;
grant execute on function public.review_landlord(uuid, text, text) to authenticated;
