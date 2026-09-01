-- Client subscribes to payments changes (tenant "paid" badge, payment-screen
-- confirmation, landlord property view) via supabase-js Realtime, which
-- requires the table to be part of the supabase_realtime publication.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'payments'
  ) then
    alter publication supabase_realtime add table public.payments;
  end if;
end $$;
