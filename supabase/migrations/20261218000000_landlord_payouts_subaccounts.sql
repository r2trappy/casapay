begin;

alter table public.landlords add column if not exists paystack_subaccount_code text;
alter table public.landlords add column if not exists payout_status text not null default 'none';
alter table public.landlords add column if not exists payout_activated_at timestamptz;

alter table public.landlords drop constraint if exists landlords_payout_status_valid;
alter table public.landlords add constraint landlords_payout_status_valid
  check (payout_status in ('none', 'pending_approval', 'active'));

update public.landlords
  set payout_status = 'pending_approval'
  where kyc_status = 'pending' and payout_momo_number is not null and payout_status = 'none';

alter table public.payments add column if not exists subaccount_code text;
alter table public.payments add column if not exists platform_fee numeric;
alter table public.payments add column if not exists paystack_fee numeric;
alter table public.payments add column if not exists platform_share numeric;
alter table public.payments add column if not exists landlord_share numeric;
alter table public.payments add column if not exists provider_split jsonb;

create table if not exists public.payout_change_requests (
  id uuid primary key default gen_random_uuid(),
  landlord_id uuid not null references public.landlords (id),
  kind text not null check (kind in ('initial', 'change')),
  network text not null check (network in ('MTN', 'Vodafone', 'AirtelTigo')),
  momo_number text not null check (momo_number ~ '^0[0-9]{9}$'),
  account_name text not null,
  previous_network text,
  previous_momo_number text,
  previous_account_name text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  requested_at timestamptz not null default now(),
  hold_until timestamptz not null,
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users (id) on delete set null,
  rejection_reason text
);

create unique index if not exists payout_change_requests_one_pending
  on public.payout_change_requests (landlord_id)
  where status = 'pending';

create table if not exists public.payout_lookup_log (
  id bigint generated always as identity primary key,
  landlord_id uuid not null references public.landlords (id),
  created_at timestamptz not null default now()
);

create index if not exists payout_lookup_log_landlord_idx on public.payout_lookup_log (landlord_id, created_at);

alter table public.payout_change_requests enable row level security;
alter table public.payout_lookup_log enable row level security;

revoke all on public.payout_change_requests from anon, authenticated;
revoke all on public.payout_lookup_log from anon, authenticated;
grant select on public.payout_change_requests to authenticated;

drop policy if exists "payout_change_requests_select" on public.payout_change_requests;
create policy "payout_change_requests_select" on public.payout_change_requests for select
  using (landlord_id = public.current_landlord_id() or public.is_admin());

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
      new.paystack_subaccount_code := null;
      new.payout_status := 'none';
      new.payout_activated_at := null;
    elsif (new.kyc_status, new.kyc_submitted_at, new.kyc_verified_at, new.kyc_match_confidence,
           new.kyc_reviewed_at, new.kyc_reviewed_by, new.kyc_rejection_reason)
          is distinct from
          (old.kyc_status, old.kyc_submitted_at, old.kyc_verified_at, old.kyc_match_confidence,
           old.kyc_reviewed_at, old.kyc_reviewed_by, old.kyc_rejection_reason) then
      raise exception 'Verification status can only be changed by an administrator.' using errcode = '42501';
    elsif (new.legal_first_name, new.legal_last_name, new.payout_network, new.payout_momo_number,
           new.payout_account_name, new.payout_resolved_at, new.payout_resolve_error,
           new.paystack_subaccount_code, new.payout_status, new.payout_activated_at)
          is distinct from
          (old.legal_first_name, old.legal_last_name, old.payout_network, old.payout_momo_number,
           old.payout_account_name, old.payout_resolved_at, old.payout_resolve_error,
           old.paystack_subaccount_code, old.payout_status, old.payout_activated_at) then
      raise exception 'Payout details cannot be changed directly.' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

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
    payout_resolve_error = null,
    paystack_subaccount_code = null,
    payout_status = 'pending_approval',
    payout_activated_at = null
  where id = v_landlord.id;

  return v_now;
end;
$$;


revoke all on function public.submit_landlord_verification(text, text, text, text, text, text, text, text, text) from public, anon;
grant execute on function public.submit_landlord_verification(text, text, text, text, text, text, text, text, text) to authenticated;

create or replace function public.create_payout_request(
  p_landlord_id uuid,
  p_network text,
  p_number text,
  p_account_name text
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_landlord public.landlords%rowtype;
  v_kind text;
  v_hold timestamptz;
  v_id uuid;
begin
  select * into v_landlord from public.landlords
    where id = p_landlord_id and deleted_at is null for update;
  if v_landlord.id is null then
    raise exception 'Landlord not found.' using errcode = 'CR001';
  end if;
  if v_landlord.kyc_status is distinct from 'approved' then
    raise exception 'Your account must be approved before you can add payout details.' using errcode = 'CR001';
  end if;
  if p_network not in ('MTN', 'Vodafone', 'AirtelTigo') or p_number !~ '^0[0-9]{9}$' or coalesce(trim(p_account_name), '') = '' then
    raise exception 'Payout details are not valid.' using errcode = 'CR001';
  end if;
  if exists (select 1 from public.payout_change_requests where landlord_id = v_landlord.id and status = 'pending') then
    raise exception 'You already have a payout change waiting for review.' using errcode = 'CR001';
  end if;
  if v_landlord.payout_status = 'active' then
    if v_landlord.payout_network = p_network and v_landlord.payout_momo_number = p_number then
      raise exception 'These are already your payout details.' using errcode = 'CR001';
    end if;
    v_kind := 'change';
    v_hold := now() + interval '24 hours';
  else
    v_kind := 'initial';
    v_hold := now();
  end if;

  insert into public.payout_change_requests
    (landlord_id, kind, network, momo_number, account_name,
     previous_network, previous_momo_number, previous_account_name, hold_until)
  values
    (v_landlord.id, v_kind, p_network, p_number, trim(p_account_name),
     case when v_kind = 'change' then v_landlord.payout_network end,
     case when v_kind = 'change' then v_landlord.payout_momo_number end,
     case when v_kind = 'change' then v_landlord.payout_account_name end,
     v_hold)
  returning id into v_id;

  return jsonb_build_object(
    'request_id', v_id,
    'kind', v_kind,
    'hold_until', v_hold,
    'email', v_landlord.email,
    'first_name', v_landlord.first_name
  );
end;
$$;

create or replace function public.cancel_my_payout_request() returns void
language plpgsql security definer set search_path = public as $$
declare
  v_landlord_id uuid := public.current_landlord_id();
begin
  if v_landlord_id is null then
    raise exception 'No landlord profile found for your account.' using errcode = 'CR001';
  end if;
  update public.payout_change_requests
    set status = 'cancelled', reviewed_at = now()
    where landlord_id = v_landlord_id and status = 'pending';
end;
$$;

create or replace function public.admin_list_payout_requests() returns table (
  request_id uuid,
  landlord_id uuid,
  kind text,
  first_name text,
  last_name text,
  legal_first_name text,
  legal_last_name text,
  email text,
  network text,
  momo_number text,
  account_name text,
  previous_network text,
  previous_momo_number text,
  previous_account_name text,
  requested_at timestamptz,
  hold_until timestamptz
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  return query
    select r.id, r.landlord_id, r.kind, l.first_name, l.last_name, l.legal_first_name, l.legal_last_name, l.email,
           r.network, r.momo_number, r.account_name,
           r.previous_network, r.previous_momo_number, r.previous_account_name,
           r.requested_at, r.hold_until
    from public.payout_change_requests r
    join public.landlords l on l.id = r.landlord_id
    where r.status = 'pending' and l.deleted_at is null
    order by r.requested_at asc;
end;
$$;

create or replace function public.approve_payout_request(
  p_request_id uuid,
  p_admin_id uuid,
  p_subaccount_code text
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_req public.payout_change_requests%rowtype;
  v_landlord public.landlords%rowtype;
begin
  select * into v_req from public.payout_change_requests where id = p_request_id for update;
  if v_req.id is null or v_req.status <> 'pending' then
    raise exception 'This request is not waiting for review.' using errcode = 'CR001';
  end if;
  if v_req.hold_until > now() then
    raise exception 'This change is on hold until %.', to_char(v_req.hold_until at time zone 'Africa/Accra', 'DD Mon YYYY HH24:MI') using errcode = 'CR001';
  end if;
  if coalesce(trim(p_subaccount_code), '') = '' then
    raise exception 'A subaccount is required.' using errcode = 'CR001';
  end if;

  select * into v_landlord from public.landlords where id = v_req.landlord_id and deleted_at is null for update;
  if v_landlord.id is null or v_landlord.kyc_status is distinct from 'approved' then
    raise exception 'Landlord not found or not approved.' using errcode = 'CR001';
  end if;

  update public.landlords set
    payout_network = v_req.network,
    payout_momo_number = v_req.momo_number,
    payout_account_name = v_req.account_name,
    payout_resolved_at = now(),
    payout_resolve_error = null,
    paystack_subaccount_code = p_subaccount_code,
    payout_status = 'active',
    payout_activated_at = now()
  where id = v_landlord.id;

  update public.payout_change_requests set
    status = 'approved', reviewed_at = now(), reviewed_by = p_admin_id
  where id = v_req.id;

  return jsonb_build_object('email', v_landlord.email, 'first_name', v_landlord.first_name, 'kind', v_req.kind);
end;
$$;

create or replace function public.reject_payout_request(
  p_request_id uuid,
  p_admin_id uuid,
  p_reason text
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_req public.payout_change_requests%rowtype;
  v_landlord public.landlords%rowtype;
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
begin
  if v_reason is null then
    raise exception 'A reason is required when rejecting.' using errcode = 'CR001';
  end if;
  select * into v_req from public.payout_change_requests where id = p_request_id for update;
  if v_req.id is null or v_req.status <> 'pending' then
    raise exception 'This request is not waiting for review.' using errcode = 'CR001';
  end if;
  update public.payout_change_requests set
    status = 'rejected', reviewed_at = now(), reviewed_by = p_admin_id, rejection_reason = v_reason
  where id = v_req.id;
  select * into v_landlord from public.landlords where id = v_req.landlord_id;
  return jsonb_build_object('email', v_landlord.email, 'first_name', v_landlord.first_name);
end;
$$;

revoke all on function public.create_payout_request(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.approve_payout_request(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.reject_payout_request(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.create_payout_request(uuid, text, text, text) to service_role;
grant execute on function public.approve_payout_request(uuid, uuid, text) to service_role;
grant execute on function public.reject_payout_request(uuid, uuid, text) to service_role;

revoke all on function public.cancel_my_payout_request() from public, anon;
revoke all on function public.admin_list_payout_requests() from public, anon;
grant execute on function public.cancel_my_payout_request() to authenticated;
grant execute on function public.admin_list_payout_requests() to authenticated;

drop policy if exists "withdrawals_insert_own" on public.withdrawals;

create or replace function public.delete_my_account() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_tenant public.tenants%rowtype;
  v_landlord public.landlords%rowtype;
  v_photo_urls text[] := '{}';
begin
  if v_uid is null then
    raise exception 'You need to be signed in to delete your account.' using errcode = 'CR001';
  end if;

  select * into v_tenant from public.tenants where user_id = v_uid for update;
  select * into v_landlord from public.landlords where user_id = v_uid for update;

  if v_landlord.id is not null then
    if exists (
      select 1 from public.tenants t
      join public.rooms r on r.id = t.room_id
      join public.properties p on p.id = r.property_id
      where p.landlord_id = v_landlord.id and t.id is distinct from v_tenant.id
    ) then
      raise exception 'You still have tenants in your rooms. Move them out before deleting your account.' using errcode = 'CR001';
    end if;
    if exists (
      select 1 from public.payments pay
      join public.rooms r on r.id = pay.room_id
      join public.properties p on p.id = r.property_id
      where p.landlord_id = v_landlord.id and pay.status = 'pending' and pay.flagged_at is null
    ) then
      raise exception 'A rent payment is still being confirmed. Try again in a few minutes.' using errcode = 'CR001';
    end if;
  end if;

  if v_tenant.id is not null then
    if v_tenant.room_id is not null then
      update public.rooms set is_occupied = false where id = v_tenant.room_id;
    end if;
    delete from public.room_requests where tenant_id = v_tenant.id;
    update public.payments
      set note = regexp_replace(note, '\d{6,}', '[removed]', 'g')
      where tenant_id = v_tenant.id and note is not null;
    update public.tenants set
      user_id = null,
      first_name = 'Deleted user', last_name = null,
      phone = null, email = null, date_of_birth = null, occupation = null,
      room_id = null,
      kyc_status = null, kyc_submitted_at = null, kyc_document_path = null,
      kyc_verified_at = null, kyc_match_confidence = null,
      deleted_at = now()
      where id = v_tenant.id;
  end if;

  if v_landlord.id is not null then
    select coalesce(array_agg(photo_url), '{}') into v_photo_urls
      from public.properties where landlord_id = v_landlord.id and photo_url is not null;
    if v_landlord.photo_url is not null then
      v_photo_urls := v_photo_urls || v_landlord.photo_url;
    end if;
    update public.room_requests set status = 'declined'
      where status = 'pending' and room_id in (
        select r.id from public.rooms r
        join public.properties p on p.id = r.property_id
        where p.landlord_id = v_landlord.id
      );
    update public.payout_change_requests set status = 'cancelled', reviewed_at = now()
      where landlord_id = v_landlord.id and status = 'pending';
    update public.properties set deleted_at = now(), photo_url = null
      where landlord_id = v_landlord.id;
    update public.landlords set
      user_id = null,
      first_name = 'Deleted user', last_name = null,
      phone = null, email = null, photo_url = null,
      kyc_status = null, kyc_submitted_at = null,
      kyc_verified_at = null, kyc_match_confidence = null,
      legal_first_name = null, legal_last_name = null,
      payout_network = null, payout_momo_number = null, payout_account_name = null,
      payout_resolved_at = null, payout_resolve_error = null,
      paystack_subaccount_code = null, payout_status = 'none', payout_activated_at = null,
      deleted_at = now()
      where id = v_landlord.id;
  end if;

  return jsonb_build_object(
    'user_id', v_uid,
    'tenant_id', v_tenant.id,
    'photo_urls', to_jsonb(v_photo_urls)
  );
end;
$$;

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

notify pgrst, 'reload schema';

commit;
