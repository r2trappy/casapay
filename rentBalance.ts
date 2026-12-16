// Pure rent-balance math shared by the tenant dashboard, the payment screen,
// and the landlord's per-room view — kept free of React/React Native imports
// so it can run standalone under plain `node` (see rentBalance.test.ts).
//
// paid_for_month is stored/queried everywhere as 'YYYY-MM-01', tagged with
// whatever calendar month it was in when the payment was made — a payment
// is never retroactively reassigned to an earlier unpaid month.

export type PaymentLike = { amount: number; paid_for_month: string };

export const HISTORY_MONTHS_LOOKBACK = 6;

const accraYearMonth = (at: Date): { year: number; month: number } => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Accra', year: 'numeric', month: '2-digit' }).formatToParts(at);
  return {
    year: Number(parts.find(p => p.type === 'year')!.value),
    month: Number(parts.find(p => p.type === 'month')!.value),
  };
};

export const getCurrentMonthStart = (): string => {
  const { year, month } = accraYearMonth(new Date());
  return `${year}-${String(month).padStart(2, '0')}-01`;
};

// Last n calendar months as 'YYYY-MM-01' strings, most recent first.
export const getMonthsBack = (n: number): string[] => {
  const out: string[] = [];
  const { year, month } = accraYearMonth(new Date());
  for (let i = 0; i < n; i++) {
    const d = new Date(Date.UTC(year, month - 1 - i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`);
  }
  return out;
};

const monthStartOf = (dateStr: string): string => {
  const { year, month } = accraYearMonth(new Date(dateStr));
  return `${year}-${String(month).padStart(2, '0')}-01`;
};

export function sumsByMonth(payments: PaymentLike[]): Map<string, number> {
  const sums = new Map<string, number>();
  for (const p of payments) sums.set(p.paid_for_month, (sums.get(p.paid_for_month) ?? 0) + p.amount);
  return sums;
}

// A month only counts as "paid" once the sum of paid amounts for it reaches
// the rent — a single partial payment shouldn't mark the whole month clear.
export function paidMonthsAtOrAboveRent(payments: PaymentLike[], rentAmount: number): Set<string> {
  const result = new Set<string>();
  sumsByMonth(payments).forEach((amt, month) => { if (amt >= rentAmount) result.add(month); });
  return result;
}

// Counts consecutive unpaid months working backward from the current month,
// stopping at the first paid month or once we reach a month before the
// tenant was assigned their room (rent can't be "overdue" for months before
// they had a room, regardless of how old their account is).
export const computeOverdueMonths = (paidMonths: Set<string>, dueSince: string | null | undefined): number => {
  if (!dueSince) return 0;
  const dueSinceMonth = monthStartOf(dueSince);
  let overdue = 0;
  for (const month of getMonthsBack(HISTORY_MONTHS_LOOKBACK)) {
    if (month < dueSinceMonth) break;
    if (paidMonths.has(month)) break;
    overdue++;
  }
  return overdue;
};

export type MonthOwed = { month: string; rentAmount: number; amountPaid: number; remaining: number };
export type OwedBreakdown = { total: number; months: MonthOwed[] };

// Total still owed across the tenant's current unpaid streak, with a
// per-month breakdown — walks backward from the current month the same way
// computeOverdueMonths does (stopping at the first month whose payments
// reached full rent, since that and everything older is considered
// settled), but nets out partial payments already made in each month
// instead of treating the whole month as unpaid.
//
// This is what fixes the "GH₵20 payment made in August looks invisible in
// September" bug: computeOverdueMonths correctly keeps August "overdue"
// once the calendar rolls over (since 20 < rent), but nothing previously
// summed up how much of that month's rent was actually still outstanding —
// the dashboard just showed the full rent amount as if nothing was paid.
export function computeTotalOwed(
  payments: PaymentLike[],
  rentAmount: number,
  dueSince: string | null | undefined,
): OwedBreakdown {
  if (!dueSince || rentAmount <= 0) return { total: 0, months: [] };
  const sums = sumsByMonth(payments);
  const dueSinceMonth = monthStartOf(dueSince);
  const months: MonthOwed[] = [];
  let total = 0;
  for (const month of getMonthsBack(HISTORY_MONTHS_LOOKBACK)) {
    if (month < dueSinceMonth) break;
    const amountPaid = sums.get(month) ?? 0;
    if (amountPaid >= rentAmount) break;
    const remaining = rentAmount - amountPaid;
    months.push({ month, rentAmount, amountPaid, remaining });
    total += remaining;
  }
  months.reverse(); // oldest owed month first, for display
  return { total, months };
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

// 'YYYY-MM-01' -> 'August'
export const formatMonthLabel = (month: string): string => {
  const idx = parseInt(month.slice(5, 7), 10) - 1;
  return MONTH_NAMES[idx] ?? month.slice(0, 7);
};
