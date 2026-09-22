-- Tier 2 fix from the 2026-09-20 audit: no foreign-key column used in the
-- app's actual query patterns (.eq('room_id', ...), .in('room_id', roomIds),
-- etc.) was indexed - confirmed via pg_indexes, only primary keys and the
-- two explicit UNIQUE constraints existed. Invisible at current data
-- volume; won't stay invisible once there are dozens of landlords and
-- hundreds of payment rows, since every dashboard load depends on these.
create index if not exists payments_room_id_idx on public.payments (room_id);
create index if not exists payments_tenant_id_idx on public.payments (tenant_id);
create index if not exists rooms_property_id_idx on public.rooms (property_id);
create index if not exists properties_landlord_id_idx on public.properties (landlord_id);
create index if not exists room_requests_room_id_idx on public.room_requests (room_id);
create index if not exists room_requests_tenant_id_idx on public.room_requests (tenant_id);
create index if not exists tenants_room_id_idx on public.tenants (room_id);
create index if not exists withdrawals_landlord_id_idx on public.withdrawals (landlord_id);
