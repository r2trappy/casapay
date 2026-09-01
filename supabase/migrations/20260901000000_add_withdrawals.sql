-- Landlord withdrawal requests. Only payments that actually went through
-- Paystack (payments.provider_transaction_id is not null) count toward a
-- landlord's withdrawable balance — manually logged cash/bank payments never
-- touched CasaPay's Paystack balance, so they're excluded at the app layer.
-- Fulfillment is manual for now (no admin UI, no Paystack Transfers API):
-- a request is marked 'paid' by hand once the payout is actually sent.
create table if not exists public.withdrawals (
  id uuid primary key default gen_random_uuid(),
  landlord_id uuid not null references public.landlords(id),
  amount numeric not null,
  momo_number text not null,
  status text not null default 'pending', -- pending | paid | declined
  requested_at timestamptz not null default now(),
  paid_at timestamptz,
  note text
);
