begin;

do $$
begin
  if exists (
    select 1 from public.payments
    where status = 'pending'
    group by room_id, paid_for_month
    having count(*) > 1
  ) then
    raise exception 'Several pending payments exist for the same room and month. Resolve them (mark each paid or failed) and run this migration again.';
  end if;
end
$$;

alter table public.payments add column if not exists flagged_at timestamptz;
alter table public.payments add column if not exists flag_reason text;

create unique index if not exists payments_one_pending_per_room_month
  on public.payments (room_id, paid_for_month)
  where status = 'pending' and flagged_at is null;

create index if not exists payments_pending_created_idx
  on public.payments (created_at)
  where status = 'pending' and flagged_at is null;

create index if not exists payments_flagged_idx
  on public.payments (flagged_at)
  where flagged_at is not null;

alter table public.landlords add column if not exists legal_first_name text;
alter table public.landlords add column if not exists legal_last_name text;
alter table public.landlords add column if not exists payout_network text;
alter table public.landlords add column if not exists payout_momo_number text;
alter table public.landlords add column if not exists payout_account_name text;
alter table public.landlords add column if not exists payout_resolved_at timestamptz;
alter table public.landlords add column if not exists payout_resolve_error text;

alter table public.landlords drop constraint if exists landlords_payout_network_valid;
alter table public.landlords add constraint landlords_payout_network_valid
  check (payout_network is null or payout_network in ('MTN', 'Vodafone', 'AirtelTigo'));

alter table public.landlords drop constraint if exists landlords_payout_number_valid;
alter table public.landlords add constraint landlords_payout_number_valid
  check (payout_momo_number is null or payout_momo_number ~ '^0[0-9]{9}$');

create or replace function public.protect_landlord_kyc() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      new.kyc_status := 'not_submitted';
      new.kyc_submitted_at := null;
      new.kyc_verified_at := null;
      new.kyc_match_confidence := null;
      new.kyc_reviewed_at := null;
      new.kyc_reviewed_by := null;
      new.kyc_rejection_reason := null;
      new.legal_first_name := null;
      new.legal_last_name := null;
      new.payout_network := null;
      new.payout_momo_number := null;
      new.payout_account_name := null;
      new.payout_resolved_at := null;
      new.payout_resolve_error := null;
    elsif (new.kyc_status, new.kyc_submitted_at, new.kyc_verified_at, new.kyc_match_confidence,
           new.kyc_reviewed_at, new.kyc_reviewed_by, new.kyc_rejection_reason)
          is distinct from
          (old.kyc_status, old.kyc_submitted_at, old.kyc_verified_at, old.kyc_match_confidence,
           old.kyc_reviewed_at, old.kyc_reviewed_by, old.kyc_rejection_reason) then
      raise exception 'Verification status can only be changed by an administrator.' using errcode = '42501';
    elsif (new.legal_first_name, new.legal_last_name, new.payout_network, new.payout_momo_number,
           new.payout_account_name, new.payout_resolved_at, new.payout_resolve_error)
          is distinct from
          (old.legal_first_name, old.legal_last_name, old.payout_network, old.payout_momo_number,
           old.payout_account_name, old.payout_resolved_at, old.payout_resolve_error) then
      raise exception 'Payout details cannot be changed directly.' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop function if exists public.submit_landlord_verification(text, text, text, text, text);

create or replace function public.submit_landlord_verification(
  p_card_number text,
  p_card_front_path text,
  p_card_back_path text,
  p_selfie_path text,
  p_document_path text,
  p_legal_first_name text,
  p_legal_last_name text,
  p_payout_network text,
  p_payout_number text
) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_landlord public.landlords%rowtype;
  v_card text := upper(trim(coalesce(p_card_number, '')));
  v_first text := regexp_replace(trim(coalesce(p_legal_first_name, '')), '\s+', ' ', 'g');
  v_last text := regexp_replace(trim(coalesce(p_legal_last_name, '')), '\s+', ' ', 'g');
  v_network text := trim(coalesce(p_payout_network, ''));
  v_number text := regexp_replace(coalesce(p_payout_number, ''), '[^0-9]', '', 'g');
  v_prefix text;
  v_now timestamptz := now();
  v_path text;
begin
  if v_uid is null then
    raise exception 'You need to be signed in.' using errcode = 'CR001';
  end if;
  v_prefix := v_uid::text || '/';

  select * into v_landlord from public.landlords
    where user_id = v_uid and deleted_at is null for update;
  if v_landlord.id is null then
    raise exception 'No landlord profile found for your account.' using errcode = 'CR001';
  end if;
  if v_landlord.kyc_status is not null and v_landlord.kyc_status not in ('not_submitted', 'rejected') then
    raise exception 'Your verification has already been submitted.' using errcode = 'CR001';
  end if;
  if v_card !~ '^GHA-[0-9]{9}-[0-9]$' then
    raise exception 'Enter a valid Ghana Card number, e.g. GHA-123456789-0.' using errcode = 'CR001';
  end if;
  if length(v_first) < 2 or length(v_first) > 60 or length(v_last) < 2 or length(v_last) > 60 then
    raise exception 'Enter your first and last name exactly as they appear on your Ghana Card.' using errcode = 'CR001';
  end if;
  if v_network not in ('MTN', 'Vodafone', 'AirtelTigo') then
    raise exception 'Choose the mobile money network for your payout number.' using errcode = 'CR001';
  end if;
  if length(v_number) = 9 then
    v_number := '0' || v_number;
  elsif length(v_number) = 12 and left(v_number, 3) = '233' then
    v_number := '0' || substr(v_number, 4);
  end if;
  if v_number !~ '^0[0-9]{9}$' then
    raise exception 'Enter a valid 10-digit mobile money number.' using errcode = 'CR001';
  end if;
  foreach v_path in array array[p_card_front_path, p_card_back_path, p_selfie_path, p_document_path] loop
    if v_path is null or left(v_path, length(v_prefix)) <> v_prefix or position('..' in v_path) > 0 then
      raise exception 'One of the uploaded documents is missing or invalid.' using errcode = 'CR001';
    end if;
  end loop;

  insert into public.landlord_verifications
    (landlord_id, ghana_card_number, card_front_path, card_back_path, selfie_path, document_path, submitted_at)
  values
    (v_landlord.id, v_card, p_card_front_path, p_card_back_path, p_selfie_path, p_document_path, v_now)
  on conflict (landlord_id) do update set
    ghana_card_number = excluded.ghana_card_number,
    card_front_path = excluded.card_front_path,
    card_back_path = excluded.card_back_path,
    selfie_path = excluded.selfie_path,
    document_path = excluded.document_path,
    submitted_at = excluded.submitted_at;

  update public.landlords set
    kyc_status = 'pending',
    kyc_submitted_at = v_now,
    kyc_reviewed_at = null,
    kyc_reviewed_by = null,
    kyc_rejection_reason = null,
    legal_first_name = v_first,
    legal_last_name = v_last,
    payout_network = v_network,
    payout_momo_number = v_number,
    payout_account_name = null,
    payout_resolved_at = null,
    payout_resolve_error = null
  where id = v_landlord.id;

  return v_now;
end;
$$;

drop function if exists public.admin_list_pending_landlords();

create or replace function public.admin_list_pending_landlords() returns table (
  landlord_id uuid,
  first_name text,
  last_name text,
  email text,
  phone text,
  submitted_at timestamptz,
  ghana_card_number text,
  card_front_path text,
  card_back_path text,
  selfie_path text,
  document_path text,
  legal_first_name text,
  legal_last_name text,
  payout_network text,
  payout_momo_number text,
  payout_account_name text,
  payout_resolved_at timestamptz,
  payout_resolve_error text
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  return query
    select l.id, l.first_name, l.last_name, l.email, l.phone, l.kyc_submitted_at,
           v.ghana_card_number, v.card_front_path, v.card_back_path, v.selfie_path, v.document_path,
           l.legal_first_name, l.legal_last_name, l.payout_network, l.payout_momo_number,
           l.payout_account_name, l.payout_resolved_at, l.payout_resolve_error
    from public.landlords l
    join public.landlord_verifications v on v.landlord_id = l.id
    where l.kyc_status = 'pending' and l.deleted_at is null
    order by l.kyc_submitted_at asc nulls last;
end;
$$;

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
    values (v_landlord.id, v_admin, p_decision, case when p_decision = 'rejected' then v_reason else null end);

  return jsonb_build_object('email', v_landlord.email, 'first_name', v_landlord.first_name);
end;
$$;

revoke all on function public.submit_landlord_verification(text, text, text, text, text, text, text, text, text) from public, anon;
revoke all on function public.admin_list_pending_landlords() from public, anon;
revoke all on function public.review_landlord(uuid, text, text) from public, anon;
grant execute on function public.submit_landlord_verification(text, text, text, text, text, text, text, text, text) to authenticated;
grant execute on function public.admin_list_pending_landlords() to authenticated;
grant execute on function public.review_landlord(uuid, text, text) to authenticated;

create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule(
  'expire-pending-payments-5min',
  '*/5 * * * *',
  $$
  select net.http_post(
    url := 'https://uxigwsuhfcqdxdascpor.functions.supabase.co/expire-pending-payments',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret_send_rent_reminders')
    ),
    body := '{}'::jsonb
  );
  $$
) where not exists (select 1 from cron.job where jobname = 'expire-pending-payments-5min');

notify pgrst, 'reload schema';

commit;
