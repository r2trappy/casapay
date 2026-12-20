import { toPesewas } from './monthGuard.ts';

export type ReminderKind = 'due_in_7' | 'due_in_3' | 'due_tomorrow' | 'due_today' | 'overdue_2' | 'overdue_4';

export type CalendarDay = { year: number; month: number; day: number };

export type ReminderOccasion = { kind: ReminderKind; month: string; dueDate: CalendarDay };

export type ReminderEmail = { to: string; subject: string; text: string };

const APP_URL = 'https://casarentpay.app';

const DUE_SOON: Record<number, ReminderKind> = { 7: 'due_in_7', 3: 'due_in_3', 1: 'due_tomorrow', 0: 'due_today' };
const OVERDUE: Record<number, ReminderKind> = { 2: 'overdue_2', 4: 'overdue_4' };

const ACCRA_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Accra', year: 'numeric', month: '2-digit', day: '2-digit' });

export function accraDay(at: Date): CalendarDay {
  const parts = ACCRA_DAY.formatToParts(at);
  const part = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  return { year: part('year'), month: part('month'), day: part('day') };
}

const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

const monthStart = (year: number, month: number) => `${year}-${String(month).padStart(2, '0')}-01`;

export function reminderOccasion(at: Date): ReminderOccasion | null {
  const today = accraDay(at);
  const lastDay = daysInMonth(today.year, today.month);
  const dueSoon = DUE_SOON[lastDay - today.day];
  if (dueSoon) {
    return { kind: dueSoon, month: monthStart(today.year, today.month), dueDate: { ...today, day: lastDay } };
  }
  const overdue = OVERDUE[today.day];
  if (overdue) {
    const year = today.month === 1 ? today.year - 1 : today.year;
    const month = today.month === 1 ? 12 : today.month - 1;
    return { kind: overdue, month: monthStart(year, month), dueDate: { year, month, day: daysInMonth(year, month) } };
  }
  return null;
}

const monthName = (d: CalendarDay) =>
  new Intl.DateTimeFormat('en-GB', { month: 'long', timeZone: 'UTC' }).format(Date.UTC(d.year, d.month - 1, 1));

const longDate = (d: CalendarDay) => `${d.day} ${monthName(d)} ${d.year}`;

const cedis = (pesewas: number) => `GH₵${pesewas / 100}`;

export function maskEmail(address: string): string {
  const at = address.lastIndexOf('@');
  if (at < 1) return '***';
  return `${address[0]}***${address.slice(at)}`;
}

export function accraMonthOf(isoTimestamp: string): string {
  const d = accraDay(new Date(isoTimestamp));
  return monthStart(d.year, d.month);
}

export function planReminderEmail(params: {
  occasion: ReminderOccasion;
  email: string | null | undefined;
  firstName: string | null | undefined;
  rentAmount: unknown;
  paidPesewas: number;
  roomLabel: string;
  propertyName: string;
  roomAssignedAt: string | null | undefined;
}): ReminderEmail | null {
  const { occasion } = params;
  const to = params.email?.trim();
  if (!to || !to.includes('@')) return null;
  if (!params.roomAssignedAt || accraMonthOf(params.roomAssignedAt) > occasion.month) return null;
  const rentPesewas = toPesewas(params.rentAmount);
  if (!(rentPesewas > 0)) return null;
  const remaining = rentPesewas - params.paidPesewas;
  if (remaining <= 0) return null;

  const amount = cedis(remaining);
  const forMonth = monthName(occasion.dueDate);
  const due = longDate(occasion.dueDate);
  const place = `${params.roomLabel} at ${params.propertyName}`;
  const when: Record<ReminderKind, { subject: string; line: string }> = {
    due_in_7: { subject: `Your rent of ${amount} is due in 7 days`, line: `is due in 7 days, on ${due}.` },
    due_in_3: { subject: `Your rent of ${amount} is due in 3 days`, line: `is due in 3 days, on ${due}.` },
    due_tomorrow: { subject: `Your rent of ${amount} is due tomorrow`, line: `is due tomorrow, ${due}.` },
    due_today: { subject: `Your rent of ${amount} is due today`, line: `is due today, ${due}.` },
    overdue_2: { subject: `Your ${forMonth} rent of ${amount} is overdue`, line: `was due on ${due} and is now 2 days overdue.` },
    overdue_4: { subject: `Your ${forMonth} rent of ${amount} is overdue`, line: `was due on ${due} and is now 4 days overdue.` },
  };
  const { subject, line } = when[occasion.kind];

  const name = params.firstName?.trim();
  const greeting = name && name !== 'New User' ? `Hello ${name},` : 'Hello,';
  const partial =
    params.paidPesewas > 0
      ? `\n\nYou have already paid ${cedis(params.paidPesewas)} of ${cedis(rentPesewas)} for ${forMonth}.`
      : '';

  const text = `${greeting}\n\nYour ${forMonth} rent of ${amount} for ${place} ${line}${partial}\n\nYou can pay with mobile money in the CasaRentPay app: ${APP_URL}\n\nIf you have just paid, you can ignore this email. It can take a few minutes for a payment to show.\n\nThank you,\nCasaRentPay`;

  return { to, subject, text };
}
