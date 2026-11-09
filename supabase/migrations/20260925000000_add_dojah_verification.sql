-- Replaces the never-built manual Ghana Card review flow (20260922000001:
-- tenant uploads a photo, an admin was meant to review it, but no
-- reviewer UI was ever built - `kyc_status` on tenants has sat unused)
-- with real-time automated verification via Dojah: a Ghana Card (NIA)
-- lookup plus a selfie liveness + face-match check against the card
-- photo, both called synchronously from the dojah-verify Edge Function.
--
-- `kyc_status`/`kyc_submitted_at` on tenants are reused as-is (same
-- meaning, new source of truth). `kyc_document_path` and the
-- kyc-documents bucket are left in place for any already-submitted rows
-- but are no longer written to - this feature never stores the Ghana
-- Card photo or selfie itself (only the verification outcome), to keep
-- the smallest footprint of Act 843-covered data.
--
-- Both landlords and tenants now go through this: a landlord must be
-- verified before a room of theirs can be listed (enforced below via
-- rooms_insert_own, the actual RLS gate on the app's two room-creation
-- paths - handleAddProperty's initial batch and handleAddRoom's single
-- insert both go through it), and a tenant must be verified before
-- paying rent (enforced in the paystack-initiate-payment Edge Function,
-- since tenants never insert into payments directly - see 20260914000001).
begin;

alter table public.landlords add column if not exists kyc_status text;
alter table public.landlords add column if not exists kyc_submitted_at timestamptz;
alter table public.landlords add constraint landlords_kyc_status_valid
  check (kyc_status is null or kyc_status in ('pending', 'approved', 'rejected'));

alter table public.tenants add column if not exists kyc_verified_at timestamptz;
alter table public.tenants add column if not exists kyc_match_confidence numeric;
alter table public.landlords add column if not exists kyc_verified_at timestamptz;
alter table public.landlords add column if not exists kyc_match_confidence numeric;

drop policy "rooms_insert_own" on public.rooms;
create policy "rooms_insert_own" on public.rooms for insert
  with check (
    property_id in (
      select p.id from public.properties p
      join public.landlords l on l.id = p.landlord_id
      where p.landlord_id = public.current_landlord_id() and l.kyc_status = 'approved'
    )
  );

-- Re-declared in full (create or replace requires the whole body) to also
-- clear the new columns on account deletion, matching the tenant side.
create or replace function public.delete_my_account() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_sub text := auth.jwt()->>'sub';
  v_tenant public.tenants%rowtype;
  v_landlord public.landlords%rowtype;
  v_balance numeric;
  v_photo_urls text[] := '{}';
begin
  if v_sub is null then
    raise exception 'You need to be signed in to delete your account.' using errcode = 'CR001';
  end if;

  select * into v_tenant from public.tenants where clerk_user_id = v_sub for update;
  select * into v_landlord from public.landlords where clerk_user_id = v_sub for update;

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
      clerk_user_id = 'deleted:' || id,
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
      clerk_user_id = 'deleted:' || id,
      first_name = 'Deleted user', last_name = null,
      phone = null, email = null, photo_url = null,
      kyc_status = null, kyc_submitted_at = null,
      kyc_verified_at = null, kyc_match_confidence = null,
      deleted_at = now()
      where id = v_landlord.id;
  end if;

  return jsonb_build_object(
    'clerk_user_id', v_sub,
    'tenant_id', v_tenant.id,
    'photo_urls', to_jsonb(v_photo_urls)
  );
end;
$$;

notify pgrst, 'reload schema';

commit;
