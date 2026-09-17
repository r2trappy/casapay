-- Neither tenants nor landlords stored an email address, even after email
-- sign-up/sign-in was enabled in Clerk — phone was the only identity anchor
-- Supabase held. That's a problem for the upcoming Clerk dev->prod instance
-- switch: a user who returns and re-verifies gets a brand new Clerk user id,
-- and the app's sign-in routing (App.tsx) can only re-link their existing
-- profile if it has something besides clerk_user_id to match on.
alter table public.tenants add column if not exists email text;
alter table public.landlords add column if not exists email text;
