-- Fields needed to reconcile a Moolre mobile money collection with a payments row:
-- external_ref is the reference we generate and hand to Moolre (idempotency key),
-- provider_transaction_id is the GUID Moolre returns/reports back for that transaction.
alter table public.payments
  add column if not exists external_ref text,
  add column if not exists provider_transaction_id text;

create unique index if not exists payments_external_ref_key
  on public.payments (external_ref)
  where external_ref is not null;
