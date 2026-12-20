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
  signPaystack,
  minutesAgo,
  fetchCalls,
  type FakeDb,
} from './harness.ts';

const { reconcilePayment } = await import('../_shared/payments.ts');
const webhook = await loadFunction('../paystack-webhook/index.ts');

let db: FakeDb;

beforeEach(() => {
  db = resetWorld();
});

function pendingPayment(overrides: Record<string, unknown> = {}) {
  const [row] = db.seed('payments', {
    tenant_id: 'tenant-1',
    room_id: 'room-1',
    amount: 500,
    status: 'pending',
    paid_for_month: '2026-12-01',
    paid_at: null,
    provider_transaction_id: 'ref-1',
    flagged_at: null,
    flag_reason: null,
    created_at: minutesAgo(2),
    ...overrides,
  });
  return row;
}

function rowFor(row: Record<string, unknown>) {
  const { id, amount, status, provider_transaction_id, flagged_at, created_at, subaccount_code, room_id, paid_for_month } = db.find(
    'payments',
    row.id,
  )!;
  return { id, amount, status, provider_transaction_id, flagged_at, created_at, subaccount_code, room_id, paid_for_month } as never;
}

async function postWebhook(payload: unknown, signature?: string | null) {
  const raw = typeof payload === 'string' ? payload : JSON.stringify(payload);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const sig = signature === undefined ? signPaystack(raw) : signature;
  if (sig !== null) headers['x-paystack-signature'] = sig;
  const res = await webhook(new Request('http://localhost/paystack-webhook', { method: 'POST', headers, body: raw }));
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

test('marks a payment paid when Paystack confirms the exact amount in GHS', async () => {
  const row = pendingPayment();
  setFetch(paystackAndResend({ verify: { 'ref-1': { status: 'success', amount: 50000, currency: 'GHS' } } }));

  assert.equal(await reconcilePayment(db.client('service') as never, rowFor(row)), 'paid');

  const stored = db.find('payments', row.id)!;
  assert.equal(stored.status, 'paid');
  assert.ok(stored.paid_at);
  assert.equal(stored.flagged_at, null);
  assert.equal(emailsSent().length, 0);
});

test('compares amounts in pesewas, so fractional cedi amounts still match', async () => {
  const row = pendingPayment({ amount: 123.45 });
  setFetch(paystackAndResend({ verify: { 'ref-1': { status: 'success', amount: 12345, currency: 'GHS' } } }));

  assert.equal(await reconcilePayment(db.client('service') as never, rowFor(row)), 'paid');
});

test('flags instead of paying when Paystack reports a different amount', async () => {
  const row = pendingPayment();
  setFetch(paystackAndResend({ verify: { 'ref-1': { status: 'success', amount: 49999, currency: 'GHS' } } }));

  assert.equal(await reconcilePayment(db.client('service') as never, rowFor(row)), 'flagged');

  const stored = db.find('payments', row.id)!;
  assert.equal(stored.status, 'pending');
  assert.equal(stored.paid_at, null);
  assert.ok(stored.flagged_at);
  assert.match(String(stored.flag_reason), /Amount mismatch: Paystack reported 49999 pesewas, expected 50000/);
  const emails = emailsSent();
  assert.equal(emails.length, 1);
  assert.deepEqual(emails[0].to, ['admin@casarentpay.test']);
  assert.match(emails[0].text, /Reference: ref-1/);
});

test('flags instead of paying when Paystack reports more than expected', async () => {
  const row = pendingPayment();
  setFetch(paystackAndResend({ verify: { 'ref-1': { status: 'success', amount: 50001, currency: 'GHS' } } }));

  assert.equal(await reconcilePayment(db.client('service') as never, rowFor(row)), 'flagged');
  assert.equal(db.find('payments', row.id)!.status, 'pending');
});

test('flags a payment Paystack collected in a currency other than GHS', async () => {
  const row = pendingPayment();
  setFetch(paystackAndResend({ verify: { 'ref-1': { status: 'success', amount: 50000, currency: 'USD' } } }));

  assert.equal(await reconcilePayment(db.client('service') as never, rowFor(row)), 'flagged');
  assert.match(String(db.find('payments', row.id)!.flag_reason), /Currency mismatch: Paystack reported USD/);
  assert.equal(db.find('payments', row.id)!.status, 'pending');
});

test('flags a successful transaction that reports no currency at all', async () => {
  const row = pendingPayment();
  setFetch(paystackAndResend({ verify: { 'ref-1': { status: 'success', amount: 50000 } } }));

  assert.equal(await reconcilePayment(db.client('service') as never, rowFor(row)), 'flagged');
  assert.match(String(db.find('payments', row.id)!.flag_reason), /Currency mismatch: Paystack reported none/);
});

test('flags when Paystack returns a different reference than the one asked for', async () => {
  const row = pendingPayment();
  setFetch(paystackAndResend({ verify: { 'ref-1': { status: 'success', amount: 50000, currency: 'GHS', reference: 'someone-else' } } }));

  assert.equal(await reconcilePayment(db.client('service') as never, rowFor(row)), 'flagged');
  assert.match(String(db.find('payments', row.id)!.flag_reason), /returned reference someone-else for ref-1/);
});

test('flags a success that Paystack settled to a different subaccount', async () => {
  const row = pendingPayment({ subaccount_code: 'ACCT_landlord1' });
  setFetch(
    paystackAndResend({
      verify: { 'ref-1': { status: 'success', amount: 50000, currency: 'GHS', subaccount: { subaccount_code: 'ACCT_someone_else' } } },
    }),
  );

  assert.equal(await reconcilePayment(db.client('service') as never, rowFor(row)), 'flagged');
  assert.match(
    String(db.find('payments', row.id)!.flag_reason),
    /Subaccount mismatch: Paystack reported ACCT_someone_else, expected ACCT_landlord1/,
  );
});

test('a second success that would take the month over the rent is flagged, not paid', async () => {
  db.seed('rooms', { id: 'room-1', rent_amount: 500 });
  db.seed('payments', {
    room_id: 'room-1',
    amount: 500,
    status: 'paid',
    paid_for_month: '2026-12-01',
    provider_transaction_id: 'ref-0',
    flagged_at: null,
  });
  const row = pendingPayment({ amount: 200 });
  setFetch(paystackAndResend({ verify: { 'ref-1': { status: 'success', amount: 20000, currency: 'GHS' } } }));

  assert.equal(await reconcilePayment(db.client('service') as never, rowFor(row)), 'flagged');
  assert.equal(db.find('payments', row.id)!.status, 'pending');
  assert.match(String(db.find('payments', row.id)!.flag_reason), /^duplicate_paid_month:/);
});

test('emails the admin only once when the same mismatch is processed twice', async () => {
  const row = pendingPayment();
  const snapshot = rowFor(row);
  setFetch(paystackAndResend({ verify: { 'ref-1': { status: 'success', amount: 100, currency: 'GHS' } } }));

  await Promise.all([reconcilePayment(db.client('service') as never, snapshot), reconcilePayment(db.client('service') as never, snapshot)]);

  assert.equal(emailsSent().length, 1);
});

test('leaves an already flagged payment alone without asking Paystack', async () => {
  const row = pendingPayment({ flagged_at: minutesAgo(1), flag_reason: 'earlier' });
  setFetch(paystackAndResend({}));

  assert.equal(await reconcilePayment(db.client('service') as never, rowFor(row)), 'skipped');
  assert.equal(fetchCalls.length, 0);
});

test('never changes a payment that is already paid', async () => {
  const row = pendingPayment({ status: 'paid', paid_at: minutesAgo(1) });
  setFetch(paystackAndResend({}));

  assert.equal(await reconcilePayment(db.client('service') as never, rowFor(row)), 'skipped');
  assert.equal(fetchCalls.length, 0);
});

test('a late success for a payment already marked failed still marks it paid', async () => {
  const row = pendingPayment({ status: 'failed', created_at: minutesAgo(90) });
  setFetch(paystackAndResend({ verify: { 'ref-1': { status: 'success', amount: 50000, currency: 'GHS' } } }));

  assert.equal(await reconcilePayment(db.client('service') as never, rowFor(row)), 'paid');
  assert.equal(db.find('payments', row.id)!.status, 'paid');
});

test('a late wrong-amount success for a failed payment is flagged, not paid', async () => {
  const row = pendingPayment({ status: 'failed', created_at: minutesAgo(90) });
  setFetch(paystackAndResend({ verify: { 'ref-1': { status: 'success', amount: 1, currency: 'GHS' } } }));

  assert.equal(await reconcilePayment(db.client('service') as never, rowFor(row)), 'flagged');
  assert.equal(db.find('payments', row.id)!.status, 'failed');
});

test('webhook rejects a request with a bad signature and touches nothing', async () => {
  pendingPayment();
  setFetch(paystackAndResend({}));
  const res = await postWebhook({ event: 'charge.success', data: { reference: 'ref-1' } }, 'not-a-real-signature');

  assert.equal(res.status, 401);
  assert.equal(db.log.length, 0);
  assert.equal(fetchCalls.length, 0);
});

test('webhook rejects a request with no signature', async () => {
  const res = await postWebhook({ event: 'charge.success', data: { reference: 'ref-1' } }, null);
  assert.equal(res.status, 401);
});

test('webhook rejects a body signed with a different secret', async () => {
  const payload = JSON.stringify({ event: 'charge.success', data: { reference: 'ref-1' } });
  const res = await postWebhook(payload, signPaystack(payload, 'sk_live_wrong'));
  assert.equal(res.status, 401);
});

test('webhook rejects everything when the Paystack secret is not configured', async () => {
  setEnv('PAYSTACK_SECRET_KEY', undefined);
  const res = await postWebhook({ event: 'charge.success', data: { reference: 'ref-1' } });
  assert.equal(res.status, 401);
});

test('webhook trusts Paystack verify, not the amount claimed in the webhook body', async () => {
  const row = pendingPayment();
  setFetch(paystackAndResend({ verify: { 'ref-1': { status: 'success', amount: 100, currency: 'GHS' } } }));

  const res = await postWebhook({ event: 'charge.success', data: { reference: 'ref-1', amount: 50000, currency: 'GHS' } });

  assert.equal(res.status, 200);
  assert.equal(res.body.outcome, 'flagged');
  assert.equal(db.find('payments', row.id)!.status, 'pending');
  assert.equal(paystackCalls('verify').length, 1);
});

test('webhook marks a matching payment paid', async () => {
  const row = pendingPayment();
  setFetch(paystackAndResend({ verify: { 'ref-1': { status: 'success', amount: 50000, currency: 'GHS' } } }));

  const res = await postWebhook({ event: 'charge.success', data: { reference: 'ref-1' } });

  assert.deepEqual(res, { status: 200, body: { ok: true, outcome: 'paid' } });
  assert.equal(db.find('payments', row.id)!.status, 'paid');
});

test('webhook flags a currency mismatch', async () => {
  pendingPayment();
  setFetch(paystackAndResend({ verify: { 'ref-1': { status: 'success', amount: 50000, currency: 'NGN' } } }));

  const res = await postWebhook({ event: 'charge.success', data: { reference: 'ref-1' } });
  assert.equal(res.body.outcome, 'flagged');
});

test('webhook acknowledges an unknown reference without calling Paystack', async () => {
  setFetch(paystackAndResend({}));
  const res = await postWebhook({ event: 'charge.success', data: { reference: 'unknown-ref' } });

  assert.deepEqual(res, { status: 200, body: { ok: true } });
  assert.equal(fetchCalls.length, 0);
});

test('webhook acknowledges a signed body that is not JSON', async () => {
  const res = await postWebhook('not json at all');
  assert.deepEqual(res, { status: 200, body: { ok: true } });
});

test('webhook returns 503 so Paystack retries when verify cannot be reached', async () => {
  const row = pendingPayment();
  setFetch(paystackAndResend({ verify: { 'ref-1': 'unreachable' } }));

  const res = await postWebhook({ event: 'charge.success', data: { reference: 'ref-1' } });

  assert.equal(res.status, 503);
  assert.equal(db.find('payments', row.id)!.status, 'pending');
  assert.equal(paystackCalls('verify').length, 3);
});

test('webhook rejects methods other than POST', async () => {
  const res = await webhook(new Request('http://localhost/paystack-webhook', { method: 'GET' }));
  assert.equal(res.status, 405);
});
