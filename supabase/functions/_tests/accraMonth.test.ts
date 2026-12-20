import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { resetWorld, setFetch, paystackAndResend, loadFunction, type FakeDb } from './harness.ts';

const { accraMonthStart } = await import('../_shared/accra.ts');
const clientBalance = await import('../../../rentBalance.ts');
const initiate = await loadFunction('../paystack-initiate-payment/index.ts');

const at = (iso: string) => new Date(iso);

test('the last instant of December in Accra is still December', () => {
  assert.equal(accraMonthStart(at('2026-12-31T23:59:59.999Z')), '2026-12-01');
});

test('midnight on 1 January in Accra is January of the new year', () => {
  assert.equal(accraMonthStart(at('2027-01-01T00:00:00.000Z')), '2027-01-01');
});

test('month boundaries in the middle of the year roll over at Accra midnight', () => {
  assert.equal(accraMonthStart(at('2026-06-30T23:59:59Z')), '2026-06-01');
  assert.equal(accraMonthStart(at('2026-07-01T00:00:00Z')), '2026-07-01');
});

test('leap day belongs to February', () => {
  assert.equal(accraMonthStart(at('2028-02-29T12:00:00Z')), '2028-02-01');
  assert.equal(accraMonthStart(at('2028-03-01T00:00:00Z')), '2028-03-01');
});

test('the month is the same whatever time zone the server runs in', () => {
  const original = process.env.TZ;
  try {
    for (const tz of ['Pacific/Kiritimati', 'America/Los_Angeles', 'Asia/Tokyo', 'UTC']) {
      process.env.TZ = tz;
      assert.equal(accraMonthStart(at('2026-12-31T23:30:00Z')), '2026-12-01', tz);
      assert.equal(accraMonthStart(at('2027-01-01T00:30:00Z')), '2027-01-01', tz);
    }
    process.env.TZ = 'Pacific/Kiritimati';
    assert.equal(at('2026-12-31T23:30:00Z').getMonth(), 0, 'local time would wrongly say January here');
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
});

test('the server and the app agree on the current month at the boundary', (t) => {
  for (const iso of ['2026-12-31T23:59:59Z', '2027-01-01T00:00:00Z', '2027-01-31T23:59:59Z', '2027-02-01T00:00:01Z']) {
    t.mock.timers.enable({ apis: ['Date'], now: at(iso) });
    assert.equal(clientBalance.getCurrentMonthStart(), accraMonthStart(), iso);
    t.mock.timers.reset();
  }
});

test('the app counts back across the year boundary without skipping a month', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: at('2027-01-01T00:00:00Z') });
  assert.deepEqual(clientBalance.getMonthsBack(3), ['2027-01-01', '2026-12-01', '2026-11-01']);
});

let db: FakeDb;

beforeEach(() => {
  db = resetWorld();
  db.rpcs.current_tenant_id = () => ({ data: 'tenant-1', error: null });
  db.seed('tenants', { id: 'tenant-1', room_id: 'room-1', kyc_status: 'approved' });
  db.seed('rooms', {
    id: 'room-1',
    rent_amount: 500,
    property: {
      landlord: { kyc_status: 'approved', deleted_at: null, payout_status: 'active', paystack_subaccount_code: 'ACCT_landlord1' },
    },
  });
  setFetch(paystackAndResend({}));
});

afterEach(() => {
  mock.timers.reset();
});

async function payAt(iso: string, amount = 200) {
  mock.timers.enable({ apis: ['Date'], now: at(iso) });
  const res = await initiate(
    new Request('http://localhost/paystack-initiate-payment', {
      method: 'POST',
      headers: { Authorization: 'Bearer token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ tenantId: 'tenant-1', roomId: 'room-1', amount, provider: 'MTN', momoNumber: '241234567' }),
    }),
  );
  mock.timers.reset();
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

test('a payment started one minute before midnight on 31 December is recorded for December', async () => {
  const res = await payAt('2026-12-31T23:59:00Z');
  assert.equal(res.status, 200);
  assert.equal(db.rows('payments')[0].paid_for_month, '2026-12-01');
});

test('a payment started one minute after midnight on 1 January is recorded for January', async () => {
  const res = await payAt('2027-01-01T00:01:00Z');
  assert.equal(res.status, 200);
  assert.equal(db.rows('payments')[0].paid_for_month, '2027-01-01');
});

test('December rent paid in full does not reduce what is owed in January', async () => {
  db.seed('payments', {
    tenant_id: 'tenant-1',
    room_id: 'room-1',
    amount: 500,
    status: 'paid',
    paid_for_month: '2026-12-01',
    provider_transaction_id: 'dec-ref',
    flagged_at: null,
    created_at: '2026-12-31T23:50:00.000Z',
  });

  const december = await payAt('2026-12-31T23:59:00Z', 1);
  assert.equal(december.status, 400);

  const january = await payAt('2027-01-01T00:01:00Z', 500);
  assert.equal(january.status, 200);
});

test('a December payment still pending at midnight does not block a January payment', async () => {
  db.seed('payments', {
    tenant_id: 'tenant-1',
    room_id: 'room-1',
    amount: 200,
    status: 'pending',
    paid_for_month: '2026-12-01',
    provider_transaction_id: 'dec-pending',
    flagged_at: null,
    created_at: '2026-12-31T23:58:00.000Z',
  });

  const res = await payAt('2027-01-01T00:01:00Z');

  assert.equal(res.status, 200);
  assert.equal(db.rows('payments').filter((r) => r.status === 'pending').length, 2);
});
