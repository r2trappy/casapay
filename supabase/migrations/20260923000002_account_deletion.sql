-- In-app account deletion (required by Apple for any app with sign-up, and
-- promised by the draft privacy policy in legal.ts). Called only through
-- the delete-account Edge Function, which also deletes the user's storage
-- files and their Clerk user once this succeeds.
--
-- Deletion anonymises rather than hard-deletes, because payments.tenant_id
-- and payments.room_id are NOT NULL (20260922100001): rent records have to
-- survive for the landlord's history, Paystack reconciliation and
-- financial record-keeping. So the tenant/landlord row is kept as a
-- tombstone with every personal field cleared and deleted_at set - this
-- is the soft delete the audit deferred until a delete flow existed.
--
-- Product decisions (2026-09-23):
-- - Payments are kept, with the MoMo number in payments.note removed.
-- - A tenant in a room can delete; the room is freed in the same transaction.
-- - A landlord can delete only once they have no tenants in their rooms,
--   no withdrawal pending, and no withdrawable balance left. Their
--   listings are then hidden. withdrawals.momo_number is kept as the
--   payout record of where money was sent.
begin;

alter table public.tenants add column if not exists deleted_at timestamptz;
alter table public.landlords add column if not exists deleted_at timestamptz;
alter table public.properties add column if not exists deleted_at timestamptz;

-- A deleted landlord's listings disappear from browsing. The app already
-- skips rooms whose embedded property comes back null (groupRoomsByProperty).
drop policy "properties_select_all" on public.properties;
create policy "properties_select_all" on public.properties for select
  using (deleted_at is null);

-- Returns what the Edge Function needs to finish the job outside the
-- database: the Clerk user id to delete, and the storage files to remove.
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

  -- The same Clerk user can hold both a landlord and a tenant profile
  -- (sign-in routing allows one phone number to be both), and deleting the
  -- Clerk user ends both, so both are handled here.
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
    -- Mirrors availableBalance in App.tsx, including its 2% platform fee
    -- (PLATFORM_FEE_PERCENT) - keep the two in sync.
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
    -- room_requests carries its own copy of the tenant's name and phone.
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

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

commit;
