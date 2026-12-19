import { sendPaymentEmails, formatPaidForMonth, formatCedis } from './supabase/functions/_shared/paymentEmails.ts';

let failures = 0;
function assertEqual(actual: unknown, expected: unknown, label: string) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    failures++;
    console.error(`not ok - ${label}\n  expected ${e}\n  actual   ${a}`);
  } else {
    console.log(`ok - ${label}`);
  }
}

type Row = Record<string, any>;

function makeDb(initial: Row) {
  const row: Row = { ...initial };
  const db = {
    row,
    from(_table: string) {
      return {
        select: () => ({
          eq: () => ({ maybeSingle: async () => ({ data: { ...row }, error: null }) }),
        }),
        update: (patch: Row) => {
          const filters: [string, string, unknown][] = [];
          const builder: any = {
            eq(col: string, val: unknown) { filters.push(['eq', col, val]); return builder; },
            is(col: string, val: unknown) { filters.push(['is', col, val]); return builder; },
            select() { return builder; },
            then(resolve: (v: unknown) => void) {
              const matches = filters.every(([kind, col, val]) => (kind === 'is' ? row[col] === val : row[col] === val));
              if (matches) Object.assign(row, patch);
              resolve({ data: matches ? [{ id: row.id }] : [], error: null });
            },
          };
          return builder;
        },
      };
    },
  };
  return db;
}

const basePaid = {
  id: 'p1',
  amount: 10,
  status: 'paid',
  paid_at: '2026-12-19T22:35:55Z',
  paid_for_month: '2026-12-01',
  provider_transaction_id: 'ref-1',
  platform_fee: 0.15,
  paystack_fee: 0.2,
  platform_share: 0.15,
  landlord_share: 9.65,
  landlord_email_sent_at: null,
  tenant_email_sent_at: null,
  tenants: { first_name: 'Test', last_name: 'Tenant', email: 'tenant@example.com' },
  rooms: { room_number: '1', properties: { name: 'Block A', landlords: { first_name: 'Ama', last_name: 'Owusu', email: 'landlord@example.com' } } },
};

const silent = () => undefined;

{
  const db = makeDb(basePaid);
  const sent: string[] = [];
  const send = async (to: string | null | undefined, subject: string, text: string) => { sent.push(`${to}|${subject}`); return text.length > 0; };
  const first = await sendPaymentEmails(db, 'p1', send, silent);
  assertEqual(first, { landlord: 'sent', tenant: 'sent' }, 'first call sends both emails');
  assertEqual(sent.length, 2, 'two emails were sent');
  const second = await sendPaymentEmails(db, 'p1', send, silent);
  assertEqual(second, { landlord: 'already_sent', tenant: 'already_sent' }, 'second call sends nothing');
  assertEqual(sent.length, 2, 'still only two emails after a repeat call');
}

{
  const db = makeDb(basePaid);
  const sent: string[] = [];
  const send = async (to: string | null | undefined) => { sent.push(String(to)); return true; };
  await Promise.all([sendPaymentEmails(db, 'p1', send, silent), sendPaymentEmails(db, 'p1', send, silent)]);
  assertEqual(sent.length, 2, 'two concurrent calls still send each email once');
}

{
  const db = makeDb(basePaid);
  let calls = 0;
  const failing = async () => { calls++; return false; };
  const result = await sendPaymentEmails(db, 'p1', failing, silent);
  assertEqual(result, { landlord: 'failed', tenant: 'failed' }, 'failed sends are reported as failed');
  assertEqual([db.row.landlord_email_sent_at, db.row.tenant_email_sent_at], [null, null], 'failed sends release the claim so they can be retried');
  const ok = async () => true;
  const retry = await sendPaymentEmails(db, 'p1', ok, silent);
  assertEqual(retry, { landlord: 'sent', tenant: 'sent' }, 'a later call retries after a failure');
  assertEqual(calls, 2, 'the failing sender was tried once per email');
}

{
  const db = makeDb(basePaid);
  const throwing = async () => { throw new Error('network down'); };
  let threw = false;
  let result: unknown = null;
  try {
    result = await sendPaymentEmails(db, 'p1', throwing, silent);
  } catch {
    threw = true;
  }
  assertEqual(threw, false, 'a throwing sender never throws out of sendPaymentEmails');
  assertEqual(result, { landlord: 'failed', tenant: 'failed' }, 'a throwing sender counts as failed');
}

{
  const db = makeDb({ ...basePaid, status: 'pending' });
  let calls = 0;
  const send = async () => { calls++; return true; };
  const result = await sendPaymentEmails(db, 'p1', send, silent);
  assertEqual(result, { landlord: null, tenant: null }, 'unpaid payments send nothing');
  assertEqual(calls, 0, 'no email for a pending payment');
}

{
  const db = makeDb({ ...basePaid, landlord_email_sent_at: '2026-12-19T23:00:00Z' });
  const sent: string[] = [];
  const send = async (to: string | null | undefined) => { sent.push(String(to)); return true; };
  const result = await sendPaymentEmails(db, 'p1', send, silent);
  assertEqual(result, { landlord: 'already_sent', tenant: 'sent' }, 'only the missing email is sent');
  assertEqual(sent, ['tenant@example.com'], 'the landlord is not emailed twice');
}

{
  const db = makeDb({ ...basePaid, tenants: { first_name: 'Test', last_name: 'Tenant', email: null } });
  const send = async () => true;
  const result = await sendPaymentEmails(db, 'p1', send, silent);
  assertEqual(result, { landlord: 'sent', tenant: 'no_recipient' }, 'a missing tenant address is skipped without failing');
  assertEqual(db.row.tenant_email_sent_at, null, 'a skipped email is not marked as sent');
}

{
  const db = makeDb(basePaid);
  const bodies: string[] = [];
  const send = async (_to: string | null | undefined, _subject: string, text: string) => { bodies.push(text); return true; };
  await sendPaymentEmails(db, 'p1', send, silent);
  assertEqual(bodies[0].includes('Test Tenant') && bodies[0].includes('December 2026') && bodies[0].includes('GH₵9.65') && bodies[0].includes('GH₵0.15') && bodies[0].includes('GH₵0.20') && bodies[0].includes('next working day'), true, 'landlord email has tenant, month, fees, share and payout timing');
  assertEqual(bodies[1].includes('ref-1') && bodies[1].includes('GH₵10.00') && bodies[1].includes('December 2026') && bodies[1].includes('19 December 2026'), true, 'tenant receipt has reference, amount, month and date');
}

assertEqual(formatPaidForMonth('2027-01-01'), 'January 2027', 'month formatting');
assertEqual(formatCedis('9.65'), 'GH₵9.65', 'numeric strings format as cedis');
assertEqual(formatCedis(null), 'not available', 'null amounts read as not available');

if (failures > 0) {
  console.error(`${failures} test(s) failed`);
  process.exit(1);
}
