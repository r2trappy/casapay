-- Locks down direct table access via the anon key, which today can read and
-- write every row in every table (confirmed live: the anon key, shipped in
-- the app bundle, currently returns every tenant's name/phone/payment
-- history with no auth check at all).
--
-- DO NOT APPLY THIS MIGRATION until all of the following are true, in order,
-- or every request in the app will start failing for every user:
--   1. Clerk's native Supabase integration is activated (Clerk Dashboard ->
--      Configure -> Integrations -> Supabase) for whichever Clerk instance
--      is currently live (Development, until the prod-key switch).
--   2. The resulting Clerk domain is added to supabase/config.toml under
--      [auth.third_party.clerk] and pushed with `supabase config push`.
--   3. App.tsx/supabase.ts are passing the live Clerk session token to
--      supabase-js via the `accessToken` client option (see supabase.ts),
--      and that's been deployed to whatever real users are actually running.
--   4. A quick manual check confirms `auth.jwt()->>'sub'` actually resolves
--      to a real clerk_user_id from a live signed-in session (e.g. by
--      temporarily selecting auth.jwt() from an authenticated request).
--
-- Until then, auth.jwt()->>'sub' does not carry a Clerk id at all (it's
-- whatever the anon key's own JWT claims say), so every policy below would
-- evaluate false for real users too - not just attackers - and the app
-- would appear completely broken (empty dashboards, failed writes) the
-- moment this migration lands.

-- Resolves the calling Clerk user's internal landlords/tenants row id.
-- SECURITY DEFINER so the lookup itself isn't blocked by the RLS policies
-- defined below on those same tables (the standard Supabase-recommended
-- pattern for this). STABLE lets Postgres cache the result within a query.
create or replace function public.current_landlord_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.landlords where clerk_user_id = auth.jwt()->>'sub'
$$;

create or replace function public.current_tenant_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.tenants where clerk_user_id = auth.jwt()->>'sub'
$$;

alter table public.landlords enable row level security;
alter table public.tenants enable row level security;
alter table public.properties enable row level security;
alter table public.rooms enable row level security;
alter table public.payments enable row level security;
alter table public.room_requests enable row level security;
alter table public.withdrawals enable row level security;

-- ---------------------------------------------------------------- landlords
-- Self-only in every direction - nothing in the app reads or writes another
-- landlord's row.
create policy "landlords_select_own" on public.landlords for select
  using (clerk_user_id = auth.jwt()->>'sub');

create policy "landlords_insert_own" on public.landlords for insert
  with check (clerk_user_id = auth.jwt()->>'sub');

create policy "landlords_update_own" on public.landlords for update
  using (clerk_user_id = auth.jwt()->>'sub')
  with check (clerk_user_id = auth.jwt()->>'sub');

-- ------------------------------------------------------------------ tenants
-- A tenant sees/edits their own row. A landlord also needs to see (name,
-- phone, room_assigned_at for occupant lists/overdue calc) and update
-- (room_id, on approve/vacate) tenants occupying their own rooms.
create policy "tenants_select_own_or_landlord" on public.tenants for select
  using (
    clerk_user_id = auth.jwt()->>'sub'
    or (room_id is not null and room_id in (
      select r.id from public.rooms r
      join public.properties p on p.id = r.property_id
      where p.landlord_id = public.current_landlord_id()
    ))
  );

create policy "tenants_insert_own" on public.tenants for insert
  with check (clerk_user_id = auth.jwt()->>'sub');

create policy "tenants_update_own" on public.tenants for update
  using (clerk_user_id = auth.jwt()->>'sub')
  with check (clerk_user_id = auth.jwt()->>'sub');

-- Landlord approving a request or vacating a room updates the tenant's
-- room_id (and room_assigned_at) - scoped to tenants currently or newly
-- occupying one of the landlord's own rooms. WITH CHECK allows the new
-- room_id to be null (vacate) or any of the landlord's own rooms (approve),
-- checked the same way as USING.
create policy "tenants_update_by_landlord" on public.tenants for update
  using (
    room_id is not null and room_id in (
      select r.id from public.rooms r
      join public.properties p on p.id = r.property_id
      where p.landlord_id = public.current_landlord_id()
    )
  )
  with check (
    room_id is null or room_id in (
      select r.id from public.rooms r
      join public.properties p on p.id = r.property_id
      where p.landlord_id = public.current_landlord_id()
    )
  );

-- --------------------------------------------------------------- properties
-- Room/property listings are the browsing catalog tenants search before
-- picking a room - not sensitive, so readable by anyone. Writes are
-- landlord-only, scoped to their own properties.
create policy "properties_select_all" on public.properties for select
  using (true);

create policy "properties_insert_own" on public.properties for insert
  with check (landlord_id = public.current_landlord_id());

-- -------------------------------------------------------------------- rooms
create policy "rooms_select_all" on public.rooms for select
  using (true);

create policy "rooms_insert_own" on public.rooms for insert
  with check (
    property_id in (select id from public.properties where landlord_id = public.current_landlord_id())
  );

create policy "rooms_update_own" on public.rooms for update
  using (
    property_id in (select id from public.properties where landlord_id = public.current_landlord_id())
  )
  with check (
    property_id in (select id from public.properties where landlord_id = public.current_landlord_id())
  );

create policy "rooms_delete_own" on public.rooms for delete
  using (
    property_id in (select id from public.properties where landlord_id = public.current_landlord_id())
  );

-- ---------------------------------------------------------------- payments
-- Read-your-own for both sides. INSERT is landlord-only (manually logging a
-- cash/bank payment, scoped to their own rooms) - tenants never insert a
-- payments row directly; every tenant-initiated payment goes through the
-- paystack-initiate-payment/paystack-webhook Edge Functions, which use the
-- service role key and bypass RLS entirely, by design. No UPDATE/DELETE
-- policy for anyone: payment status transitions (pending -> paid/failed)
-- only ever happen server-side in those same Edge Functions.
create policy "payments_select_own_or_landlord" on public.payments for select
  using (
    tenant_id = public.current_tenant_id()
    or room_id in (
      select r.id from public.rooms r
      join public.properties p on p.id = r.property_id
      where p.landlord_id = public.current_landlord_id()
    )
  );

create policy "payments_insert_by_landlord" on public.payments for insert
  with check (
    room_id in (
      select r.id from public.rooms r
      join public.properties p on p.id = r.property_id
      where p.landlord_id = public.current_landlord_id()
    )
  );

-- ----------------------------------------------------------- room_requests
create policy "room_requests_select_own_or_landlord" on public.room_requests for select
  using (
    tenant_id = public.current_tenant_id()
    or room_id in (
      select r.id from public.rooms r
      join public.properties p on p.id = r.property_id
      where p.landlord_id = public.current_landlord_id()
    )
  );

create policy "room_requests_insert_own" on public.room_requests for insert
  with check (tenant_id = public.current_tenant_id());

create policy "room_requests_update_by_landlord" on public.room_requests for update
  using (
    room_id in (
      select r.id from public.rooms r
      join public.properties p on p.id = r.property_id
      where p.landlord_id = public.current_landlord_id()
    )
  )
  with check (
    room_id in (
      select r.id from public.rooms r
      join public.properties p on p.id = r.property_id
      where p.landlord_id = public.current_landlord_id()
    )
  );

-- ------------------------------------------------------------- withdrawals
create policy "withdrawals_select_own" on public.withdrawals for select
  using (landlord_id = public.current_landlord_id());

create policy "withdrawals_insert_own" on public.withdrawals for insert
  with check (landlord_id = public.current_landlord_id());
