import { reconcilePayment } from './supabase/functions/_shared/payments.ts';
import { sendPaymentEmails } from './supabase/functions/_shared/paymentEmails.ts';
import { toPesewas, exceedsRent, overpaymentReason, isDuplicatePaidMonthError } from './supabase/functions/_shared/monthGuard.ts';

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

const ROOM = 'room-1';
const MONTH = '2026-12-01';

function makeDb(payments: Row[], rentAmount: number | null, triggerRejects = false) {
  const db = {
    payments,
    from(table: string) {
      if (table === 'rooms') {
        return {
          select: () => ({
            eq: () => ({ maybeSingle: async () => ({ data: rentAmount === null ? null : { rent_amount: rentAmount }, error: null }) }),
          }),
        };
      }
      return {
        select: () => {
          const filters: [string, string, unknown][] = [];
          const builder: any = {
            eq(col: string, val: unknown) { filters.push(['eq', col, val]); return builder; },
            neq(col: string, val: unknown) { filters.push(['neq', col, val]); return builder; },
            then(resolve: (v: unknown) => void) {
              const data = payments.filter(p => filters.every(([kind, col, val]) => (kind === 'eq' ? p[col] === val : p[col] !== val)));
              resolve({ data, error: null });
            },
          };
          return builder;
        },
        update: (patch: Row) => {
          const filters: [string, string, unknown][] = [];
          let inFilter: [string, unknown[]] | null = null;
          const builder: any = {
            eq(col: string, val: unknown) { filters.push(['eq', col, val]); return builder; },
            is(col: string, val: unknown) { filters.push(['is', col, val]); return builder; },
            in(col: string, vals: unknown[]) { inFilter = [col, vals]; return builder; },
            select() { return builder; },
            then(resolve: (v: unknown) => void) {
              const matches = payments.filter(p =>
                filters.every(([, col, val]) => p[col] === val) && (!inFilter || inFilter[1].includes(p[inFilter[0]])),
              );
              if (patch.status === 'paid' && triggerRejects) {
                resolve({ data: null, error: { code: 'CR002', message: 'Paid total for this room and month would exceed the rent (amounts in pesewas: rent 10000, already paid 10000, this payment 1000).' } });
                return;
              }
              matches.forEach(p => Object.assign(p, patch));
              resolve({ data: matches.map(p => ({ id: p.id })), error: null });
            },
          };
          return builder;
        },
      };
    },
  };
  return db;
}

const originalFetch = globalThis.fetch;
const sentEmails: { to: string; subject: string }[] = [];

(globalThis as any).Deno = { env: { get: (k: string) => ({ PAYSTACK_SECRET_KEY: 'test', RESEND_API_KEY: 'test', ADMIN_NOTIFY_EMAIL: 'admin@example.com' } as Record<string, string>)[k] } };

function stubPaystack(amountPesewas: number, reference: string) {
  globalThis.fetch = (async (url: string, init?: any) => {
    if (String(url).includes('api.resend.com')) {
      const body = JSON.parse(init.body);
      sentEmails.push({ to: body.to[0], subject: body.subject });
      return new Response('{}', { status: 200 });
    }
    return new Response(JSON.stringify({
      status: true,
      data: { status: 'success', reference, currency: 'GHS', amount: amountPesewas, fees: 20, fees_split: { integration: '15', paystack: 20, subaccount: 965 } },
    }), { status: 200 });
  }) as typeof fetch;
}

const payment = (over: Row): Row => ({
  id: 'p-new',
  amount: 100,
  status: 'pending',
  provider_transaction_id: 'ref-new',
  flagged_at: null,
  created_at: new Date().toISOString(),
  subaccount_code: null,
  room_id: ROOM,
  paid_for_month: MONTH,
  ...over,
});

assertEqual(toPesewas(0.1 + 0.2), 30, 'pesewa conversion rounds float noise');
assertEqual(toPesewas('100.00'), 10000, 'pesewa conversion accepts numeric strings');
assertEqual(exceedsRent({ rentPesewas: 10000, alreadyPaidPesewas: 5000, thisPaymentPesewas: 5000 }), false, 'exact total is not over rent');
assertEqual(exceedsRent({ rentPesewas: 10000, alreadyPaidPesewas: 5000, thisPaymentPesewas: 5001 }), true, 'one pesewa over is over rent');
assertEqual(overpaymentReason({ rentPesewas: 10000, alreadyPaidPesewas: 10000, thisPaymentPesewas: 1000 }).startsWith('duplicate_paid_month: rent GHS 100.00, already paid GHS 100.00, this payment GHS 10.00'), true, 'reason names rent, already paid and this payment');
assertEqual(isDuplicatePaidMonthError({ code: 'CR002' }), true, 'CR002 is recognised');
assertEqual(isDuplicatePaidMonthError({ code: '23505' }), false, 'other codes are not recognised');

async function run() {
  {
    const target = payment({ amount: 100 });
    const db = makeDb([target], 100);
    stubPaystack(10000, 'ref-new');
    const outcome = await reconcilePayment(db as any, target as any);
    assertEqual([outcome, target.status, target.flagged_at], ['paid', 'paid', null], 'normal full payment is marked paid');
  }

  {
    const first = payment({ id: 'p-a', amount: 40, status: 'paid', provider_transaction_id: 'ref-a' });
    const second = payment({ id: 'p-b', amount: 60, provider_transaction_id: 'ref-b' });
    const db = makeDb([first, second], 100);
    stubPaystack(6000, 'ref-b');
    const outcome = await reconcilePayment(db as any, second as any);
    assertEqual([outcome, second.status], ['paid', 'paid'], 'second partial payment that completes the rent is accepted');
    assertEqual(db.payments.filter(p => p.status === 'paid').reduce((s, p) => s + p.amount, 0), 100, 'two partial payments total the rent');
  }

  {
    const first = payment({ id: 'p-a', amount: 40, status: 'paid', provider_transaction_id: 'ref-a' });
    const late = payment({ id: 'p-late', amount: 30, status: 'failed', provider_transaction_id: 'ref-late' });
    const db = makeDb([first, late], 100);
    stubPaystack(3000, 'ref-late');
    const outcome = await reconcilePayment(db as any, late as any);
    assertEqual([outcome, late.status], ['paid', 'paid'], 'late success after failure is accepted when the month is not fully paid');
  }

  {
    const full = payment({ id: 'p-full', amount: 100, status: 'paid', provider_transaction_id: 'ref-full' });
    const late = payment({ id: 'p-late', amount: 100, status: 'failed', provider_transaction_id: 'ref-late' });
    const db = makeDb([full, late], 100);
    sentEmails.length = 0;
    stubPaystack(10000, 'ref-late');
    const outcome = await reconcilePayment(db as any, late as any);
    assertEqual([outcome, late.status], ['flagged', 'failed'], 'late success on a fully paid month is flagged and not marked paid');
    assertEqual(typeof late.flagged_at, 'string', 'the late payment gets flagged_at so it shows in Payments to review');
    assertEqual(String(late.flag_reason).startsWith('duplicate_paid_month: rent GHS 100.00, already paid GHS 100.00, this payment GHS 100.00'), true, 'flag reason carries the amounts');
    assertEqual(db.payments.filter(p => p.status === 'paid').length, 1, 'still only one paid row for the month');
    assertEqual(sentEmails.map(e => e.to), ['admin@example.com'], 'only the admin is emailed about a flagged payment');

    const emailsSent: string[] = [];
    await sendPaymentEmails(
      { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { ...late }, error: null }) }) }), update: () => ({ eq: () => ({ is: () => ({ select: async () => ({ data: [], error: null }) }) }) }) }) } as any,
      'p-late',
      async (to) => { emailsSent.push(String(to)); return true; },
    );
    assertEqual(emailsSent, [], 'no landlord or tenant payment email for the flagged payment');
  }

  {
    const target = payment({ id: 'p-race', amount: 10, status: 'pending', provider_transaction_id: 'ref-race' });
    const db = makeDb([target], 100, true);
    sentEmails.length = 0;
    stubPaystack(1000, 'ref-race');
    const outcome = await reconcilePayment(db as any, target as any);
    assertEqual([outcome, target.status], ['flagged', 'pending'], 'a database trigger rejection is handled as a flag, not a crash');
    assertEqual(String(target.flag_reason).startsWith('duplicate_paid_month: blocked by the database check.'), true, 'trigger rejection flag uses duplicate_paid_month');
  }

  {
    const target = payment({ amount: 100 });
    const db = makeDb([target], null);
    stubPaystack(10000, 'ref-new');
    const outcome = await reconcilePayment(db as any, target as any);
    assertEqual(outcome, 'paid', 'a payment with no room record is not blocked by the guard');
  }

  globalThis.fetch = originalFetch;
  if (failures > 0) {
    console.error(`${failures} test(s) failed`);
    process.exit(1);
  }
}

run();
