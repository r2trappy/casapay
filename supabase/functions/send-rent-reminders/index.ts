// Daily cron job (see the pg_cron migration) that texts tenants who owe rent
// for the current month or are overdue on prior months. Triggered by our own
// scheduler, not a logged-in user, so it's protected by a shared secret
// header instead of verify_jwt (config.toml sets verify_jwt = false for it).
import { createClient } from 'npm:@supabase/supabase-js@2';
import { sendSms, toArkeselMsisdn } from '../_shared/arkesel.ts';

const HISTORY_MONTHS_LOOKBACK = 6;

function getMonthsBack(n: number): string[] {
  const out: string[] = [];
  const now = new Date();
  for (let i = 0; i < n; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`);
  }
  return out;
}

function computeOverdueMonths(paidMonths: Set<string>, tenantCreatedAt: string | null): number {
  if (!tenantCreatedAt) return 0;
  const created = new Date(tenantCreatedAt);
  const createdMonth = `${created.getFullYear()}-${String(created.getMonth() + 1).padStart(2, '0')}-01`;
  let overdue = 0;
  for (const month of getMonthsBack(HISTORY_MONTHS_LOOKBACK)) {
    if (month < createdMonth) break;
    if (paidMonths.has(month)) break;
    overdue++;
  }
  return overdue;
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

Deno.serve(async (req) => {
  const cronSecret = Deno.env.get('CRON_SECRET');
  if (!cronSecret || req.headers.get('x-cron-secret') !== cronSecret) {
    return json({ error: 'Unauthorized' }, 401);
  }

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  );

  const { data: tenants, error: tenantsError } = await supabase
    .from('tenants')
    .select('id, first_name, phone, room_assigned_at, room_id, rooms(rent_amount, room_number, unit_type, properties(name))')
    .not('room_id', 'is', null);
  if (tenantsError) return json({ error: tenantsError.message }, 500);
  if (!tenants || tenants.length === 0) return json({ sent: 0 });

  const months = getMonthsBack(HISTORY_MONTHS_LOOKBACK);
  const roomIds = tenants.map((t: any) => t.room_id);
  const { data: payments, error: paymentsError } = await supabase
    .from('payments')
    .select('room_id, status, paid_for_month, amount')
    .eq('status', 'paid')
    .in('paid_for_month', months)
    .in('room_id', roomIds);
  if (paymentsError) return json({ error: paymentsError.message }, 500);

  // A month only counts as paid once the sum of paid amounts reaches the
  // rent — a partial payment shouldn't stop reminders for the rest owed.
  const paidAmountByRoomMonth = new Map<string, number>();
  for (const p of payments ?? []) {
    const key = `${p.room_id}:${p.paid_for_month}`;
    paidAmountByRoomMonth.set(key, (paidAmountByRoomMonth.get(key) ?? 0) + p.amount);
  }

  const reminders: { phone: string; message: string }[] = [];
  for (const t of tenants as any[]) {
    if (!t.phone || !t.rooms) continue;
    const rentAmount = t.rooms.rent_amount ?? 0;
    const paidMonths = new Set(
      months.filter(m => (paidAmountByRoomMonth.get(`${t.room_id}:${m}`) ?? 0) >= rentAmount)
    );
    const overdue = computeOverdueMonths(paidMonths, t.room_assigned_at);
    if (overdue < 1) continue;

    const propertyName = t.rooms.properties?.name ?? 'your property';
    const unit = `${t.rooms.unit_type ?? 'Unit'} ${t.rooms.room_number}`;
    const text = overdue > 1
      ? `CasaRentPay: Hi ${t.first_name ?? 'there'}, your rent for ${unit} at ${propertyName} is overdue by ${overdue} months (GH₵${t.rooms.rent_amount}/month). Please pay in the app to avoid further delays.`
      : `CasaRentPay: Hi ${t.first_name ?? 'there'}, your rent of GH₵${t.rooms.rent_amount} for ${unit} at ${propertyName} is due this month. Please pay in the app.`;

    reminders.push({ phone: t.phone, message: text });
  }

  if (reminders.length === 0) return json({ sent: 0 });

  // Arkesel's send call takes one shared message per call, not a
  // per-recipient personalized array — each tenant's (differently worded)
  // reminder is its own request. allSettled so one tenant's failed or
  // timed-out send doesn't discard the results of everyone else's.
  const results = await Promise.allSettled(
    reminders.map(r => sendSms([toArkeselMsisdn(r.phone)], r.message))
  );
  const failed = results.filter(r => r.status === 'rejected');
  failed.forEach(r => console.error('Arkesel send failed', (r as PromiseRejectedResult).reason));
  return json({
    sent: results.length - failed.length,
    failed: failed.length,
    arkesel: results.map(r => (r.status === 'fulfilled' ? r.value : { error: String(r.reason) })),
  });
});
