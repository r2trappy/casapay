import { DUPLICATE_PAID_MONTH, formatPesewasAsCedis, toPesewas } from './monthGuard.ts';

export const PENDING_GRACE_MINUTES = 30;
export const PLATFORM_SHARE_TOLERANCE_PESEWAS = 1;
export const PAYSTACK_SUCCESS = 'success';
export const EXPECTED_CURRENCY = 'GHS';

const MINUTE_MS = 60_000;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export type PaystackTransaction = {
  reference: string;
  status: string;
  amount: number;
  currency: string | null;
  paid_at: string | null;
  created_at: string | null;
};

export type DbPayment = {
  id: string | number;
  room_id: string | number | null;
  amount: number | string;
  status: string;
  paid_for_month: string | null;
  provider_transaction_id: string | null;
  created_at: string;
  paid_at: string | null;
  flagged_at: string | null;
  flag_reason: string | null;
  platform_share: number | string | null;
};

export type ReferenceLookup =
  { kind: 'found'; status: string; amount: number; currency: string | null } | { kind: 'not_found' } | { kind: 'error'; message: string };

export type IssueType =
  | 'paid_at_paystack_missing_in_db'
  | 'paid_at_paystack_not_paid_in_db'
  | 'paid_in_db_not_success_at_paystack'
  | 'amount_mismatch'
  | 'currency_mismatch'
  | 'unexpected_platform_share'
  | 'month_over_rent'
  | 'could_not_check_at_paystack';

export type Issue = {
  type: IssueType;
  paymentId: string | null;
  reference: string | null;
  lines: string[];
};

export const ISSUE_ORDER: IssueType[] = [
  'paid_at_paystack_missing_in_db',
  'paid_at_paystack_not_paid_in_db',
  'paid_in_db_not_success_at_paystack',
  'amount_mismatch',
  'currency_mismatch',
  'month_over_rent',
  'unexpected_platform_share',
  'could_not_check_at_paystack',
];

const ACCRA_DATE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Accra',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const ACCRA_OFFSET = new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Accra', timeZoneName: 'longOffset' });

const pad = (n: number) => String(n).padStart(2, '0');

const utcDateString = (ms: number) => {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};

export function accraDateOf(at: Date): string {
  const parts = ACCRA_DATE.formatToParts(at);
  const part = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function accraOffsetMinutes(at: Date): number {
  const name = ACCRA_OFFSET.formatToParts(at).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT';
  const match = name.match(/^GMT([+-])(\d{2}):(\d{2})$/);
  if (!match) return 0;
  const minutes = Number(match[2]) * 60 + Number(match[3]);
  return match[1] === '-' ? -minutes : minutes;
}

function accraMidnightMs(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const utcMidnight = Date.UTC(y, m - 1, d);
  return utcMidnight - accraOffsetMinutes(new Date(utcMidnight)) * MINUTE_MS;
}

export type DayWindow = { date: string; from: string; to: string };

export function accraDayWindow(date: string): DayWindow {
  const [y, m, d] = date.split('-').map(Number);
  const nextDate = utcDateString(Date.UTC(y, m - 1, d + 1));
  return {
    date,
    from: new Date(accraMidnightMs(date)).toISOString(),
    to: new Date(accraMidnightMs(nextDate)).toISOString(),
  };
}

export function previousAccraDay(now: Date): string {
  const [y, m, d] = accraDateOf(now).split('-').map(Number);
  return utcDateString(Date.UTC(y, m - 1, d - 1));
}

export type DateChoice = { ok: true; date: string } | { ok: false; error: string };

export function chooseReconcileDate(input: unknown, now: Date): DateChoice {
  if (input === undefined || input === null) return { ok: true, date: previousAccraDay(now) };
  if (typeof input !== 'string') return { ok: false, error: 'date must be a string in the form YYYY-MM-DD.' };
  const match = input.match(DATE_PATTERN);
  if (!match) return { ok: false, error: 'date must be in the form YYYY-MM-DD, for example 2026-12-19.' };
  const [, y, m, d] = match.map(Number);
  if (utcDateString(Date.UTC(y, m - 1, d)) !== input) return { ok: false, error: `${input} is not a real calendar date.` };
  if (input >= accraDateOf(now)) return { ok: false, error: `${input} is not a finished day in Accra yet. Choose an earlier date.` };
  return { ok: true, date: input };
}

const cedis = (pesewas: number | null) => (pesewas === null ? 'unknown' : formatPesewasAsCedis(pesewas));

const idOf = (row: DbPayment) => String(row.id);

const isYoungPending = (row: DbPayment, now: Date) =>
  row.status === 'pending' && now.getTime() - new Date(row.created_at).getTime() < PENDING_GRACE_MINUTES * MINUTE_MS;

const flagLine = (row: DbPayment) => (row.flagged_at ? `Flagged: yes, reason: ${row.flag_reason ?? 'none given'}` : 'Flagged: no');

export function expectedPlatformSharePesewas(amountPesewas: number, platformFeePercent: number): number {
  return Math.round((amountPesewas * platformFeePercent) / 100);
}

export function referencesToLookUp(paystack: PaystackTransaction[], payments: DbPayment[]): string[] {
  const successRefs = new Set(paystack.filter((t) => t.status === PAYSTACK_SUCCESS).map((t) => t.reference));
  const refs = payments
    .filter((p) => p.status === 'paid' && p.provider_transaction_id && !successRefs.has(p.provider_transaction_id))
    .map((p) => p.provider_transaction_id as string);
  return [...new Set(refs)];
}

function moneyIssues(row: DbPayment, paystackAmount: number, paystackCurrency: string | null): Issue[] {
  const issues: Issue[] = [];
  const ours = toPesewas(row.amount);
  const reference = row.provider_transaction_id;
  if (paystackCurrency !== EXPECTED_CURRENCY) {
    issues.push({
      type: 'currency_mismatch',
      paymentId: idOf(row),
      reference,
      lines: [`Paystack currency: ${paystackCurrency ?? 'none'}`, `Expected currency: ${EXPECTED_CURRENCY}`, `Our amount: ${cedis(ours)}`],
    });
  }
  if (paystackAmount !== ours) {
    issues.push({
      type: 'amount_mismatch',
      paymentId: idOf(row),
      reference,
      lines: [`Our amount: ${cedis(ours)}`, `Paystack amount: ${cedis(paystackAmount)}`],
    });
  }
  return issues;
}

function paystackSuccessIssues(paystack: PaystackTransaction[], byReference: Map<string, DbPayment>, now: Date): Issue[] {
  const issues: Issue[] = [];
  const seen = new Set<string>();
  for (const tx of paystack) {
    if (tx.status !== PAYSTACK_SUCCESS || seen.has(tx.reference)) continue;
    seen.add(tx.reference);
    const row = byReference.get(tx.reference);
    if (!row) {
      issues.push({
        type: 'paid_at_paystack_missing_in_db',
        paymentId: null,
        reference: tx.reference,
        lines: [`Paystack amount: ${cedis(tx.amount)}`, `Paystack paid at: ${tx.paid_at ?? 'unknown'}`],
      });
      continue;
    }
    if (row.status !== 'paid') {
      if (!row.flagged_at && isYoungPending(row, now)) continue;
      issues.push({
        type: 'paid_at_paystack_not_paid_in_db',
        paymentId: idOf(row),
        reference: tx.reference,
        lines: [
          `Our status: ${row.status}`,
          flagLine(row),
          `Our amount: ${cedis(toPesewas(row.amount))}`,
          `Paystack amount: ${cedis(tx.amount)}`,
        ],
      });
      continue;
    }
    issues.push(...moneyIssues(row, tx.amount, tx.currency));
  }
  return issues;
}

function paidInDbIssues(payments: DbPayment[], successRefs: Set<string>, lookups: Map<string, ReferenceLookup>): Issue[] {
  const issues: Issue[] = [];
  for (const row of payments) {
    const reference = row.provider_transaction_id;
    if (row.status !== 'paid' || !reference || successRefs.has(reference)) continue;
    const lookup = lookups.get(reference);
    const ours = `Our amount: ${cedis(toPesewas(row.amount))}`;
    if (!lookup || lookup.kind === 'error') {
      issues.push({
        type: 'could_not_check_at_paystack',
        paymentId: idOf(row),
        reference,
        lines: [ours, lookup ? `Paystack error: ${lookup.message}` : 'Not looked up: the lookup limit for one run was reached.'],
      });
      continue;
    }
    if (lookup.kind === 'not_found' || lookup.status !== PAYSTACK_SUCCESS) {
      issues.push({
        type: 'paid_in_db_not_success_at_paystack',
        paymentId: idOf(row),
        reference,
        lines: [ours, `Paystack status: ${lookup.kind === 'not_found' ? 'reference not found' : lookup.status}`],
      });
      continue;
    }
    issues.push(...moneyIssues(row, lookup.amount, lookup.currency));
  }
  return issues;
}

function platformShareIssues(payments: DbPayment[], platformFeePercent: number | null): Issue[] {
  if (platformFeePercent === null) return [];
  const issues: Issue[] = [];
  for (const row of payments) {
    if (row.status !== 'paid' || !row.provider_transaction_id || row.platform_share === null || row.platform_share === undefined) continue;
    const amount = toPesewas(row.amount);
    const expected = expectedPlatformSharePesewas(amount, platformFeePercent);
    const recorded = toPesewas(row.platform_share);
    if (Math.abs(recorded - expected) <= PLATFORM_SHARE_TOLERANCE_PESEWAS) continue;
    issues.push({
      type: 'unexpected_platform_share',
      paymentId: idOf(row),
      reference: row.provider_transaction_id,
      lines: [
        `Our amount: ${cedis(amount)}`,
        `Platform share recorded: ${cedis(recorded)}`,
        `Platform share expected at ${platformFeePercent}%: ${cedis(expected)}`,
      ],
    });
  }
  return issues;
}

function monthOverRentIssues(monthPayments: DbPayment[], rents: Map<string, number | string | null>): Issue[] {
  const groups = new Map<string, DbPayment[]>();
  for (const row of monthPayments) {
    if (row.room_id === null || row.room_id === undefined || !row.paid_for_month) continue;
    const key = `${row.room_id}|${row.paid_for_month}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const issues: Issue[] = [];
  for (const [key, rows] of groups) {
    const [roomId, month] = key.split('|');
    const rent = rents.get(roomId);
    if (rent === null || rent === undefined) continue;
    const rentPesewas = toPesewas(rent);
    const paid = rows.filter((r) => r.status === 'paid');
    const paidTotal = paid.reduce((sum, r) => sum + toPesewas(r.amount), 0);
    if (paidTotal <= rentPesewas) continue;
    const flaggedDuplicates = rows.filter((r) => r.flagged_at && (r.flag_reason ?? '').startsWith(DUPLICATE_PAID_MONTH));
    issues.push({
      type: 'month_over_rent',
      paymentId: paid.map(idOf).join(', '),
      reference: null,
      lines: [
        `Room id: ${roomId}`,
        `Month: ${month}`,
        `Rent: ${cedis(rentPesewas)}`,
        `Paid total: ${cedis(paidTotal)}`,
        `Over by: ${cedis(paidTotal - rentPesewas)}`,
        ...paid.map(
          (r) =>
            `Paid payment ${idOf(r)}: ${cedis(toPesewas(r.amount))}, ${r.provider_transaction_id ? `reference ${r.provider_transaction_id}` : 'logged by hand, no Paystack reference'}`,
        ),
        ...flaggedDuplicates.map((r) => `Flagged payment ${idOf(r)} (not counted): ${r.flag_reason}`),
      ],
    });
  }
  return issues;
}

const issueRank = (issue: Issue) => ISSUE_ORDER.indexOf(issue.type);

export function findIssues(params: {
  paystack: PaystackTransaction[];
  payments: DbPayment[];
  monthPayments: DbPayment[];
  rents: Map<string, number | string | null>;
  lookups: Map<string, ReferenceLookup>;
  platformFeePercent: number | null;
  now: Date;
}): Issue[] {
  const byReference = new Map<string, DbPayment>();
  for (const row of params.payments) {
    if (row.provider_transaction_id) byReference.set(row.provider_transaction_id, row);
  }
  const successRefs = new Set(params.paystack.filter((t) => t.status === PAYSTACK_SUCCESS).map((t) => t.reference));
  const monthRows = new Map<string, DbPayment>();
  for (const row of [...params.monthPayments, ...params.payments]) monthRows.set(idOf(row), row);

  const issues = [
    ...paystackSuccessIssues(params.paystack, byReference, params.now),
    ...paidInDbIssues(params.payments, successRefs, params.lookups),
    ...platformShareIssues(params.payments, params.platformFeePercent),
    ...monthOverRentIssues([...monthRows.values()], params.rents),
  ];
  return issues.sort((a, b) => issueRank(a) - issueRank(b));
}

const TITLES: Record<IssueType, string> = {
  paid_at_paystack_missing_in_db: 'Paid at Paystack, missing in our database',
  paid_at_paystack_not_paid_in_db: 'Paid at Paystack, not marked paid in our database',
  paid_in_db_not_success_at_paystack: 'Marked paid in our database, not successful at Paystack',
  amount_mismatch: 'Amount does not match Paystack',
  currency_mismatch: 'Currency is not GHS at Paystack',
  unexpected_platform_share: 'Platform share is not what the fee should give',
  month_over_rent: 'Month paid more than the rent',
  could_not_check_at_paystack: 'Could not check with Paystack',
};

function whatToDo(issue: Issue): string {
  switch (issue.type) {
    case 'paid_at_paystack_missing_in_db':
      return 'What to do: find the payer in the Paystack dashboard by the reference. If it is not rent for a room in our app, refund it (docs/refunds-and-disputes.md).';
    case 'paid_at_paystack_not_paid_in_db':
      return issue.lines.some((l) => l.startsWith('Flagged: yes'))
        ? issue.lines.some((l) => l.includes(DUPLICATE_PAID_MONTH))
          ? 'What to do: the month was already paid, so refund this payment (docs/refunds-and-disputes.md), then mark it failed with a note.'
          : 'What to do: resolve the flag under Payments to review (docs/operations.md, Flagged payments).'
        : 'What to do: Paystack has the money but we do not show it paid. If it is still not paid tomorrow, check the expire-pending-payments logs and Payments to review.';
    case 'paid_in_db_not_success_at_paystack':
      return 'What to do: do not count this money. Check the reference in Paystack. If it was reversed or never succeeded, mark the payment failed with a note and tell the landlord (docs/refunds-and-disputes.md).';
    case 'amount_mismatch':
    case 'currency_mismatch':
      return 'What to do: check the transaction in Paystack. Refund any money that should not have been taken (docs/refunds-and-disputes.md) and correct the record with a note.';
    case 'unexpected_platform_share':
      return 'What to do: open the transaction split in Paystack and check the landlord settlement (docs/settlement-failures.md). Check PLATFORM_FEE_PERCENT was not changed.';
    case 'month_over_rent':
      return issue.lines.some((l) => l.includes('logged by hand'))
        ? 'What to do: a payment logged by hand is part of this. Ask the landlord which entry is wrong and correct it with a note. Refund any extra paid through Paystack (docs/refunds-and-disputes.md).'
        : 'What to do: refund the extra to the tenant (docs/refunds-and-disputes.md) and mark the extra payment failed with a note.';
    case 'could_not_check_at_paystack':
      return 'What to do: check this reference in the Paystack dashboard. It will be checked again in the next run that covers its day.';
  }
}

export type RunSummary = {
  window: DayWindow;
  paystackCount: number;
  paystackSuccessCount: number;
  dbCount: number;
  issues: Issue[];
  truncated: boolean;
  platformCheckSkipped: boolean;
};

export function reconcileEmail(summary: RunSummary): { subject: string; text: string } {
  const count = summary.issues.length;
  const subject =
    count === 0
      ? `CasaRentPay reconciliation ${summary.window.date}: all matched`
      : `CasaRentPay reconciliation ${summary.window.date}: ${count} issue${count === 1 ? '' : 's'}`;
  const notes = [
    ...(summary.truncated
      ? ['Warning: Paystack returned more transactions than one run reads. Some were not checked. Tell a developer.']
      : []),
    ...(summary.platformCheckSkipped ? ['Warning: PLATFORM_FEE_PERCENT is missing or invalid, so platform shares were not checked.'] : []),
  ];
  const header = [
    `Reconciliation for ${summary.window.date} (Accra)`,
    `From ${summary.window.from} to ${summary.window.to}`,
    '',
    `Paystack transactions: ${summary.paystackCount}`,
    `Paystack successes: ${summary.paystackSuccessCount}`,
    `Our payments checked: ${summary.dbCount}`,
    `Issues: ${count}`,
    ...(notes.length ? ['', ...notes] : []),
  ];
  const body =
    count === 0
      ? ['', 'Everything matched. No action needed.']
      : summary.issues.flatMap((issue, i) => [
          '',
          `${i + 1}. ${TITLES[issue.type]}`,
          `Payment id: ${issue.paymentId || 'none'}`,
          `Reference: ${issue.reference ?? 'none'}`,
          ...issue.lines,
          whatToDo(issue),
        ]);
  return { subject, text: [...header, ...body, '', 'CasaRentPay'].join('\n') };
}

export function reconcileFailureEmail(date: string, reason: string): { subject: string; text: string } {
  return {
    subject: `CasaRentPay reconciliation ${date}: FAILED`,
    text: [
      `Reconciliation for ${date} (Accra) did not run.`,
      '',
      `Reason: ${reason}`,
      '',
      'Nothing was checked. Run it again by hand for this date once the problem is fixed (docs/operations.md, Daily reconciliation).',
      '',
      'CasaRentPay',
    ].join('\n'),
  };
}
