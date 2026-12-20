import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { sendEmail } from '../_shared/email.ts';
import { verifyTransaction } from '../_shared/paystack.ts';
import { listTransactions } from '../_shared/paystackTransactions.ts';
import {
  PAYSTACK_SUCCESS,
  accraDayWindow,
  chooseReconcileDate,
  findIssues,
  reconcileEmail,
  reconcileFailureEmail,
  referencesToLookUp,
  type DayWindow,
  type DbPayment,
  type ReferenceLookup,
} from '../_shared/reconcile.ts';

const PAYMENT_COLUMNS =
  'id, room_id, amount, status, paid_for_month, provider_transaction_id, created_at, paid_at, flagged_at, flag_reason, platform_share';
const REFERENCE_CHUNK_SIZE = 100;
const MAX_REFERENCE_LOOKUPS = 50;
const MAX_PLATFORM_FEE_PERCENT = 50;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const chunk = <T>(items: T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, i * size + size));

function platformFeePercent(): number | null {
  const raw = Deno.env.get('PLATFORM_FEE_PERCENT');
  const value = raw === undefined || raw.trim() === '' ? Number.NaN : Number(raw);
  return Number.isFinite(value) && value >= 0 && value <= MAX_PLATFORM_FEE_PERCENT ? value : null;
}

async function readBody(req: Request): Promise<{ date?: unknown } | null> {
  const raw = await req.text();
  if (!raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

async function selectPayments(
  db: SupabaseClient,
  build: (q: ReturnType<ReturnType<SupabaseClient['from']>['select']>) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
): Promise<DbPayment[]> {
  const { data, error } = await build(db.from('payments').select(PAYMENT_COLUMNS));
  if (error) throw new Error(`Could not read payments: ${error.message}`);
  return (data ?? []) as DbPayment[];
}

async function loadWindowPayments(db: SupabaseClient, window: DayWindow, references: string[]): Promise<DbPayment[]> {
  const byId = new Map<string, DbPayment>();
  const add = (rows: DbPayment[]) => rows.forEach((r) => byId.set(String(r.id), r));
  add(await selectPayments(db, (q) => q.gte('created_at', window.from).lt('created_at', window.to)));
  add(await selectPayments(db, (q) => q.gte('paid_at', window.from).lt('paid_at', window.to)));
  for (const refs of chunk(references, REFERENCE_CHUNK_SIZE)) {
    add(await selectPayments(db, (q) => q.in('provider_transaction_id', refs)));
  }
  return [...byId.values()];
}

async function loadMonthContext(db: SupabaseClient, payments: DbPayment[]) {
  const pairs = new Set(payments.filter((p) => p.room_id !== null && p.paid_for_month).map((p) => `${p.room_id}|${p.paid_for_month}`));
  const roomIds = [...new Set([...pairs].map((k) => k.split('|')[0]))];
  const months = [...new Set([...pairs].map((k) => k.split('|')[1]))];
  const rents = new Map<string, number | string | null>();
  const monthPayments: DbPayment[] = [];
  for (const ids of chunk(roomIds, REFERENCE_CHUNK_SIZE)) {
    const { data: rooms, error } = await db.from('rooms').select('id, rent_amount').in('id', ids);
    if (error) throw new Error(`Could not read rooms: ${error.message}`);
    for (const room of rooms ?? []) rents.set(String(room.id), room.rent_amount);
    const rows = await selectPayments(db, (q) => q.in('room_id', ids).in('paid_for_month', months));
    monthPayments.push(...rows.filter((r) => pairs.has(`${r.room_id}|${r.paid_for_month}`)));
  }
  return { rents, monthPayments };
}

async function lookUp(reference: string): Promise<ReferenceLookup> {
  try {
    const verified = await verifyTransaction(reference);
    if (verified.status && verified.data) {
      return {
        kind: 'found',
        status: verified.data.status,
        amount: Math.round(Number(verified.data.amount)),
        currency: verified.data.currency ?? null,
      };
    }
    if (/not found/i.test(verified.message ?? '')) return { kind: 'not_found' };
    return { kind: 'error', message: verified.message || 'Paystack gave no reason.' };
  } catch (e) {
    return { kind: 'error', message: e instanceof Error ? e.message : String(e) };
  }
}

async function lookUpAll(references: string[]): Promise<Map<string, ReferenceLookup>> {
  const lookups = new Map<string, ReferenceLookup>();
  for (const reference of references.slice(0, MAX_REFERENCE_LOOKUPS)) lookups.set(reference, await lookUp(reference));
  return lookups;
}

async function saveRun(
  db: SupabaseClient,
  row: { window: DayWindow; paystackCount: number; dbCount: number; issues: unknown[]; error: string | null },
): Promise<boolean> {
  const { error } = await db.from('reconciliation_runs').insert({
    window_from: row.window.from,
    window_to: row.window.to,
    paystack_count: row.paystackCount,
    db_count: row.dbCount,
    issue_count: row.issues.length,
    issues: row.issues,
    error: row.error,
  });
  if (error) console.error('Could not save the reconciliation run', { error: error.message });
  return !error;
}

async function fail(db: SupabaseClient, window: DayWindow, reason: string, status: number) {
  console.error('Reconciliation failed', { date: window.date, reason });
  await saveRun(db, { window, paystackCount: 0, dbCount: 0, issues: [], error: reason });
  const email = reconcileFailureEmail(window.date, reason);
  const emailSent = await sendEmail(Deno.env.get('ADMIN_NOTIFY_EMAIL'), email.subject, email.text);
  return json({ date: window.date, error: reason, emailSent }, status);
}

Deno.serve(async (req) => {
  const cronSecret = Deno.env.get('CRON_SECRET');
  if (!cronSecret || req.headers.get('x-cron-secret') !== cronSecret) {
    return json({ error: 'Unauthorized' }, 401);
  }
  if (req.method !== 'POST') return json({ error: 'Use POST.' }, 405);

  const body = await readBody(req);
  if (!body) return json({ error: 'The body must be empty or a JSON object such as {"date": "2026-12-19"}.' }, 400);
  const choice = chooseReconcileDate(body.date, new Date());
  if (!choice.ok) return json({ error: choice.error }, 400);
  const window = accraDayWindow(choice.date);

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

  let listed;
  try {
    listed = await listTransactions(window.from, new Date(new Date(window.to).getTime() - 1).toISOString());
  } catch (e) {
    return fail(db, window, `Paystack could not be reached: ${e instanceof Error ? e.message : String(e)}`, 502);
  }

  let payments: DbPayment[];
  let monthContext: Awaited<ReturnType<typeof loadMonthContext>>;
  try {
    payments = await loadWindowPayments(db, window, [...new Set(listed.transactions.map((t) => t.reference))]);
    monthContext = await loadMonthContext(db, payments);
  } catch (e) {
    return fail(db, window, e instanceof Error ? e.message : String(e), 500);
  }

  const feePercent = platformFeePercent();
  const lookups = await lookUpAll(referencesToLookUp(listed.transactions, payments));
  const issues = findIssues({
    paystack: listed.transactions,
    payments,
    monthPayments: monthContext.monthPayments,
    rents: monthContext.rents,
    lookups,
    platformFeePercent: feePercent,
    now: new Date(),
  });

  const saved = await saveRun(db, { window, paystackCount: listed.transactions.length, dbCount: payments.length, issues, error: null });
  const email = reconcileEmail({
    window,
    paystackCount: listed.transactions.length,
    paystackSuccessCount: listed.transactions.filter((t) => t.status === PAYSTACK_SUCCESS).length,
    dbCount: payments.length,
    issues,
    truncated: listed.truncated,
    platformCheckSkipped: feePercent === null,
  });
  const text = saved ? email.text : `${email.text}\n\nNote: this run could not be saved to reconciliation_runs. Check the function logs.`;
  const emailSent = await sendEmail(Deno.env.get('ADMIN_NOTIFY_EMAIL'), email.subject, text);

  return json({
    date: window.date,
    paystack_count: listed.transactions.length,
    db_count: payments.length,
    issue_count: issues.length,
    truncated: listed.truncated,
    saved,
    emailSent,
  });
});
