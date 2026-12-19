alter table public.payments add column if not exists landlord_email_sent_at timestamptz;
alter table public.payments add column if not exists tenant_email_sent_at timestamptz;

update public.payments
set landlord_email_sent_at = coalesce(landlord_email_sent_at, now()),
    tenant_email_sent_at = coalesce(tenant_email_sent_at, now())
where status = 'paid' and (paid_at is null or paid_at < now() - interval '1 day');

create index if not exists payments_review_idx on public.payments (created_at desc)
  where status in ('failed', 'pending') or flagged_at is not null;

create or replace function public.admin_list_payments_to_review() returns table (
  payment_id uuid,
  created_at timestamptz,
  paid_for_month date,
  amount numeric,
  status text,
  flagged_at timestamptz,
  flag_reason text,
  reference text,
  platform_share numeric,
  paystack_fee numeric,
  landlord_share numeric,
  tenant_name text,
  landlord_name text,
  property_name text,
  room_number text
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  return query
    select p.id, p.created_at, p.paid_for_month, p.amount, p.status, p.flagged_at, p.flag_reason,
           p.provider_transaction_id, p.platform_share, p.paystack_fee, p.landlord_share,
           nullif(btrim(coalesce(t.first_name, '') || ' ' || coalesce(t.last_name, '')), ''),
           nullif(btrim(coalesce(l.first_name, '') || ' ' || coalesce(l.last_name, '')), ''),
           pr.name, r.room_number
    from public.payments p
    left join public.tenants t on t.id = p.tenant_id
    left join public.rooms r on r.id = p.room_id
    left join public.properties pr on pr.id = r.property_id
    left join public.landlords l on l.id = pr.landlord_id
    where p.flagged_at is not null
       or p.status = 'failed'
       or (p.status = 'pending' and p.created_at < now() - interval '15 minutes')
    order by p.created_at desc
    limit 100;
end;
$$;

revoke all on function public.admin_list_payments_to_review() from public, anon;
grant execute on function public.admin_list_payments_to_review() to authenticated;
