-- ============================================================================
-- WARNING - DESTRUCTIVE. READ BEFORE RUNNING.
--
-- This migration PERMANENTLY DELETES EVERY ROW in: payments, room_requests,
-- withdrawals, rooms, properties, tenants and landlords. It cannot be undone.
--
-- BEFORE YOU RUN IT:
--   1. Export payments, tenants and landlords to CSV (Table Editor -> Export).
--   2. Check that payments contains NO real Paystack payments you need to keep.
--   3. Run it ONCE, in the Supabase SQL editor, as a single script.
--   4. Deploy the matching app code straight afterwards - the app version that
--      uses Clerk stops working the moment this runs.
--
-- Files already uploaded to the kyc-documents and property-photos storage
-- buckets are NOT removed by this script.
-- ============================================================================
begin;

truncate table
  public.payments,
  public.room_requests,
  public.withdrawals,
  public.rooms,
  public.properties,
  public.tenants,
  public.landlords
cascade;

drop policy if exists "landlords_select_own" on public.landlords;
drop policy if exists "landlords_insert_own" on public.landlords;
drop policy if exists "landlords_update_own" on public.landlords;
drop policy if exists "tenants_select_own_or_landlord" on public.tenants;
drop policy if exists "tenants_insert_own" on public.tenants;
drop policy if exists "tenants_update_own" on public.tenants;
drop policy if exists "Tenants can upload their own KYC document" on storage.objects;
drop policy if exists "Tenants can read their own KYC document" on storage.objects;

alter table public.landlords drop column if exists clerk_user_id;
alter table public.tenants drop column if exists clerk_user_id;

alter table public.landlords add column user_id uuid unique references auth.users (id) on delete set null;
alter table public.tenants add column user_id uuid unique references auth.users (id) on delete set null;

create or replace function public.current_landlord_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.landlords where user_id = auth.uid()
$$;

create or replace function public.current_tenant_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.tenants where user_id = auth.uid()
$$;

create policy "landlords_select_own" on public.landlords for select
  using (user_id = auth.uid());

create policy "landlords_insert_own" on public.landlords for insert
  with check (user_id = auth.uid());

create policy "landlords_update_own" on public.landlords for update
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

create policy "tenants_select_own_or_landlord" on public.tenants for select
  using (
    user_id = auth.uid()
    or (room_id is not null and room_id in (
      select r.id from public.rooms r
      join public.properties p on p.id = r.property_id
      where p.landlord_id = public.current_landlord_id()
    ))
  );

create policy "tenants_insert_own" on public.tenants for insert
  with check (user_id = auth.uid());

create policy "tenants_update_own" on public.tenants for update
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

create policy "Tenants can upload their own KYC document"
  on storage.objects for insert
  with check (
    bucket_id = 'kyc-documents'
    and (storage.foldername(name))[1] = (select id::text from public.tenants where user_id = auth.uid())
  );

create policy "Tenants can read their own KYC document"
  on storage.objects for select
  using (
    bucket_id = 'kyc-documents'
    and (storage.foldername(name))[1] = (select id::text from public.tenants where user_id = auth.uid())
  );

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  role text not null check (role in ('landlord', 'tenant')),
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;

create policy "profiles_select_own" on public.profiles for select
  using (id = auth.uid());

create or replace function public.handle_user_confirmed() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_role text := new.raw_user_meta_data ->> 'role';
begin
  if v_role in ('landlord', 'tenant') then
    insert into public.profiles (id, role) values (new.id, v_role)
      on conflict (id) do nothing;
    if v_role = 'landlord' then
      begin
        insert into public.landlords (user_id, first_name, phone, email)
          values (new.id, 'New User', '', new.email)
          on conflict (user_id) do nothing;
      exception when others then
        raise warning 'handle_user_confirmed: landlord row not created for %: %', new.id, sqlerrm;
      end;
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.handle_user_confirmed() from public, anon, authenticated;

create trigger on_auth_user_confirmed
  after update of email_confirmed_at on auth.users
  for each row
  when (old.email_confirmed_at is null and new.email_confirmed_at is not null)
  execute function public.handle_user_confirmed();

create trigger on_auth_user_created_confirmed
  after insert on auth.users
  for each row
  when (new.email_confirmed_at is not null)
  execute function public.handle_user_confirmed();

create or replace function public.delete_my_account() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_tenant public.tenants%rowtype;
  v_landlord public.landlords%rowtype;
  v_balance numeric;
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
    if exists (select 1 from public.withdrawals where landlord_id = v_landlord.id and status = 'pending') then
      raise exception 'You have a withdrawal still being processed. You can delete your account once it has been paid out.' using errcode = 'CR001';
    end if;
    select round(
      coalesce((
        select sum(pay.amount * (1 - 0.02)) from public.payments pay
        join public.rooms r on r.id = pay.room_id
        join public.properties p on p.id = r.property_id
        where p.landlord_id = v_landlord.id and pay.status = 'paid' and pay.provider_transaction_id is not null
      ), 0)
      - coalesce((
        select sum(amount) from public.withdrawals
        where landlord_id = v_landlord.id and status in ('pending', 'paid')
      ), 0), 2) into v_balance;
    if v_balance > 0 then
      raise exception 'You have GH₵% not yet withdrawn. Withdraw it before deleting your account.', v_balance using errcode = 'CR001';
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
    update public.properties set deleted_at = now(), photo_url = null
      where landlord_id = v_landlord.id;
    update public.landlords set
      user_id = null,
      first_name = 'Deleted user', last_name = null,
      phone = null, email = null, photo_url = null,
      kyc_status = null, kyc_submitted_at = null,
      kyc_verified_at = null, kyc_match_confidence = null,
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
