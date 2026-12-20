import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  resetWorld,
  setFetch,
  setEnv,
  paystackAndResend,
  paystackCalls,
  emailsSent,
  loadFunction,
  minutesAgo,
  fetchCalls,
  ENV,
  type FakeDb,
  type PaystackScript,
} from './harness.ts';

const { PENDING_HOLD_MINUTES, PENDING_HARD_EXPIRY_MINUTES } = await import('../_shared/payments.ts');
const expire = await loadFunction('../expire-pending-payments/index.ts');

let db: FakeDb;

beforeEach(() => {
  db = resetWorld();
});

function payment(reference: string | null, overrides: Record<string, unknown> = {}) {
  const [row] = db.seed('payments', {
    tenant_id: 'tenant-1',
    room_id: `room-${reference ?? crypto.randomUUID()}`,
    amount: 500,
    status: 'pending',
    paid_for_month: '2026-12-01',
    paid_at: null,
    provider_transaction_id: reference,
    flagged_at: null,
    flag_reason: null,
    created_at: minutesAgo(20),
    ...overrides,
  });
  return row;
}

async function runJob(secret: string | null = ENV.CRON_SECRET, script: PaystackScript = {}) {
  setFetch(paystackAndResend(script));
  const headers: Record<string, string> = {};
  if (secret !== null) headers['x-cron-secret'] = secret;
  const res = await expire(new Request('http://localhost/expire-pending-payments', { method: 'POST', headers, body: '{}' }));
  return { status: res.status, body: (await res.json()) as Record<string, number> };
}

const statusOf = (row: Record<string, unknown>) => db.find('payments', row.id)!.status;
const verifiedRefs = () => paystackCalls('verify').map((c) => decodeURIComponent(c.url.split('/').pop()!));

test('the hold and hard expiry are 15 and 60 minutes', () => {
  assert.equal(PENDING_HOLD_MINUTES, 15);
  assert.equal(PENDING_HARD_EXPIRY_MINUTES, 60);
});

test('refuses to run without the cron secret', async () => {
  payment('ref-a');
  const res = await runJob(null);
  assert.equal(res.status, 401);
  assert.equal(db.log.length, 0);
  assert.equal(fetchCalls.length, 0);
});

test('refuses to run with the wrong cron secret', async () => {
  const res = await runJob('guess');
  assert.equal(res.status, 401);
});

test('refuses to run at all when CRON_SECRET is not configured', async () => {
  setEnv('CRON_SECRET', undefined);
  const res = await runJob('');
  assert.equal(res.status, 401);
});

test('only checks pending, unflagged payments with a reference that are older than the hold', async () => {
  payment('fresh', { created_at: minutesAgo(PENDING_HOLD_MINUTES - 1) });
  payment(null, { created_at: minutesAgo(30) });
  payment('flagged', { flagged_at: minutesAgo(5) });
  payment('paid', { status: 'paid' });
  payment('failed', { status: 'failed' });
  payment('due', { created_at: minutesAgo(PENDING_HOLD_MINUTES + 1) });

  const res = await runJob(ENV.CRON_SECRET, { verify: { due: { status: 'ongoing' } } });

  assert.equal(res.status, 200);
  assert.equal(res.body.checked, 1);
  assert.deepEqual(verifiedRefs(), ['due']);
});

test('fails payments Paystack reports as failed, abandoned or reversed', async () => {
  const rows = ['failed', 'abandoned', 'reversed'].map((s) => payment(`ref-${s}`));
  const res = await runJob(ENV.CRON_SECRET, {
    verify: {
      'ref-failed': { status: 'failed' },
      'ref-abandoned': { status: 'abandoned' },
      'ref-reversed': { status: 'reversed' },
    },
  });

  assert.equal(res.body.failed, 3);
  for (const row of rows) assert.equal(statusOf(row), 'failed');
});

test('fails a payment Paystack has never heard of once the hold has passed', async () => {
  const row = payment('ghost', { created_at: minutesAgo(16) });
  const res = await runJob();
  assert.equal(res.body.failed, 1);
  assert.equal(statusOf(row), 'failed');
});

test('keeps a payment Paystack still shows as ongoing until the hard expiry', async () => {
  const young = payment('young', { created_at: minutesAgo(PENDING_HARD_EXPIRY_MINUTES - 1) });
  const old = payment('old', { created_at: minutesAgo(PENDING_HARD_EXPIRY_MINUTES + 1) });

  const res = await runJob(ENV.CRON_SECRET, { verify: { young: { status: 'ongoing' }, old: { status: 'ongoing' } } });

  assert.equal(res.body.still_pending, 1);
  assert.equal(res.body.failed, 1);
  assert.equal(statusOf(young), 'pending');
  assert.equal(statusOf(old), 'failed');
});

test('marks a payment paid when Paystack shows it succeeded with the right amount', async () => {
  const row = payment('ok');
  const res = await runJob(ENV.CRON_SECRET, { verify: { ok: { status: 'success', amount: 50000, currency: 'GHS' } } });
  assert.equal(res.body.paid, 1);
  assert.equal(statusOf(row), 'paid');
});

test('flags a wrong-amount success and emails the admin instead of paying or failing it', async () => {
  const row = payment('short');
  const res = await runJob(ENV.CRON_SECRET, { verify: { short: { status: 'success', amount: 100, currency: 'GHS' } } });

  assert.equal(res.body.flagged, 1);
  assert.equal(statusOf(row), 'pending');
  assert.ok(db.find('payments', row.id)!.flagged_at);
  assert.equal(emailsSent().length, 1);
});

test('a flagged payment is not picked up again on the next run', async () => {
  payment('short');
  await runJob(ENV.CRON_SECRET, { verify: { short: { status: 'success', amount: 100, currency: 'GHS' } } });
  fetchCalls.length = 0;

  const second = await runJob(ENV.CRON_SECRET, { verify: { short: { status: 'success', amount: 100, currency: 'GHS' } } });

  assert.equal(second.body.checked, 0);
  assert.equal(emailsSent().length, 0);
});

test('one payment that cannot be verified does not stop the rest of the batch', async () => {
  const broken = payment('broken', { created_at: minutesAgo(40) });
  const fine = payment('fine', { created_at: minutesAgo(30) });

  const res = await runJob(ENV.CRON_SECRET, { verify: { broken: 'unreachable', fine: { status: 'abandoned' } } });

  assert.equal(res.status, 200);
  assert.equal(res.body.errors, 1);
  assert.equal(res.body.failed, 1);
  assert.equal(statusOf(broken), 'pending');
  assert.equal(statusOf(fine), 'failed');
});

test('a payment that cannot be verified stays pending even past the hard expiry', async () => {
  const row = payment('down', { created_at: minutesAgo(PENDING_HARD_EXPIRY_MINUTES * 3) });
  const res = await runJob(ENV.CRON_SECRET, { verify: { down: 'unreachable' } });
  assert.equal(res.body.errors, 1);
  assert.equal(statusOf(row), 'pending');
});

test('handles at most 50 payments per run, oldest first', async () => {
  for (let i = 0; i < 60; i++) payment(`ref-${String(i).padStart(2, '0')}`, { created_at: minutesAgo(100 - i) });

  const res = await runJob();

  assert.equal(res.body.checked, 50);
  assert.equal(res.body.failed, 50);
  const refs = verifiedRefs();
  assert.equal(refs[0], 'ref-00');
  assert.equal(refs[49], 'ref-49');
  assert.ok(!refs.includes('ref-50'));
});

test('reports zero counts when there is nothing to do', async () => {
  const res = await runJob();
  assert.deepEqual(res.body, { checked: 0, paid: 0, failed: 0, flagged: 0, still_pending: 0, skipped: 0, errors: 0 });
});

test('returns 500 if the payments table cannot be read', async () => {
  db.errorFor = (table, op) => (table === 'payments' && op === 'select' ? { message: 'connection refused' } : null);
  const res = await runJob();
  assert.equal(res.status, 500);
});

test('does not fail a payment that the webhook marked paid while the job was running', async () => {
  const row = payment('raced');
  const paystack = paystackAndResend({ verify: { raced: { status: 'abandoned' } } });
  setFetch((url, init) => {
    if (url.includes('/transaction/verify/')) db.find('payments', row.id)!.status = 'paid';
    return paystack(url, init);
  });

  const res = await expire(
    new Request('http://localhost/expire-pending-payments', { method: 'POST', headers: { 'x-cron-secret': ENV.CRON_SECRET }, body: '{}' }),
  );

  assert.equal(res.status, 200);
  assert.equal(statusOf(row), 'paid');
});
