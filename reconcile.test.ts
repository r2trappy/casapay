import {
  accraDayWindow,
  chooseReconcileDate,
  expectedPlatformSharePesewas,
  findIssues,
  previousAccraDay,
  reconcileEmail,
  reconcileFailureEmail,
  referencesToLookUp,
  type DbPayment,
  type Issue,
  type PaystackTransaction,
  type ReferenceLookup,
} from './supabase/functions/_shared/reconcile.ts';

let failures = 0;
function assertEqual(actual: unknown, expected: unknown, label: string) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    failures++;
    console.error(`FAIL: ${label}\n  expected: ${e}\n  actual:   ${a}`);
  } else {
    console.log(`ok - ${label}`);
  }
}

const NOW = new Date('2026-12-20T06:00:00Z');
const FEE = 1.5;

const tx = (reference: string, overrides: Partial<PaystackTransaction> = {}): PaystackTransaction => ({
  reference,
  status: 'success',
  amount: 1000,
  currency: 'GHS',
  paid_at: '2026-12-19T10:00:00Z',
  created_at: '2026-12-19T09:59:00Z',
  ...overrides,
});

const pay = (id: string, overrides: Partial<DbPayment> = {}): DbPayment => ({
  id,
  room_id: 'room-1',
  amount: 10,
  status: 'paid',
  paid_for_month: '2026-12-01',
  provider_transaction_id: `ref-${id}`,
  created_at: '2026-12-19T09:59:00Z',
  paid_at: '2026-12-19T10:00:00Z',
  flagged_at: null,
  flag_reason: null,
  platform_share: 0.15,
  ...overrides,
});

const run = (params: {
  paystack?: PaystackTransaction[];
  payments?: DbPayment[];
  monthPayments?: DbPayment[];
  rents?: Record<string, number | string | null>;
  lookups?: Record<string, ReferenceLookup>;
  fee?: number | null;
  now?: Date;
}): Issue[] =>
  findIssues({
    paystack: params.paystack ?? [],
    payments: params.payments ?? [],
    monthPayments: params.monthPayments ?? [],
    rents: new Map(Object.entries(params.rents ?? { 'room-1': 500 })),
    lookups: new Map(Object.entries(params.lookups ?? {})),
    platformFeePercent: params.fee === undefined ? FEE : params.fee,
    now: params.now ?? NOW,
  });

const types = (issues: Issue[]) => issues.map((i) => i.type);

assertEqual(
  run({ paystack: [tx('ref-1'), tx('ref-x', { status: 'failed' })], payments: [pay('1')] }),
  [],
  'all matched: one success that is paid in our table, one failed transaction ignored',
);

assertEqual(
  types(run({ paystack: [tx('ref-stranger')] })),
  ['paid_at_paystack_missing_in_db'],
  'paid at Paystack, no payments row with that reference',
);

const notPaid = run({ paystack: [tx('ref-1')], payments: [pay('1', { status: 'failed' })] });
assertEqual(types(notPaid), ['paid_at_paystack_not_paid_in_db'], 'paid at Paystack, our row is failed');
assertEqual(notPaid[0].lines.includes('Flagged: no'), true, 'not-paid issue says the row is not flagged');

const flagged = run({
  paystack: [tx('ref-1')],
  payments: [
    pay('1', {
      status: 'pending',
      created_at: '2026-12-19T08:00:00Z',
      flagged_at: '2026-12-19T10:01:00Z',
      flag_reason: 'duplicate_paid_month: rent GHS 500.00',
    }),
  ],
});
assertEqual(types(flagged), ['paid_at_paystack_not_paid_in_db'], 'paid at Paystack, our row is flagged');
assertEqual(
  flagged[0].lines.includes('Flagged: yes, reason: duplicate_paid_month: rent GHS 500.00'),
  true,
  'not-paid issue names the flag reason',
);

assertEqual(
  run({ paystack: [tx('ref-1')], payments: [pay('1', { status: 'pending', created_at: '2026-12-20T05:31:00Z' })] }),
  [],
  'pending payment younger than 30 minutes is ignored',
);
assertEqual(
  types(run({ paystack: [tx('ref-1')], payments: [pay('1', { status: 'pending', created_at: '2026-12-20T05:30:00Z' })] })),
  ['paid_at_paystack_not_paid_in_db'],
  'pending payment exactly 30 minutes old is reported',
);
assertEqual(
  types(
    run({
      paystack: [tx('ref-1')],
      payments: [
        pay('1', {
          status: 'pending',
          created_at: '2026-12-20T05:50:00Z',
          flagged_at: '2026-12-20T05:51:00Z',
          flag_reason: 'Amount mismatch',
        }),
      ],
    }),
  ),
  ['paid_at_paystack_not_paid_in_db'],
  'a young pending payment that is already flagged is still reported',
);

assertEqual(
  referencesToLookUp(
    [tx('ref-1'), tx('ref-2', { status: 'failed' })],
    [pay('1'), pay('2'), pay('3'), pay('4', { status: 'failed' }), pay('5', { provider_transaction_id: null })],
  ),
  ['ref-2', 'ref-3'],
  'only paid rows with a reference and no Paystack success in the list are looked up',
);

const notSuccess = run({
  paystack: [tx('ref-2', { status: 'failed' })],
  payments: [pay('2'), pay('3')],
  lookups: { 'ref-2': { kind: 'found', status: 'reversed', amount: 1000, currency: 'GHS' }, 'ref-3': { kind: 'not_found' } },
});
assertEqual(
  types(notSuccess),
  ['paid_in_db_not_success_at_paystack', 'paid_in_db_not_success_at_paystack'],
  'paid in our table, reversed or unknown at Paystack',
);
assertEqual(
  notSuccess.map((i) => i.lines[1]),
  ['Paystack status: reversed', 'Paystack status: reference not found'],
  'the Paystack status is shown',
);

assertEqual(
  run({
    payments: [pay('9', { paid_at: '2026-12-19T10:00:00Z' })],
    lookups: { 'ref-9': { kind: 'found', status: 'success', amount: 1000, currency: 'GHS' } },
  }),
  [],
  'paid row outside the Paystack list window that Verify confirms is fine',
);

assertEqual(
  types(run({ payments: [pay('9')], lookups: { 'ref-9': { kind: 'error', message: 'No response from api.paystack.co' } } })),
  ['could_not_check_at_paystack'],
  'a failed Verify lookup is reported, not treated as a mismatch',
);
assertEqual(types(run({ payments: [pay('9')] })), ['could_not_check_at_paystack'], 'a paid row past the lookup limit is reported');

assertEqual(
  run({ payments: [pay('cash', { provider_transaction_id: null, platform_share: null })] }),
  [],
  'a payment logged by hand without a reference is not checked against Paystack',
);

assertEqual(
  types(run({ paystack: [tx('ref-1', { amount: 1001 })], payments: [pay('1')] })),
  ['amount_mismatch'],
  'amount mismatch from the list',
);
assertEqual(
  types(run({ payments: [pay('1')], lookups: { 'ref-1': { kind: 'found', status: 'success', amount: 999, currency: 'GHS' } } })),
  ['amount_mismatch'],
  'amount mismatch from a Verify lookup',
);
assertEqual(types(run({ paystack: [tx('ref-1', { currency: 'USD' })], payments: [pay('1')] })), ['currency_mismatch'], 'currency mismatch');
assertEqual(
  types(run({ paystack: [tx('ref-1', { currency: null })], payments: [pay('1')] })),
  ['currency_mismatch'],
  'missing currency counts as a mismatch',
);

assertEqual(
  run({ paystack: [tx('ref-1', { amount: 1999 })], payments: [pay('1', { amount: 19.99, platform_share: 0.3 })] }),
  [],
  'GHS 19.99 matches 1999 pesewas exactly',
);
assertEqual(
  run({ paystack: [tx('ref-1', { amount: 1999 })], payments: [pay('1', { amount: '19.99', platform_share: '0.30' })] }),
  [],
  'amounts stored as strings compare the same',
);

assertEqual(expectedPlatformSharePesewas(1000, 1.5), 15, 'expected platform share on GHS 10 at 1.5%');
assertEqual(expectedPlatformSharePesewas(1999, 1.5), 30, 'expected platform share rounds to the nearest pesewa');
assertEqual(
  run({ paystack: [tx('ref-1')], payments: [pay('1', { platform_share: 0.16 })] }),
  [],
  'platform share one pesewa off is allowed',
);
assertEqual(
  run({ paystack: [tx('ref-1')], payments: [pay('1', { platform_share: 0.14 })] }),
  [],
  'platform share one pesewa under is allowed',
);
assertEqual(
  types(run({ paystack: [tx('ref-1')], payments: [pay('1', { platform_share: 0.17 })] })),
  ['unexpected_platform_share'],
  'platform share two pesewas off is reported',
);
assertEqual(
  run({ paystack: [tx('ref-1')], payments: [pay('1', { platform_share: null })] }),
  [],
  'no platform share recorded: nothing to compare',
);
assertEqual(
  run({ paystack: [tx('ref-1')], payments: [pay('1', { platform_share: 9 })], fee: null }),
  [],
  'platform check skipped when the fee setting is unusable',
);

const overRent = run({
  paystack: [tx('ref-1')],
  payments: [pay('1')],
  monthPayments: [
    pay('0', { amount: 495, provider_transaction_id: 'ref-0', platform_share: null }),
    pay('cash', { amount: 5, provider_transaction_id: null, platform_share: null }),
    pay('dup', {
      status: 'pending',
      amount: 10,
      flagged_at: '2026-12-19T10:01:00Z',
      flag_reason: 'duplicate_paid_month: rent GHS 500.00, already paid GHS 500.00',
    }),
  ],
});
assertEqual(types(overRent), ['month_over_rent'], 'month paid over the rent');
assertEqual(
  overRent[0].lines.filter((l) => /^(Rent|Paid total|Over by):/.test(l)),
  ['Rent: GHS 500.00', 'Paid total: GHS 510.00', 'Over by: GHS 10.00'],
  'month over rent shows rent, total and excess',
);
assertEqual(
  overRent[0].lines.some((l) => l.startsWith('Flagged payment dup (not counted): duplicate_paid_month')),
  true,
  'month over rent names a flagged duplicate as the cause',
);
assertEqual(
  overRent[0].lines.some((l) => l.includes('logged by hand, no Paystack reference')),
  true,
  'month over rent shows payments logged by hand',
);
assertEqual(
  reconcileEmail({
    window: accraDayWindow('2026-12-19'),
    paystackCount: 1,
    paystackSuccessCount: 1,
    dbCount: 1,
    issues: overRent,
    truncated: false,
    platformCheckSkipped: false,
  }).text.includes('What to do: a payment logged by hand is part of this.'),
  true,
  'month over rent with a hand-logged payment asks the landlord to correct it',
);
assertEqual(
  run({
    paystack: [tx('ref-1', { amount: 1001 })],
    payments: [pay('1', { amount: 10.01 })],
    monthPayments: [pay('0', { amount: 490, platform_share: null })],
  })
    .filter((i) => i.type === 'month_over_rent')
    .map((i) => i.lines.find((l) => l.startsWith('Over by:'))),
  ['Over by: GHS 0.01'],
  'one pesewa over the rent is reported',
);
assertEqual(
  run({ paystack: [tx('ref-1')], payments: [pay('1')], monthPayments: [pay('0', { amount: 490, platform_share: null })] }),
  [],
  'paid exactly the rent is not over',
);
assertEqual(
  run({
    payments: [pay('1', { room_id: 'room-9' })],
    rents: {},
    lookups: { 'ref-1': { kind: 'found', status: 'success', amount: 1000, currency: 'GHS' } },
  }),
  [],
  'no known rent: month not judged',
);

assertEqual(
  types(
    run({
      paystack: [tx('ref-stranger'), tx('ref-1', { amount: 2000 }), tx('ref-2')],
      payments: [pay('1'), pay('2', { status: 'failed' })],
    }),
  ),
  ['paid_at_paystack_missing_in_db', 'paid_at_paystack_not_paid_in_db', 'amount_mismatch'],
  'issues come back in a fixed order',
);

assertEqual(
  accraDayWindow('2026-12-19'),
  { date: '2026-12-19', from: '2026-12-19T00:00:00.000Z', to: '2026-12-20T00:00:00.000Z' },
  'window is one Accra day',
);
assertEqual(accraDayWindow('2026-12-31').to, '2027-01-01T00:00:00.000Z', 'window crosses the year end');
assertEqual(accraDayWindow('2028-02-28').to, '2028-02-29T00:00:00.000Z', 'window respects leap years');
assertEqual(previousAccraDay(new Date('2027-01-01T06:00:00Z')), '2026-12-31', 'previous day across the year end');
assertEqual(previousAccraDay(new Date('2026-12-20T00:00:00Z')), '2026-12-19', 'previous day just after Accra midnight');

assertEqual(chooseReconcileDate(undefined, NOW), { ok: true, date: '2026-12-19' }, 'no date: yesterday in Accra');
assertEqual(chooseReconcileDate('2026-12-01', NOW), { ok: true, date: '2026-12-01' }, 'a past date is accepted');
for (const bad of [
  '2026-12-20',
  '2026-12-25',
  '2026-02-30',
  '2026-13-01',
  '2026-1-05',
  '19-12-2026',
  '2026-12-19T00:00:00Z',
  ' 2026-12-19',
  20261219,
]) {
  assertEqual(chooseReconcileDate(bad, NOW).ok, false, `rejects ${JSON.stringify(bad)}`);
}

const window = accraDayWindow('2026-12-19');
const allMatched = reconcileEmail({
  window,
  paystackCount: 2,
  paystackSuccessCount: 1,
  dbCount: 1,
  issues: [],
  truncated: false,
  platformCheckSkipped: false,
});
assertEqual(allMatched.subject, 'CasaRentPay reconciliation 2026-12-19: all matched', 'all-matched subject');
assertEqual(
  allMatched.text.split('\n').slice(0, 8),
  [
    'Reconciliation for 2026-12-19 (Accra)',
    'From 2026-12-19T00:00:00.000Z to 2026-12-20T00:00:00.000Z',
    '',
    'Paystack transactions: 2',
    'Paystack successes: 1',
    'Our payments checked: 1',
    'Issues: 0',
    '',
  ],
  'email leads with the counts',
);
assertEqual(allMatched.text.includes('Everything matched. No action needed.'), true, 'all-matched email says so');

const withIssues = reconcileEmail({
  window,
  paystackCount: 1,
  paystackSuccessCount: 1,
  dbCount: 1,
  issues: [...flagged, ...overRent],
  truncated: true,
  platformCheckSkipped: true,
});
assertEqual(withIssues.subject, 'CasaRentPay reconciliation 2026-12-19: 2 issues', 'issue count in the subject');
assertEqual(withIssues.text.includes('Warning: Paystack returned more transactions than one run reads.'), true, 'truncation is reported');
assertEqual(withIssues.text.includes('Warning: PLATFORM_FEE_PERCENT is missing or invalid'), true, 'skipped platform check is reported');
assertEqual(
  withIssues.text.includes('What to do: the month was already paid, so refund this payment (docs/refunds-and-disputes.md)'),
  true,
  'flagged duplicate points at the refund runbook',
);
assertEqual(
  withIssues.text.includes('1. Paid at Paystack, not marked paid in our database\nPayment id: 1\nReference: ref-1'),
  true,
  'one stacked block per issue',
);
assertEqual(/[\t|]/.test(withIssues.text), false, 'no tables in the email');

const failed = reconcileFailureEmail('2026-12-19', 'Paystack could not be reached: HTTP 503');
assertEqual(failed.subject, 'CasaRentPay reconciliation 2026-12-19: FAILED', 'failure subject');
assertEqual(failed.text.includes('Reason: Paystack could not be reached: HTTP 503'), true, 'failure email gives the reason');

if (failures) {
  console.error(`\n${failures} failure(s)`);
  process.exit(1);
}
