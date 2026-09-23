// Pure planning for the on-phone rent reminders (notifications.ts does the
// actual scheduling) - no React Native imports, so it runs under plain
// `node` in rentReminders.test.ts.
//
// Replaces a placeholder that scheduled every tenant for GH₵800 due "7 days
// from whenever they opened the dashboard".
//
// The app has no per-tenant due day: rent is owed per calendar month, and
// rentBalance.ts only counts a month as overdue once it has ended. So for
// reminders a month's rent is due on its last day, which keeps the
// notifications consistent with what the dashboard shows.

export type PlannedReminder = { date: Date; title: string; body: string };

const REMINDER_HOUR = 9;

// Days relative to the due date.
const SCHEDULE: { offsetDays: number; title: string; text: (amount: string) => string }[] = [
  { offsetDays: -7, title: 'Rent Reminder', text: (a) => `your rent of ${a} is due in 7 days` },
  { offsetDays: -3, title: 'Rent Reminder', text: (a) => `your rent of ${a} is due in 3 days` },
  { offsetDays: -1, title: 'Rent Due Tomorrow', text: (a) => `your rent of ${a} is due tomorrow` },
  { offsetDays: 0, title: 'Rent Due Today', text: (a) => `your rent of ${a} is due today` },
  { offsetDays: 2, title: 'Rent Overdue', text: (a) => `your rent of ${a} is 2 days overdue` },
  { offsetDays: 4, title: 'Rent Overdue', text: (a) => `your rent of ${a} is 4 days overdue` },
];

const lastDayOfMonth = (year: number, month: number) => new Date(year, month + 1, 0);

const formatAmount = (amount: number) => `GH₵${Math.round(amount * 100) / 100}`;

// Plans this month's reminders for whatever is still unpaid, plus next
// month's for the full rent, so reminders keep coming even if the tenant
// doesn't open the app for a while. The app re-plans (replacing all
// scheduled reminders) whenever the tenant's balance changes.
export function planRentReminders(params: {
  now: Date;
  monthlyRent: number;
  paidThisMonth: number;
  tenantName: string;
}): PlannedReminder[] {
  const { now, monthlyRent, paidThisMonth, tenantName } = params;
  if (!(monthlyRent > 0)) return [];

  const months = [
    { due: lastDayOfMonth(now.getFullYear(), now.getMonth()), amount: Math.max(0, monthlyRent - paidThisMonth) },
    { due: lastDayOfMonth(now.getFullYear(), now.getMonth() + 1), amount: monthlyRent },
  ];

  const reminders: PlannedReminder[] = [];
  for (const { due, amount } of months) {
    if (amount <= 0) continue;
    for (const step of SCHEDULE) {
      const date = new Date(due.getFullYear(), due.getMonth(), due.getDate() + step.offsetDays, REMINDER_HOUR);
      if (date <= now) continue;
      reminders.push({ date, title: step.title, body: `Hi ${tenantName}, ${step.text(formatAmount(amount))}` });
    }
  }
  return reminders;
}
