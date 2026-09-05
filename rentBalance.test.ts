// Lightweight regression script for the rent-balance math — no test
// framework in this repo, so this just asserts and exits non-zero on
// failure. Run with `node rentBalance.test.ts` (Node 24 runs .ts directly).
//
// Numbers below are Ewura's and Ama Owusu's real Supabase records as of
// 2026-09-05 (queried live during the bug investigation), locking in the
// fix for "partial payment made in a now-past month looks invisible once
// the calendar rolls over."

import { computeTotalOwed, computeOverdueMonths, paidMonthsAtOrAboveRent } from './rentBalance.ts';
import type { PaymentLike } from './rentBalance.ts';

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

// Freeze "now" at 2026-09-05, matching when this bug was diagnosed, so the
// assertions don't drift as real time passes.
const RealDate = Date;
class FixedDate extends RealDate {
  constructor(...args: unknown[]) {
    if (args.length === 0) {
      super(2026, 8, 5); // month is 0-indexed: September
    } else {
      // @ts-expect-error - forwarding varargs to the real Date constructor
      super(...args);
    }
  }
  static now() { return new FixedDate().getTime(); }
}
// @ts-expect-error - test-only global override
global.Date = FixedDate;

// --- Ewura: rent 1000, one GH₵20 payment for August, room assigned in August ---
{
  const payments: PaymentLike[] = [{ amount: 20, paid_for_month: '2026-08-01' }];
  const rentAmount = 1000;
  const dueSince = '2026-08-29T15:27:38.498654+00:00';

  const breakdown = computeTotalOwed(payments, rentAmount, dueSince);
  assertEqual(breakdown.total, 1980, 'Ewura: total owed is GH₵1980');
  assertEqual(
    breakdown.months,
    [
      { month: '2026-08-01', rentAmount: 1000, amountPaid: 20, remaining: 980 },
      { month: '2026-09-01', rentAmount: 1000, amountPaid: 0, remaining: 1000 },
    ],
    'Ewura: per-month breakdown (August then September)',
  );

  const paidMonths = paidMonthsAtOrAboveRent(payments, rentAmount);
  assertEqual(computeOverdueMonths(paidMonths, dueSince), 2, 'Ewura: overdue by 2 months (unchanged by this fix)');
}

// --- Ama Owusu: rent 800, one GH₵5 payment for August, room assigned in July ---
{
  const payments: PaymentLike[] = [{ amount: 5, paid_for_month: '2026-08-01' }];
  const rentAmount = 800;
  const dueSince = '2026-07-03T20:54:03.601223+00:00';

  const breakdown = computeTotalOwed(payments, rentAmount, dueSince);
  assertEqual(breakdown.total, 2395, 'Ama: total owed is GH₵2395 (July unpaid + August partial + September unpaid)');
  assertEqual(
    breakdown.months,
    [
      { month: '2026-07-01', rentAmount: 800, amountPaid: 0, remaining: 800 },
      { month: '2026-08-01', rentAmount: 800, amountPaid: 5, remaining: 795 },
      { month: '2026-09-01', rentAmount: 800, amountPaid: 0, remaining: 800 },
    ],
    'Ama: per-month breakdown (July, August, September)',
  );
}

// --- Chris: rent 800, paid in full for August, room assigned in August ---
// Regression check: a fully-paid past month must not still show as owed.
{
  const payments: PaymentLike[] = [{ amount: 800, paid_for_month: '2026-08-01' }];
  const rentAmount = 800;
  const dueSince = '2026-08-23T18:43:07.478936+00:00';

  const breakdown = computeTotalOwed(payments, rentAmount, dueSince);
  // September (current month) is unpaid, but August was paid in full, so
  // the walk stops there - only September is owed.
  assertEqual(breakdown.total, 800, 'Chris: only the current month (September) is owed');
  assertEqual(
    breakdown.months,
    [{ month: '2026-09-01', rentAmount: 800, amountPaid: 0, remaining: 800 }],
    'Chris: per-month breakdown is just September',
  );
}

// --- yemzy: rent 800, GH₵15 paid for September (the current month), room assigned in September ---
{
  const payments: PaymentLike[] = [{ amount: 15, paid_for_month: '2026-09-01' }];
  const rentAmount = 800;
  const dueSince = '2026-09-01T18:30:35.493Z';

  const breakdown = computeTotalOwed(payments, rentAmount, dueSince);
  assertEqual(breakdown.total, 785, 'yemzy: GH₵785 owed for September (800 - 15 already paid)');
  assertEqual(
    breakdown.months,
    [{ month: '2026-09-01', rentAmount: 800, amountPaid: 15, remaining: 785 }],
    'yemzy: per-month breakdown is just September, with the partial payment credited',
  );
}

// --- Fully paid: no months owed at all ---
{
  const payments: PaymentLike[] = [{ amount: 1000, paid_for_month: '2026-09-01' }];
  const breakdown = computeTotalOwed(payments, 1000, '2026-08-01T00:00:00Z');
  assertEqual(breakdown, { total: 0, months: [] }, 'Fully paid current month: nothing owed');
}

global.Date = RealDate;

if (failures > 0) {
  console.error(`\n${failures} assertion(s) failed.`);
  process.exit(1);
}
console.log('\nAll rent-balance assertions passed.');
