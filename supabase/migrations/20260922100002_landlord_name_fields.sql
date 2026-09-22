-- Tier 2 fix from the 2026-09-20 audit: landlords.full_name was the one
-- place still combining first/last name into a single field, inconsistent
-- with the fix already shipped for tenants (20260920000000).
--
-- Live data inspected before writing this: 8 landlord rows. 2 have a real
-- two-word name ("Kwame Mensah", "Richard Yemoh") and split confidently.
-- The other 6 are all the literal placeholder "New User" (the default set
-- by createLandlordProfile in App.tsx for a brand-new, never-edited
-- profile) - splitting that as first_name="New"/last_name="User" would
-- read as a fabricated surname, so it's special-cased to stay as a single
-- first_name with no last_name, same as it displays today.
begin;

alter table public.landlords add column if not exists first_name text;
alter table public.landlords add column if not exists last_name text;

update public.landlords set first_name = full_name where full_name = 'New User';

update public.landlords
set
  first_name = split_part(trim(full_name), ' ', 1),
  last_name = nullif(trim(substring(trim(full_name) from position(' ' in trim(full_name)) + 1)), '')
where full_name <> 'New User' and position(' ' in trim(full_name)) > 0;

update public.landlords
set first_name = trim(full_name)
where full_name <> 'New User' and position(' ' in trim(full_name)) = 0;

alter table public.landlords drop column full_name;

commit;
