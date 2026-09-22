-- Tier 1 fix from the 2026-09-20 audit: the Ghana Card KYC upload feature
-- was completely non-functional - App.tsx uploaded to a 'kyc-documents'
-- storage bucket that never existed (confirmed live: `select * from
-- storage.buckets` only ever returned 'property-photos'), so every upload
-- silently failed. Even fixed naively, the upload path had no tenant
-- association (just `kyc_${Date.now()}.jpg`), so there was no way to link
-- an uploaded document back to who submitted it, and no status field to
-- track review.
--
-- This is government ID data covered by Ghana's Data Protection Act
-- (Act 843), so - unlike 'property-photos', which is correctly public -
-- this bucket is created private, with storage RLS restricting each
-- tenant to only the path prefixed with their own id (App.tsx now uploads
-- to `${tenantProfileId}/...`, not a flat filename).
--
-- Scope note: this only makes the upload itself work and safe. No
-- landlord/reviewer read access or review UI is added here - that's a
-- separate, larger design decision (who can approve, what happens on
-- rejection, etc.) deferred deliberately, not an oversight.
begin;

insert into storage.buckets (id, name, public)
values ('kyc-documents', 'kyc-documents', false)
on conflict (id) do nothing;

create policy "Tenants can upload their own KYC document"
  on storage.objects for insert
  with check (
    bucket_id = 'kyc-documents'
    and (storage.foldername(name))[1] = (select id::text from public.tenants where clerk_user_id = auth.jwt() ->> 'sub')
  );

create policy "Tenants can read their own KYC document"
  on storage.objects for select
  using (
    bucket_id = 'kyc-documents'
    and (storage.foldername(name))[1] = (select id::text from public.tenants where clerk_user_id = auth.jwt() ->> 'sub')
  );

alter table public.tenants add column if not exists kyc_status text;
alter table public.tenants add column if not exists kyc_submitted_at timestamptz;
alter table public.tenants add column if not exists kyc_document_path text;
alter table public.tenants add constraint tenants_kyc_status_valid
  check (kyc_status is null or kyc_status in ('pending', 'approved', 'rejected'));

commit;
