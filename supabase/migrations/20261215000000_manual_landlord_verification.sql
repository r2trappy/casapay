begin;

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('landlord', 'tenant', 'admin'));

alter table public.landlords add column if not exists kyc_reviewed_at timestamptz;
alter table public.landlords add column if not exists kyc_reviewed_by uuid references auth.users (id) on delete set null;
alter table public.landlords add column if not exists kyc_rejection_reason text;

update public.landlords
  set kyc_status = 'approved',
      kyc_verified_at = coalesce(kyc_verified_at, now())
  where deleted_at is null;

alter table public.landlords drop constraint if exists landlords_kyc_status_valid;
alter table public.landlords add constraint landlords_kyc_status_valid
  check (kyc_status is null or kyc_status in ('not_submitted', 'pending', 'approved', 'rejected'));
alter table public.landlords alter column kyc_status set default 'not_submitted';

create table if not exists public.landlord_verifications (
  landlord_id uuid primary key references public.landlords (id) on delete cascade,
  ghana_card_number text not null,
  card_front_path text not null,
  card_back_path text not null,
  selfie_path text not null,
  document_path text not null,
  submitted_at timestamptz not null default now()
);

create table if not exists public.landlord_verification_audit (
  id bigint generated always as identity primary key,
  landlord_id uuid not null references public.landlords (id),
  admin_id uuid references auth.users (id) on delete set null,
  decision text not null check (decision in ('approved', 'rejected')),
  reason text,
  created_at timestamptz not null default now()
);

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin')
$$;

create or replace function public.landlord_is_approved(p_landlord_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.landlords
    where id = p_landlord_id and kyc_status = 'approved' and deleted_at is null
  )
$$;

revoke all on function public.is_admin() from public, anon;
revoke all on function public.landlord_is_approved(uuid) from public, anon;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.landlord_is_approved(uuid) to authenticated;

alter table public.landlord_verifications enable row level security;
alter table public.landlord_verification_audit enable row level security;

revoke all on public.landlord_verifications from anon, authenticated;
revoke all on public.landlord_verification_audit from anon, authenticated;
grant select on public.landlord_verifications to authenticated;
grant select on public.landlord_verification_audit to authenticated;

drop policy if exists "landlord_verifications_select" on public.landlord_verifications;
create policy "landlord_verifications_select" on public.landlord_verifications for select
  using (landlord_id = public.current_landlord_id() or public.is_admin());

drop policy if exists "landlord_verification_audit_select" on public.landlord_verification_audit;
create policy "landlord_verification_audit_select" on public.landlord_verification_audit for select
  using (public.is_admin());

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
    elsif (new.kyc_status, new.kyc_submitted_at, new.kyc_verified_at, new.kyc_match_confidence,
           new.kyc_reviewed_at, new.kyc_reviewed_by, new.kyc_rejection_reason)
          is distinct from
          (old.kyc_status, old.kyc_submitted_at, old.kyc_verified_at, old.kyc_match_confidence,
           old.kyc_reviewed_at, old.kyc_reviewed_by, old.kyc_rejection_reason) then
      raise exception 'Verification status can only be changed by an administrator.' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists protect_landlord_kyc on public.landlords;
create trigger protect_landlord_kyc
  before insert or update on public.landlords
  for each row execute function public.protect_landlord_kyc();

create or replace function public.protect_tenant_kyc() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      new.kyc_status := null;
      new.kyc_submitted_at := null;
      new.kyc_verified_at := null;
      new.kyc_match_confidence := null;
      new.kyc_document_path := null;
    elsif (new.kyc_status, new.kyc_submitted_at, new.kyc_verified_at, new.kyc_match_confidence, new.kyc_document_path)
          is distinct from
          (old.kyc_status, old.kyc_submitted_at, old.kyc_verified_at, old.kyc_match_confidence, old.kyc_document_path) then
      raise exception 'Verification status can only be changed by the verification service.' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists protect_tenant_kyc on public.tenants;
create trigger protect_tenant_kyc
  before insert or update on public.tenants
  for each row execute function public.protect_tenant_kyc();

create or replace function public.submit_landlord_verification(
  p_card_number text,
  p_card_front_path text,
  p_card_back_path text,
  p_selfie_path text,
  p_document_path text
) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_landlord public.landlords%rowtype;
  v_card text := upper(trim(coalesce(p_card_number, '')));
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
    kyc_rejection_reason = null
  where id = v_landlord.id;

  return v_now;
end;
$$;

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
  document_path text
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  return query
    select l.id, l.first_name, l.last_name, l.email, l.phone, l.kyc_submitted_at,
           v.ghana_card_number, v.card_front_path, v.card_back_path, v.selfie_path, v.document_path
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

revoke all on function public.submit_landlord_verification(text, text, text, text, text) from public, anon;
revoke all on function public.admin_list_pending_landlords() from public, anon;
revoke all on function public.review_landlord(uuid, text, text) from public, anon;
grant execute on function public.submit_landlord_verification(text, text, text, text, text) to authenticated;
grant execute on function public.admin_list_pending_landlords() to authenticated;
grant execute on function public.review_landlord(uuid, text, text) to authenticated;

drop policy if exists "properties_select_all" on public.properties;
drop policy if exists "properties_select_visible" on public.properties;
create policy "properties_select_visible" on public.properties for select
  using (
    deleted_at is null
    and (
      landlord_id = public.current_landlord_id()
      or public.landlord_is_approved(landlord_id)
      or public.is_admin()
    )
  );

drop policy if exists "rooms_select_all" on public.rooms;
drop policy if exists "rooms_select_visible" on public.rooms;
create policy "rooms_select_visible" on public.rooms for select
  using (exists (select 1 from public.properties p where p.id = rooms.property_id));

drop policy if exists "rooms_insert_own" on public.rooms;
create policy "rooms_insert_own" on public.rooms for insert
  with check (
    property_id in (select id from public.properties where landlord_id = public.current_landlord_id())
  );

drop policy if exists "room_requests_insert_own" on public.room_requests;
create policy "room_requests_insert_own" on public.room_requests for insert
  with check (
    tenant_id = public.current_tenant_id()
    and exists (select 1 from public.rooms r where r.id = room_requests.room_id)
  );

drop policy if exists "withdrawals_insert_own" on public.withdrawals;
create policy "withdrawals_insert_own" on public.withdrawals for insert
  with check (
    landlord_id = public.current_landlord_id()
    and public.landlord_is_approved(landlord_id)
  );

update storage.buckets
  set file_size_limit = 10485760,
      allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf']
  where id = 'kyc-documents';

drop policy if exists "Landlords upload own verification documents" on storage.objects;
create policy "Landlords upload own verification documents"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'kyc-documents'
    and (storage.foldername(name))[1] = auth.uid()::text
    and exists (
      select 1 from public.landlords l
      where l.user_id = auth.uid() and l.kyc_status in ('not_submitted', 'rejected')
    )
  );

drop policy if exists "Landlords read own verification documents" on storage.objects;
create policy "Landlords read own verification documents"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'kyc-documents'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "Admins read verification documents" on storage.objects;
create policy "Admins read verification documents"
  on storage.objects for select to authenticated
  using (bucket_id = 'kyc-documents' and public.is_admin());

notify pgrst, 'reload schema';

commit;
