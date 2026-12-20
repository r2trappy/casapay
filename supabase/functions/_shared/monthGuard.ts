type Db = { from: (table: string) => any };

export const DUPLICATE_PAID_MONTH = 'duplicate_paid_month';
export const DUPLICATE_PAID_MONTH_SQLSTATE = 'CR002';

export const toPesewas = (cedis: unknown): number => {
  const n = typeof cedis === 'string' ? Number(cedis) : cedis;
  return typeof n === 'number' && Number.isFinite(n) ? Math.round(n * 100) : 0;
};

export const formatPesewasAsCedis = (pesewas: number): string => `GHS ${(pesewas / 100).toFixed(2)}`;

export type MonthTotals = { rentPesewas: number; alreadyPaidPesewas: number; thisPaymentPesewas: number };

export const exceedsRent = (totals: MonthTotals): boolean =>
  totals.alreadyPaidPesewas + totals.thisPaymentPesewas > totals.rentPesewas;

export const overpaymentReason = (totals: MonthTotals): string =>
  `${DUPLICATE_PAID_MONTH}: rent ${formatPesewasAsCedis(totals.rentPesewas)}, already paid ${formatPesewasAsCedis(totals.alreadyPaidPesewas)}, this payment ${formatPesewasAsCedis(totals.thisPaymentPesewas)}. The month would be paid more than the rent. Refund the extra by hand.`;

export const databaseOverpaymentReason = (message: string): string =>
  `${DUPLICATE_PAID_MONTH}: blocked by the database check. ${message} Refund the extra by hand.`;

export const isDuplicatePaidMonthError = (error: { code?: string } | null | undefined): boolean =>
  !!error && error.code === DUPLICATE_PAID_MONTH_SQLSTATE;

export type MonthPaymentRef = {
  id: string | number;
  amount: number | string;
  room_id?: string | number | null;
  paid_for_month?: string | null;
};

export async function findOverpayment(db: Db, row: MonthPaymentRef): Promise<string | null> {
  if (row.room_id === null || row.room_id === undefined || !row.paid_for_month) return null;

  const { data: room, error: roomError } = await db
    .from('rooms')
    .select('rent_amount')
    .eq('id', row.room_id)
    .maybeSingle();
  if (roomError) throw new Error(`Could not read the room rent: ${roomError.message}`);
  if (!room) return null;

  const { data: others, error: othersError } = await db
    .from('payments')
    .select('amount')
    .eq('room_id', row.room_id)
    .eq('paid_for_month', row.paid_for_month)
    .eq('status', 'paid')
    .neq('id', row.id);
  if (othersError) throw new Error(`Could not read the paid payments: ${othersError.message}`);

  const totals: MonthTotals = {
    rentPesewas: toPesewas(room.rent_amount),
    alreadyPaidPesewas: ((others ?? []) as { amount: unknown }[]).reduce((sum, p) => sum + toPesewas(p.amount), 0),
    thisPaymentPesewas: toPesewas(row.amount),
  };
  return exceedsRent(totals) ? overpaymentReason(totals) : null;
}
