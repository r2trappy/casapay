import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  resetWorld,
  setFetch,
  setEnv,
  paystackAndResend,
  emailsSent,
  jsonResponse,
  loadFunction,
  ENV,
  fetchCalls,
  type FakeDb,
} from './harness.ts';

const { reminderOccasion, planReminderEmail, maskEmail } = await import('../_shared/rentReminderEmails.ts');
const send = await loadFunction('../send-rent-reminder-emails/index.ts');

const at = (iso: string) => new Date(iso);
const kindAt = (iso: string) => reminderOccasion(at(iso))?.kind ?? null;

test('reminders follow the same days as the on-phone reminders: 7, 3, 1 and 0 days before month end, then 2 and 4 days after', () => {
  assert.equal(kindAt('2026-12-24T09:00:00Z'), 'due_in_7');
  assert.equal(kindAt('2026-12-28T09:00:00Z'), 'due_in_3');
  assert.equal(kindAt('2026-12-30T09:00:00Z'), 'due_tomorrow');
  assert.equal(kindAt('2026-12-31T09:00:00Z'), 'due_today');
  assert.equal(kindAt('2027-01-02T09:00:00Z'), 'overdue_2');
  assert.equal(kindAt('2027-01-04T09:00:00Z'), 'overdue_4');
});

test('no reminder goes out on any other day', () => {
  const sendingDays = new Set(['2026-12-24', '2026-12-28', '2026-12-30', '2026-12-31', '2026-12-02', '2026-12-04']);
  for (let day = 1; day <= 31; day++) {
    const iso = `2026-12-${String(day).padStart(2, '0')}`;
    assert.equal(reminderOccasion(at(`${iso}T09:00:00Z`)) !== null, sendingDays.has(iso), iso);
  }
});

test('due-soon reminders are for this month and overdue reminders are for last month', () => {
  assert.deepEqual(reminderOccasion(at('2026-12-24T09:00:00Z')), {
    kind: 'due_in_7',
    month: '2026-12-01',
    dueDate: { year: 2026, month: 12, day: 31 },
  });
  assert.deepEqual(reminderOccasion(at('2027-01-02T09:00:00Z')), {
    kind: 'overdue_2',
    month: '2026-12-01',
    dueDate: { year: 2026, month: 12, day: 31 },
  });
});

test('short months use their own last day', () => {
  assert.equal(kindAt('2027-02-21T09:00:00Z'), 'due_in_7');
  assert.equal(kindAt('2027-02-28T09:00:00Z'), 'due_today');
  assert.equal(kindAt('2028-02-22T09:00:00Z'), 'due_in_7');
  assert.equal(kindAt('2028-02-29T09:00:00Z'), 'due_today');
  assert.equal(kindAt('2026-11-30T09:00:00Z'), 'due_today');
});

test('the day is decided in Accra time, whatever the server time zone', () => {
  const original = process.env.TZ;
  try {
    process.env.TZ = 'Pacific/Kiritimati';
    assert.equal(kindAt('2026-12-31T23:59:00Z'), 'due_today');
    assert.equal(kindAt('2027-01-01T00:01:00Z'), null);
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
});

const occasion = reminderOccasion(at('2026-12-24T09:00:00Z'))!;
const overdue = reminderOccasion(at('2027-01-02T09:00:00Z'))!;
const base = {
  occasion,
  email: 'ama@example.com',
  firstName: 'Ama',
  rentAmount: 500,
  paidPesewas: 0,
  roomLabel: 'Room 4',
  propertyName: 'Palm Court',
  roomAssignedAt: '2026-10-03T10:00:00Z',
};

test('writes a due-soon email with the amount, room, property and due date', () => {
  const email = planReminderEmail(base)!;
  assert.equal(email.to, 'ama@example.com');
  assert.equal(email.subject, 'Your rent of GH₵500 is due in 7 days');
  assert.match(email.text, /^Hello Ama,/);
  assert.match(email.text, /Your December rent of GH₵500 for Room 4 at Palm Court is due in 7 days, on 31 December 2026\./);
  assert.match(email.text, /https:\/\/casarentpay\.app/);
});

test('writes an overdue email naming the month that was missed', () => {
  const email = planReminderEmail({ ...base, occasion: overdue })!;
  assert.equal(email.subject, 'Your December rent of GH₵500 is overdue');
  assert.match(email.text, /was due on 31 December 2026 and is now 2 days overdue\./);
});

test('asks only for what is left after a part payment', () => {
  const email = planReminderEmail({ ...base, paidPesewas: 12050 })!;
  assert.equal(email.subject, 'Your rent of GH₵379.5 is due in 7 days');
  assert.match(email.text, /already paid GH₵120\.5 of GH₵500 for December/);
});

test('sends nothing once the month is paid in full or overpaid', () => {
  assert.equal(planReminderEmail({ ...base, paidPesewas: 50000 }), null);
  assert.equal(planReminderEmail({ ...base, paidPesewas: 65000 }), null);
});

test('sends nothing for a month before the tenant moved into the room', () => {
  assert.equal(planReminderEmail({ ...base, occasion: overdue, roomAssignedAt: '2027-01-01T08:00:00Z' }), null);
  assert.notEqual(planReminderEmail({ ...base, roomAssignedAt: '2026-12-20T08:00:00Z' }), null);
});

test('sends nothing without a room assignment date, an email address or a rent amount', () => {
  assert.equal(planReminderEmail({ ...base, roomAssignedAt: null }), null);
  assert.equal(planReminderEmail({ ...base, email: null }), null);
  assert.equal(planReminderEmail({ ...base, email: '   ' }), null);
  assert.equal(planReminderEmail({ ...base, email: 'not-an-address' }), null);
  assert.equal(planReminderEmail({ ...base, rentAmount: 0 }), null);
});

test('uses a plain greeting when the tenant has no real first name yet', () => {
  assert.match(planReminderEmail({ ...base, firstName: 'New User' })!.text, /^Hello,/);
  assert.match(planReminderEmail({ ...base, firstName: null })!.text, /^Hello,/);
});

let db: FakeDb;
const approved = { kyc_status: 'approved', deleted_at: null, payout_status: 'active', paystack_subaccount_code: 'ACCT_landlord1' };

function tenant(id: string, overrides: Record<string, unknown> = {}, landlord: Record<string, unknown> = approved) {
  db.seed('tenants', {
    id,
    first_name: id,
    email: `${id}@example.com`,
    room_id: `room-${id}`,
    room_assigned_at: '2026-06-01T10:00:00Z',
    deleted_at: null,
    room: { rent_amount: 500, room_number: id.length, unit_type: 'Room', property: { name: 'Palm Court', deleted_at: null, landlord } },
    ...overrides,
  });
}

beforeEach(() => {
  db = resetWorld();
  setFetch(paystackAndResend({}));
});

async function run(bodyValue: unknown = {}, secret: string | null = ENV.CRON_SECRET) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (secret !== null) headers['x-cron-secret'] = secret;
  const res = await send(
    new Request('http://localhost/send-rent-reminder-emails', {
      method: 'POST',
      headers,
      body: typeof bodyValue === 'string' ? bodyValue : JSON.stringify(bodyValue),
    }),
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

test('refuses to run without the cron secret', async () => {
  assert.equal((await run({}, null)).status, 401);
  assert.equal((await run({}, 'wrong')).status, 401);
  setEnv('CRON_SECRET', undefined);
  assert.equal((await run({}, '')).status, 401);
  assert.equal(db.log.length, 0);
});

test('a dry run for a chosen day lists who would be emailed without sending anything', async () => {
  tenant('ama');
  tenant('kofi');
  db.seed('payments', { room_id: 'room-kofi', amount: 500, status: 'paid', paid_for_month: '2026-12-01', flagged_at: null });

  const res = await run({ dryRun: true, at: '2026-12-24T09:00:00Z' });

  assert.equal(res.status, 200);
  assert.equal(res.body.planned, 1);
  assert.deepEqual(res.body.emails, [{ to: 'a***@example.com', subject: 'Your rent of GH₵500 is due in 7 days' }]);
  assert.equal(fetchCalls.length, 0);
});

test('choosing a day is only allowed in a dry run', async () => {
  tenant('ama');
  const res = await run({ at: '2026-12-24T09:00:00Z' });
  assert.equal(res.status, 400);
  assert.equal(emailsSent().length, 0);
});

test('rejects a body that is not JSON or a day that is not a date', async () => {
  assert.equal((await run('{oops')).status, 400);
  assert.equal((await run({ dryRun: true, at: 'next tuesday' })).status, 400);
});

test('does nothing and reads nothing on a day with no reminders', async () => {
  tenant('ama');
  const res = await run({ dryRun: true, at: '2026-12-10T09:00:00Z' });
  assert.deepEqual(res.body, { occasion: null, planned: 0, sent: 0, failed: 0, skipped_already_sent: 0 });
  assert.equal(db.log.length, 0);
});

test('skips tenants whose landlord cannot take rent yet, is deleted, or whose property is deleted', async () => {
  tenant('ama');
  tenant('pending', {}, { ...approved, kyc_status: 'pending' });
  tenant('gone', {}, { ...approved, deleted_at: '2026-11-01T00:00:00Z' });
  tenant('nopayout', {}, { ...approved, payout_status: 'pending_approval' });
  tenant('nosub', {}, { ...approved, paystack_subaccount_code: null });
  tenant('closed', {
    room: {
      rent_amount: 500,
      room_number: 1,
      unit_type: 'Room',
      property: { name: 'Old', deleted_at: '2026-11-01T00:00:00Z', landlord: approved },
    },
  });

  const res = await run({ dryRun: true, at: '2026-12-24T09:00:00Z' });

  assert.deepEqual(
    (res.body.emails as { to: string }[]).map((e) => e.to),
    ['a***@example.com'],
  );
});

test('skips deleted tenants and tenants without a room', async () => {
  tenant('ama');
  tenant('left', { deleted_at: '2026-11-01T00:00:00Z' });
  tenant('roomless', { room_id: null });

  const res = await run({ dryRun: true, at: '2026-12-24T09:00:00Z' });

  assert.equal(res.body.planned, 1);
});

test('adds up part payments for the room and ignores failed, pending, flagged and other-month payments', async () => {
  tenant('ama');
  db.seed(
    'payments',
    { room_id: 'room-ama', amount: 100, status: 'paid', paid_for_month: '2026-12-01', flagged_at: null },
    { room_id: 'room-ama', amount: 50, status: 'paid', paid_for_month: '2026-12-01', flagged_at: null },
    { room_id: 'room-ama', amount: 300, status: 'failed', paid_for_month: '2026-12-01', flagged_at: null },
    { room_id: 'room-ama', amount: 300, status: 'pending', paid_for_month: '2026-12-01', flagged_at: null },
    { room_id: 'room-ama', amount: 300, status: 'paid', paid_for_month: '2026-12-01', flagged_at: '2026-12-05T00:00:00Z' },
    { room_id: 'room-ama', amount: 300, status: 'paid', paid_for_month: '2026-11-01', flagged_at: null },
  );

  const res = await run({ dryRun: true, at: '2026-12-24T09:00:00Z' });

  assert.deepEqual(res.body.emails, [{ to: 'a***@example.com', subject: 'Your rent of GH₵350 is due in 7 days' }]);
});

test('overdue reminders check last month’s payments', async () => {
  tenant('ama');
  tenant('kofi');
  db.seed('payments', { room_id: 'room-kofi', amount: 500, status: 'paid', paid_for_month: '2026-12-01', flagged_at: null });

  const res = await run({ dryRun: true, at: '2027-01-02T09:00:00Z' });

  assert.deepEqual(res.body.emails, [{ to: 'a***@example.com', subject: 'Your December rent of GH₵500 is overdue' }]);
});

test('sends each planned email through Resend and reports the counts', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: at('2026-12-31T09:00:00Z') });
  tenant('ama');
  tenant('kofi');

  const res = await run({});

  assert.equal(res.status, 200);
  assert.equal(res.body.planned, 2);
  assert.equal(res.body.sent, 2);
  assert.equal(res.body.failed, 0);
  assert.equal(res.body.skipped_already_sent, 0);
  const emails = emailsSent();
  assert.deepEqual(emails.map((e) => e.to).sort(), [['ama@example.com'], ['kofi@example.com']]);
  assert.equal(emails[0].subject, 'Your rent of GH₵500 is due today');
});

test('a Resend failure for one tenant is counted and does not stop the others', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: at('2026-12-31T09:00:00Z') });
  tenant('ama');
  tenant('kofi');
  let calls = 0;
  setFetch((url) => {
    if (!url.startsWith('https://api.resend.com/')) throw new Error(`Unexpected fetch to ${url}`);
    calls += 1;
    return calls === 1 ? jsonResponse({ message: 'rate limited' }, 429) : jsonResponse({ id: 'ok' });
  });

  const res = await run({});

  assert.equal(res.body.sent, 1);
  assert.equal(res.body.failed, 1);
});

test('without a Resend key every email is reported as failed', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: at('2026-12-31T09:00:00Z') });
  tenant('ama');
  setEnv('RESEND_API_KEY', undefined);

  const res = await run({});

  assert.equal(res.body.sent, 0);
  assert.equal(res.body.failed, 1);
  assert.equal(fetchCalls.length, 0);
});

test('returns 500 when tenants cannot be loaded', async () => {
  db.errorFor = (table) => (table === 'tenants' ? { message: 'connection refused' } : null);
  const res = await run({ dryRun: true, at: '2026-12-24T09:00:00Z' });
  assert.equal(res.status, 500);
});

test('float noise in part payments does not change what is owed', () => {
  assert.equal(planReminderEmail({ ...base, rentAmount: 0.3, paidPesewas: 10 })!.subject, 'Your rent of GH₵0.2 is due in 7 days');
  assert.equal(planReminderEmail({ ...base, rentAmount: 0.3, paidPesewas: 30 }), null);
  assert.equal(planReminderEmail({ ...base, rentAmount: '0.3', paidPesewas: 30 }), null);
});

test('a one pesewa shortfall still gets a reminder', () => {
  const email = planReminderEmail({ ...base, rentAmount: 500, paidPesewas: 49999 })!;
  assert.equal(email.subject, 'Your rent of GH₵0.01 is due in 7 days');
});

test('summing 0.1 and 0.2 style payments reaches the rent exactly', async () => {
  tenant('ama', { room: { rent_amount: 0.3, room_number: 1, unit_type: 'Room', property: { name: 'Palm Court', deleted_at: null, landlord: approved } } });
  db.seed(
    'payments',
    { room_id: 'room-ama', amount: 0.1, status: 'paid', paid_for_month: '2026-12-01', flagged_at: null },
    { room_id: 'room-ama', amount: 0.2, status: 'paid', paid_for_month: '2026-12-01', flagged_at: null },
  );
  const res = await run({ dryRun: true, at: '2026-12-24T09:00:00Z' });
  assert.equal(res.body.planned, 0);
});

test('a one pesewa shortfall across part payments is still reminded', async () => {
  tenant('ama');
  db.seed(
    'payments',
    { room_id: 'room-ama', amount: 499.99, status: 'paid', paid_for_month: '2026-12-01', flagged_at: null },
  );
  const res = await run({ dryRun: true, at: '2026-12-24T09:00:00Z' });
  assert.deepEqual(res.body.emails, [{ to: 'a***@example.com', subject: 'Your rent of GH₵0.01 is due in 7 days' }]);
});

test('masks an address to its first character and its domain', () => {
  assert.equal(maskEmail('ama@example.com'), 'a***@example.com');
  assert.equal(maskEmail('k@x.org'), 'k***@x.org');
  assert.equal(maskEmail('@x.org'), '***');
});

test('a dry run never shows a full address', async () => {
  tenant('ama');
  tenant('kofi');
  const res = await run({ dryRun: true, at: '2026-12-24T09:00:00Z' });
  assert.ok(!JSON.stringify(res.body).includes('ama@'));
  assert.ok(!JSON.stringify(res.body).includes('kofi@'));
});

const claims = () => db.rows('rent_reminder_log');

test('a second run on the same day sends nothing', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: at('2026-12-31T09:00:00Z') });
  tenant('ama');
  tenant('kofi');

  const first = await run({});
  const second = await run({});

  assert.equal(first.body.sent, 2);
  assert.equal(second.body.sent, 0);
  assert.equal(second.body.failed, 0);
  assert.equal(second.body.skipped_already_sent, 2);
  assert.equal(emailsSent().length, 2);
  assert.equal(claims().length, 2);
});

test('a failed send releases its claim and the next run sends it', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: at('2026-12-31T09:00:00Z') });
  tenant('ama');
  let calls = 0;
  setFetch((url) => {
    if (!url.startsWith('https://api.resend.com/')) throw new Error(`Unexpected fetch to ${url}`);
    calls += 1;
    return calls === 1 ? jsonResponse({ message: 'down' }, 500) : jsonResponse({ id: 'ok' });
  });

  const first = await run({});
  assert.equal(first.body.failed, 1);
  assert.equal(first.body.sent, 0);
  assert.equal(claims().length, 0);

  const second = await run({});
  assert.equal(second.body.sent, 1);
  assert.equal(second.body.skipped_already_sent, 0);
  assert.equal(claims().length, 1);
});

test('a send that throws releases its claim too', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: at('2026-12-31T09:00:00Z') });
  tenant('ama');
  setFetch(() => {
    throw new TypeError('network down');
  });
  const res = await run({});
  assert.equal(res.body.failed, 1);
  assert.equal(claims().length, 0);
});

test('two concurrent calls send each email once', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: at('2026-12-31T09:00:00Z') });
  tenant('ama');
  tenant('kofi');
  tenant('esi');

  const [a, b] = await Promise.all([run({}), run({})]);

  assert.equal(emailsSent().length, 3);
  assert.equal(Number(a.body.sent) + Number(b.body.sent), 3);
  assert.equal(Number(a.body.skipped_already_sent) + Number(b.body.skipped_already_sent), 3);
  assert.equal(claims().length, 3);
});

test('a reminder for a different day or month is not blocked by an earlier one', async (t) => {
  tenant('ama');
  t.mock.timers.enable({ apis: ['Date'], now: at('2026-12-30T09:00:00Z') });
  assert.equal((await run({})).body.sent, 1);
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ['Date'], now: at('2026-12-31T09:00:00Z') });
  assert.equal((await run({})).body.sent, 1);
  assert.equal(claims().length, 2);
});

test('a dry run writes nothing and leaves out reminders already sent', async () => {
  tenant('ama');
  tenant('kofi');
  db.seed('rent_reminder_log', { tenant_id: 'ama', paid_for_month: '2026-12-01', occasion: 'due_in_7' });
  db.seed('rent_reminder_log', { tenant_id: 'kofi', paid_for_month: '2026-12-01', occasion: 'due_in_3' });
  const snapshot = () => JSON.stringify(Object.entries(db.tables).filter(([, rows]) => rows.length > 0));
  const before = snapshot();

  const res = await run({ dryRun: true, at: '2026-12-24T09:00:00Z' });

  assert.equal(res.body.planned, 1);
  assert.equal(res.body.skipped_already_sent, 1);
  assert.deepEqual(res.body.emails, [{ to: 'k***@example.com', subject: 'Your rent of GH₵500 is due in 7 days' }]);
  assert.equal(snapshot(), before);
  assert.ok(db.log.every((entry) => entry.op === 'select'));
  assert.equal(fetchCalls.length, 0);
});

test('fails loudly instead of dropping tenants when the tenant list hits the row cap', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: at('2026-12-31T09:00:00Z') });
  for (let i = 0; i < 1000; i++) tenant(`t${i}`);
  const res = await run({});
  assert.equal(res.status, 500);
  assert.equal(emailsSent().length, 0);
  assert.equal(claims().length, 0);
});

test('fails loudly when the payment list hits the row cap', async () => {
  tenant('ama');
  for (let i = 0; i < 1000; i++) {
    db.seed('payments', { room_id: 'room-ama', amount: 0.01, status: 'paid', paid_for_month: '2026-12-01', flagged_at: null });
  }
  const res = await run({ dryRun: true, at: '2026-12-24T09:00:00Z' });
  assert.equal(res.status, 500);
});
