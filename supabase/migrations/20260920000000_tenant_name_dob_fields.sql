-- Replaces tenants' full-name/age fields with first_name + last_name +
-- date_of_birth, per the proper design (age should be computed from a real
-- birthdate, never stored as a stale integer). The previous "first name" /
-- "Date of birth" column names (with spaces) were added directly via the
-- Supabase Table Editor, outside any migration - this is the first time
-- this table's shape is captured in git.
--
-- Live data inspected before writing this (2026-09-20): 7 tenant rows, all
-- with "Date of birth" already null (nobody has ever had a real DOB on
-- file), so no type conversion or date backfill is needed there - only the
-- rename. "first name" backfill: 2 of 7 rows are two words and split
-- confidently ("Ama Owusu", "Joel Gilson"); the other 5 (Richard, Ama,
-- Chris, Ewura, yemzy) are single words and are left with last_name = null
-- rather than guessed.
--
-- age is dropped, not migrated: an integer age with no recorded "as-of"
-- date can't be reversed into an exact birthdate, so there's no honest way
-- to backfill date_of_birth from it - that data is retired here, not moved.
begin;

alter table public.tenants rename column "first name" to first_name;
alter table public.tenants rename column "Date of birth" to date_of_birth;
alter table public.tenants add column if not exists last_name text;

-- Split "First Last" into first_name/last_name; single-word names keep
-- their word as first_name and leave last_name null.
update public.tenants
set
  first_name = split_part(trim(first_name), ' ', 1),
  last_name = nullif(trim(substring(trim(first_name) from position(' ' in trim(first_name)) + 1)), '')
where position(' ' in trim(first_name)) > 0;

alter table public.tenants drop column if exists age;

-- PostgREST caches the schema; without this it would keep serving errors
-- referencing the old column names/shape until it happened to reload on
-- its own.
notify pgrst, 'reload schema';

commit;
