import { createClient } from 'npm:@supabase/supabase-js@2';
import { sendEmail } from '../_shared/email.ts';
import { planReminderEmail, reminderOccasion, type ReminderEmail } from '../_shared/rentReminderEmails.ts';

const SEND_SPACING_MS = 600;

type TenantRow = {
  id: string;
  first_name: string | null;
  email: string | null;
  room_id: string;
  room_assigned_at: string | null;
  room: {
    rent_amount: number | null;
    room_number: string | number | null;
    unit_type: string | null;
    property: {
      name: string | null;
      deleted_at: string | null;
      landlord: {
        kyc_status: string | null;
        deleted_at: string | null;
        payout_status: string | null;
        paystack_subaccount_code: string | null;
      } | null;
    } | null;
  } | null;
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const cronSecret = Deno.env.get('CRON_SECRET');
  if (!cronSecret || req.headers.get('x-cron-secret') !== cronSecret) {
    return json({ error: 'Unauthorized' }, 401);
  }

  let options: { dryRun?: unknown; at?: unknown } = {};
  try {
    const raw = await req.text();
    if (raw.trim()) options = JSON.parse(raw);
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }
  const dryRun = options.dryRun === true;
  if (options.at !== undefined && !dryRun) {
    return json({ error: 'at can only be used with dryRun.' }, 400);
  }
  const now = options.at === undefined ? new Date() : new Date(String(options.at));
  if (Number.isNaN(now.getTime())) return json({ error: 'at must be an ISO date and time.' }, 400);

  const occasion = reminderOccasion(now);
  if (!occasion) return json({ occasion: null, planned: 0, sent: 0, failed: 0 });

  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

  const { data: tenants, error: tenantsError } = await supabase
    .from('tenants')
    .select(
      'id, first_name, email, room_id, room_assigned_at, room:rooms(rent_amount, room_number, unit_type, property:properties(name, deleted_at, landlord:landlords(kyc_status, deleted_at, payout_status, paystack_subaccount_code)))',
    )
    .not('room_id', 'is', null)
    .is('deleted_at', null);
  if (tenantsError) {
    console.error('Could not load tenants', tenantsError);
    return json({ error: 'Could not load tenants' }, 500);
  }

  const rows = (tenants ?? []) as unknown as TenantRow[];
  const roomIds = [...new Set(rows.map((t) => t.room_id))];
  const paidByRoom = new Map<string, number>();
  if (roomIds.length > 0) {
    const { data: payments, error: paymentsError } = await supabase
      .from('payments')
      .select('room_id, amount')
      .eq('status', 'paid')
      .eq('paid_for_month', occasion.month)
      .is('flagged_at', null)
      .in('room_id', roomIds);
    if (paymentsError) {
      console.error('Could not load payments', paymentsError);
      return json({ error: 'Could not load payments' }, 500);
    }
    for (const p of payments ?? []) {
      paidByRoom.set(p.room_id, (paidByRoom.get(p.room_id) ?? 0) + Number(p.amount));
    }
  }

  const planned: ReminderEmail[] = [];
  for (const t of rows) {
    const property = t.room?.property;
    const landlord = property?.landlord;
    if (!t.room || !property || property.deleted_at || !landlord || landlord.deleted_at) continue;
    if (landlord.kyc_status !== 'approved' || landlord.payout_status !== 'active' || !landlord.paystack_subaccount_code) continue;
    const email = planReminderEmail({
      occasion,
      email: t.email,
      firstName: t.first_name,
      rentAmount: Number(t.room.rent_amount ?? 0),
      paidForMonth: paidByRoom.get(t.room_id) ?? 0,
      roomLabel: `${t.room.unit_type ?? 'Unit'} ${t.room.room_number ?? ''}`.trim(),
      propertyName: property.name ?? 'your property',
      roomAssignedAt: t.room_assigned_at,
    });
    if (email) planned.push(email);
  }

  if (dryRun) {
    return json({ occasion, dryRun: true, planned: planned.length, emails: planned.map(({ to, subject }) => ({ to, subject })) });
  }

  let sent = 0;
  let failed = 0;
  for (const [i, email] of planned.entries()) {
    if (i > 0) await sleep(SEND_SPACING_MS);
    if (await sendEmail(email.to, email.subject, email.text)) sent += 1;
    else failed += 1;
  }

  return json({ occasion, planned: planned.length, sent, failed });
});
