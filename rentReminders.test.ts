// Regression script for rentReminders.ts, same style as rentBalance.test.ts
// (no test framework - asserts and exits non-zero on failure). Run with
// `node rentReminders.test.ts`.

import { planRentReminders } from './rentReminders.ts';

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

const fmt = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${d.getHours()}h`;
const summarize = (rs: ReturnType<typeof planRentReminders>) => rs.map((r) => `${fmt(r.date)} ${r.body}`);

// Early in the month, nothing paid: all of this month's reminders (due Sep
// 30) plus next month's (due Oct 31), overdue ones spilling into the
// following month.
assertEqual(
  summarize(planRentReminders({ now: new Date(2026, 8, 5, 12), monthlyRent: 500, paidThisMonth: 0, tenantName: 'Ama' })),
  [
    '2026-09-23 9h Hi Ama, your rent of GH₵500 is due in 7 days',
    '2026-09-27 9h Hi Ama, your rent of GH₵500 is due in 3 days',
    '2026-09-29 9h Hi Ama, your rent of GH₵500 is due tomorrow',
    '2026-09-30 9h Hi Ama, your rent of GH₵500 is due today',
    '2026-10-02 9h Hi Ama, your rent of GH₵500 is 2 days overdue',
    '2026-10-04 9h Hi Ama, your rent of GH₵500 is 4 days overdue',
    '2026-10-24 9h Hi Ama, your rent of GH₵500 is due in 7 days',
    '2026-10-28 9h Hi Ama, your rent of GH₵500 is due in 3 days',
    '2026-10-30 9h Hi Ama, your rent of GH₵500 is due tomorrow',
    '2026-10-31 9h Hi Ama, your rent of GH₵500 is due today',
    '2026-11-02 9h Hi Ama, your rent of GH₵500 is 2 days overdue',
    '2026-11-04 9h Hi Ama, your rent of GH₵500 is 4 days overdue',
  ],
  'unpaid month: this month and next month, full rent',
);

// Partially paid: this month's reminders show only what's left.
assertEqual(
  planRentReminders({ now: new Date(2026, 8, 5, 12), monthlyRent: 500, paidThisMonth: 120, tenantName: 'Ama' })[0].body,
  'Hi Ama, your rent of GH₵380 is due in 7 days',
  'partial payment: reminder shows remaining amount',
);

// Fully paid this month: only next month's reminders.
assertEqual(
  planRentReminders({ now: new Date(2026, 8, 5, 12), monthlyRent: 500, paidThisMonth: 500, tenantName: 'Ama' }).map((r) => fmt(r.date))[0],
  '2026-10-24 9h',
  'paid month: first reminder is for next month',
);

// Past reminder times are skipped: on the due day after 9am, today's has passed.
assertEqual(
  summarize(planRentReminders({ now: new Date(2026, 8, 30, 10), monthlyRent: 500, paidThisMonth: 0, tenantName: 'Ama' })).slice(0, 2),
  ['2026-10-02 9h Hi Ama, your rent of GH₵500 is 2 days overdue', '2026-10-04 9h Hi Ama, your rent of GH₵500 is 4 days overdue'],
  'reminders already in the past are skipped',
);

// February (short month) due date.
assertEqual(
  planRentReminders({ now: new Date(2027, 1, 1, 12), monthlyRent: 300, paidThisMonth: 0, tenantName: 'Kofi' })
    .filter((r) => r.title === 'Rent Due Today')
    .map((r) => fmt(r.date)),
  ['2027-02-28 9h', '2027-03-31 9h'],
  'due on the last day of each month, including February',
);

assertEqual(
  planRentReminders({ now: new Date(2026, 8, 5), monthlyRent: 0, paidThisMonth: 0, tenantName: 'Ama' }),
  [],
  'no rent amount: nothing scheduled',
);

if (failures) {
  console.error(`\n${failures} failure(s)`);
  process.exit(1);
}
