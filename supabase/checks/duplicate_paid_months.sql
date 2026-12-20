select
  p.room_id,
  p.paid_for_month,
  r.rent_amount,
  count(*) as paid_rows,
  sum(p.amount) as total_paid,
  sum(p.amount) > r.rent_amount as over_rent,
  array_agg(p.id order by p.paid_at) as payment_ids,
  array_agg(p.provider_transaction_id order by p.paid_at) as references,
  array_agg(p.amount order by p.paid_at) as amounts,
  array_agg(p.paid_at order by p.paid_at) as paid_times
from public.payments p
join public.rooms r on r.id = p.room_id
where p.status = 'paid'
group by p.room_id, p.paid_for_month, r.rent_amount
having count(*) > 1
order by (sum(p.amount) > r.rent_amount) desc, max(p.paid_at) desc;
