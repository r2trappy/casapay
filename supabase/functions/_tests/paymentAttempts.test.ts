import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  resetWorld,
  setFetch,
  setEnv,
  paystackAndResend,
  paystackCalls,
  jsonResponse,
  loadFunction,
  minutesAgo,
  type FakeDb,
  type PaystackScript,
} from './harness.ts';

const { accraMonthStart } = await import('../_shared/accra.ts');
const initiate = await loadFunction('../paystack-initiate-payment/index.ts');

const TOKEN = 'Bearer tenant-1-token';
let db: FakeDb;
let month: string;

const READY = { kyc_status: 'approved', deleted_at: null, payout_status: 'active', paystack_subaccount_code: 'ACCT_landlord1' };

function world(landlord: Record<string, unknown> = READY) {
  db = resetWorld();
  month = accraMonthStart();
  db.rpcs.current_tenant_id = (_args, auth) => ({ data: auth === TOKEN ? 'tenant-1' : null, error: null });
  db.seed('tenants', { id: 'tenant-1', room_id: 'room-1', kyc_status: 'approved' });
  db.seed('tenants', { id: 'tenant-2', room_id: 'room-2', kyc_status: 'approved' });
  db.seed('rooms', { id: 'room-1', rent_amount: 500, property: { landlord } });
  setFetch(paystackAndResend({}));
}

beforeEach(() => world());

function body(overrides: Record<string, unknown> = {}) {
  return { tenantId: 'tenant-1', roomId: 'room-1', amount: 200, provider: 'MTN', momoNumber: '241234567', ...overrides };
}

async function pay(overrides: Record<string, unknown> = {}, token = TOKEN) {
  const res = await initiate(
    new Request('http://localhost/paystack-initiate-payment', {
      method: 'POST',
      headers: { Authorization: token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body(overrides)),
    }),
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

function payment(overrides: Record<string, unknown> = {}) {
  const [row] = db.seed('payments', {
    tenant_id: 'tenant-1',
    room_id: 'room-1',
    amount: 200,
    status: 'pending',
    paid_for_month: month,
    paid_at: null,
    provider_transaction_id: crypto.randomUUID(),
    flagged_at: null,
    created_at: minutesAgo(1),
    ...overrides,
  });
  return row;
}

const pendingRows = () => db.rows('payments').filter((r) => r.status === 'pending' && r.flagged_at == null);

test('starts a charge and records one pending row for the current Accra month', async () => {
  const res = await pay();

  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'pending');
  const rows = db.rows('payments');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'pending');
  assert.equal(rows[0].paid_for_month, month);
  assert.equal(rows[0].provider_transaction_id, rows[0].external_ref);
  const charges = paystackCalls('charge');
  assert.equal(charges.length, 1);
  assert.equal((charges[0].body as { reference: string }).reference, rows[0].provider_transaction_id);
  assert.equal((charges[0].body as { amount: number }).amount, 20000);
  assert.equal((charges[0].body as { currency: string }).currency, 'GHS');
});

test('refuses a second attempt while a recent pending payment exists for the room', async () => {
  const existing = payment();

  const res = await pay();

  assert.equal(res.status, 409);
  assert.equal(res.body.code, 'payment_in_progress');
  assert.deepEqual(
    pendingRows().map((r) => r.id),
    [existing.id],
  );
  assert.ok(!db.log.some((e) => e.op === 'insert' || e.op === 'insert_rejected'), 'checked before trying to insert');
  assert.equal(paystackCalls('charge').length, 0);
  assert.equal(paystackCalls('verify').length, 0);
});

test('a pending payment from another tenant in the same room also blocks the attempt', async () => {
  payment({ tenant_id: 'tenant-9' });
  const res = await pay();
  assert.equal(res.status, 409);
  assert.equal(res.body.code, 'payment_in_progress');
});

test('two simultaneous attempts for the same room produce exactly one charge', async () => {
  const [a, b] = await Promise.all([pay({ amount: 200 }), pay({ amount: 300 })]);

  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  const loser = a.status === 409 ? a : b;
  assert.equal(loser.body.code, 'payment_in_progress');
  assert.equal(pendingRows().length, 1);
  assert.equal(paystackCalls('charge').length, 1);
});

test('the database unique index is the last line of defence against a race', async () => {
  db.beforeInsert = (table, row) => {
    if (table === 'payments' && row.status === 'pending') {
      db.beforeInsert = undefined;
      payment({ tenant_id: 'tenant-1' });
    }
  };

  const res = await pay();

  assert.equal(res.status, 409);
  assert.equal(res.body.code, 'payment_in_progress');
  assert.equal(pendingRows().length, 1);
  assert.equal(paystackCalls('charge').length, 0);
});

test('a stale pending payment that Paystack says failed is cleared and the new attempt goes ahead', async () => {
  const stale = payment({ created_at: minutesAgo(20) });
  setFetch(paystackAndResend({ verify: { [String(stale.provider_transaction_id)]: { status: 'abandoned' } } }));

  const res = await pay();

  assert.equal(res.status, 200);
  assert.equal(db.find('payments', stale.id)!.status, 'failed');
  assert.equal(pendingRows().length, 1);
  assert.notEqual(pendingRows()[0].id, stale.id);
});

test('a stale pending payment that Paystack never saw is cleared after the 15 minute hold', async () => {
  const stale = payment({ created_at: minutesAgo(16) });

  const res = await pay();

  assert.equal(res.status, 200);
  assert.equal(db.find('payments', stale.id)!.status, 'failed');
});

test('a pending payment younger than the hold is not re-checked and still blocks', async () => {
  payment({ created_at: minutesAgo(14) });

  const res = await pay();

  assert.equal(res.status, 409);
  assert.equal(paystackCalls('verify').length, 0);
});

test('a stale pending payment that actually succeeded is marked paid and counts against the balance', async () => {
  const stale = payment({ amount: 500, created_at: minutesAgo(20) });
  setFetch(
    paystackAndResend({ verify: { [String(stale.provider_transaction_id)]: { status: 'success', amount: 50000, currency: 'GHS' } } }),
  );

  const res = await pay({ amount: 1 });

  assert.equal(db.find('payments', stale.id)!.status, 'paid');
  assert.equal(res.status, 400);
  assert.match(String(res.body.error), /remaining balance of GH₵0/);
  assert.equal(paystackCalls('charge').length, 0);
});

test('a stale pending payment Paystack still shows as ongoing keeps blocking until the hard expiry', async () => {
  const stale = payment({ created_at: minutesAgo(30) });
  setFetch(paystackAndResend({ verify: { [String(stale.provider_transaction_id)]: { status: 'ongoing' } } }));

  const res = await pay();

  assert.equal(res.status, 409);
  assert.equal(db.find('payments', stale.id)!.status, 'pending');
});

test('if Paystack cannot be reached for a stale payment, the attempt is still refused', async () => {
  const stale = payment({ created_at: minutesAgo(20) });
  setFetch(paystackAndResend({ verify: { [String(stale.provider_transaction_id)]: 'unreachable' } }));

  const res = await pay();

  assert.equal(res.status, 409);
  assert.equal(db.find('payments', stale.id)!.status, 'pending');
  assert.equal(paystackCalls('charge').length, 0);
});

test('a flagged pending payment does not block a new attempt or count as paid', async () => {
  payment({ amount: 500, flagged_at: minutesAgo(5), flag_reason: 'Amount mismatch' });

  const res = await pay({ amount: 500 });

  assert.equal(res.status, 200);
});

test('a pending payment for an earlier month does not block this month', async () => {
  payment({ paid_for_month: '2000-01-01' });
  const res = await pay();
  assert.equal(res.status, 200);
});

test('money already paid this month caps the new attempt at the remaining balance', async () => {
  payment({ status: 'paid', amount: 350, paid_at: minutesAgo(60) });

  const over = await pay({ amount: 151 });
  assert.equal(over.status, 400);
  assert.match(String(over.body.error), /remaining balance of GH₵150/);

  const exact = await pay({ amount: 150 });
  assert.equal(exact.status, 200);
});

test('a charge Paystack rejects is marked failed and frees the room for another attempt', async () => {
  const script: PaystackScript = { charge: () => jsonResponse({ status: false, message: 'Invalid phone number' }) };
  setFetch(paystackAndResend(script));

  const first = await pay();
  assert.equal(first.body.status, 'failed');
  assert.equal(db.rows('payments')[0].status, 'failed');

  setFetch(paystackAndResend({}));
  const second = await pay();
  assert.equal(second.status, 200);
  assert.equal(second.body.status, 'pending');
});

test('a charge with no answer from Paystack stays pending when Paystack knows the reference', async () => {
  let reference = '';
  setFetch((url, init) => {
    if (url === 'https://api.paystack.co/charge') {
      reference = JSON.parse(String(init.body)).reference;
      throw new TypeError('fetch failed');
    }
    return paystackAndResend({ verify: { [reference]: { status: 'ongoing' } } })(url, init);
  });

  const res = await pay();

  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'pending');
  assert.equal(pendingRows().length, 1);
});

test('a charge with no answer is marked failed only when Paystack confirms it never saw it', async () => {
  setFetch((url, init) => {
    if (url === 'https://api.paystack.co/charge') throw new TypeError('fetch failed');
    return paystackAndResend({})(url, init);
  });

  const res = await pay();

  assert.equal(res.status, 502);
  assert.equal(db.rows('payments')[0].status, 'failed');
});

test('five live attempts in five minutes trigger the rate limit', async () => {
  for (let i = 0; i < 5; i++) payment({ status: 'paid', paid_for_month: '2000-01-01', created_at: minutesAgo(1) });

  const res = await pay();

  assert.equal(res.status, 429);
  assert.equal(db.rows('payments').length, 5);
});

test('failed attempts and attempts older than five minutes do not count toward the rate limit', async () => {
  for (let i = 0; i < 5; i++) payment({ status: 'failed', created_at: minutesAgo(1) });
  for (let i = 0; i < 5; i++) payment({ status: 'paid', paid_for_month: '2000-01-01', created_at: minutesAgo(6) });
  for (let i = 0; i < 4; i++) payment({ status: 'paid', paid_for_month: '2000-01-01', created_at: minutesAgo(1) });

  const res = await pay();

  assert.equal(res.status, 200);
});

test('an OTP resubmission is not a new attempt and is not rate limited', async () => {
  for (let i = 0; i < 5; i++) payment({ status: 'paid', paid_for_month: '2000-01-01', created_at: minutesAgo(1) });
  const open = payment({ paid_for_month: month });
  setFetch((url) => {
    if (url === 'https://api.paystack.co/charge/submit_otp') {
      return jsonResponse({ status: true, message: 'ok', data: { reference: open.provider_transaction_id, status: 'pay_offline' } });
    }
    throw new Error(`Unexpected fetch to ${url}`);
  });

  const res = await pay({ paymentId: open.id, otpcode: '123456' });

  assert.equal(res.status, 200);
  assert.equal(res.body.paymentId, open.id);
});

test('an OTP resubmission for a payment that is no longer pending is refused', async () => {
  const done = payment({ status: 'paid' });
  const res = await pay({ paymentId: done.id, otpcode: '123456' });
  assert.equal(res.status, 409);
  assert.match(String(res.body.error), /already paid/);
});

test('a tenant cannot pay on behalf of another tenant', async () => {
  const res = await pay({ tenantId: 'tenant-2', roomId: 'room-2' });
  assert.equal(res.status, 403);
  assert.equal(db.rows('payments').length, 0);
});

test('a tenant cannot pay for a room they are not assigned to', async () => {
  db.seed('rooms', { id: 'room-3', rent_amount: 500, property: { landlord: READY } });
  const res = await pay({ roomId: 'room-3' });
  assert.equal(res.status, 403);
});

test('rejects zero, negative and non-numeric amounts', async () => {
  for (const amount of [0, -50, '200', Number.NaN]) {
    const res = await pay({ amount });
    assert.equal(res.status, 400, `amount ${String(amount)}`);
  }
  assert.equal(db.rows('payments').length, 0);
});

for (const [label, landlord] of [
  ['pending review', { ...READY, kyc_status: 'pending' }],
  ['rejected', { ...READY, kyc_status: 'rejected' }],
  ['never submitted', { ...READY, kyc_status: 'not_submitted' }],
  ['approved but deleted', { ...READY, deleted_at: minutesAgo(10) }],
] as const) {
  test(`rent cannot be paid to a landlord who is ${label}`, async () => {
    world({ ...landlord });
    const res = await pay();
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'landlord_not_approved');
    assert.equal(db.rows('payments').length, 0);
    assert.equal(paystackCalls('charge').length, 0);
  });
}

for (const [label, landlord] of [
  ['has no active payout account', { ...READY, payout_status: 'pending' }],
  ['has no Paystack subaccount', { ...READY, paystack_subaccount_code: null }],
] as const) {
  test(`rent cannot be paid to an approved landlord who ${label}`, async () => {
    world({ ...landlord });
    const res = await pay();
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'landlord_payout_not_ready');
    assert.equal(db.rows('payments').length, 0);
    assert.equal(paystackCalls('charge').length, 0);
  });
}

test('the charge is split to the landlord subaccount with the platform fee', async () => {
  setEnv('PLATFORM_FEE_PERCENT', '5');
  const res = await pay({ amount: 200 });

  assert.equal(res.status, 200);
  const charge = paystackCalls('charge')[0].body as Record<string, unknown>;
  assert.equal(charge.subaccount, 'ACCT_landlord1');
  assert.equal(charge.transaction_charge, 1000);
  assert.equal(charge.bearer, 'account');
  const row = db.rows('payments')[0];
  assert.equal(row.subaccount_code, 'ACCT_landlord1');
  assert.equal(row.platform_fee, 10);
});

test('an invalid platform fee or fee bearer setting stops payments before any charge', async () => {
  for (const [key, value] of [
    ['PLATFORM_FEE_PERCENT', '60'],
    ['PLATFORM_FEE_PERCENT', 'five'],
    ['PAYSTACK_FEE_BEARER', 'tenant'],
  ]) {
    world();
    setEnv(key, value);
    const res = await pay();
    assert.equal(res.status, 500, `${key}=${value}`);
    assert.equal(db.rows('payments').length, 0);
    assert.equal(paystackCalls('charge').length, 0);
  }
});

test('when identity checks are switched on, an unverified tenant cannot pay', async () => {
  setEnv('DOJAH_ENABLED', 'true');
  db.find('tenants', 'tenant-1')!.kyc_status = 'pending';
  const res = await pay();
  assert.equal(res.status, 403);
  assert.equal(res.body.code, 'kyc_required');
});
