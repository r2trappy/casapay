import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { verifyTransaction } from './paystack.ts';
import { sendEmail } from './email.ts';
import { databaseOverpaymentReason, findOverpayment, isDuplicatePaidMonthError } from './monthGuard.ts';

export const PENDING_HOLD_MINUTES = 15;
export const PENDING_HARD_EXPIRY_MINUTES = 60;

export type PaymentRow = {
  id: string | number;
  amount: number;
  status: string;
  provider_transaction_id: string | null;
  flagged_at: string | null;
  created_at: string;
  subaccount_code?: string | null;
  room_id?: string | number | null;
  paid_for_month?: string | null;
};

export const PAYMENT_SELECT = 'id, amount, status, provider_transaction_id, flagged_at, created_at, subaccount_code, room_id, paid_for_month';

const toCedis = (pesewas: unknown): number | null => {
  const value = typeof pesewas === 'string' && pesewas.trim() !== '' ? Number(pesewas) : pesewas;
  return typeof value === 'number' && Number.isFinite(value) ? Math.round(value) / 100 : null;
};

export type ReconcileOutcome = 'paid' | 'failed' | 'flagged' | 'still_pending' | 'skipped';

async function flagPayment(supabase: SupabaseClient, row: PaymentRow, reason: string): Promise<void> {
  console.error('Payment flagged', { paymentId: row.id, reason });
  const { data } = await supabase
    .from('payments')
    .update({ flagged_at: new Date().toISOString(), flag_reason: reason })
    .eq('id', row.id)
    .is('flagged_at', null)
    .select('id');
  if (data && data.length > 0) {
    await sendEmail(
      Deno.env.get('ADMIN_NOTIFY_EMAIL'),
      'CasaRentPay payment needs attention',
      `A payment was not marked paid because it did not match what we expected.\n\nPayment id: ${row.id}\nReference: ${row.provider_transaction_id}\nExpected amount: GHS ${row.amount}\nReason: ${reason}\n\nIt has been left unpaid and flagged. Check it in the Paystack dashboard.`,
    );
  }
}

export async function reconcilePayment(supabase: SupabaseClient, row: PaymentRow): Promise<ReconcileOutcome> {
  const reference = row.provider_transaction_id;
  if (!reference || row.flagged_at || (row.status !== 'pending' && row.status !== 'failed')) return 'skipped';

  const ageMinutes = (Date.now() - new Date(row.created_at).getTime()) / 60000;
  const verified = await verifyTransaction(reference);
  const data = verified.data;

  if (verified.status && data?.status === 'success') {
    const expectedPesewas = Math.round(Number(row.amount) * 100);
    if (data.reference !== undefined && data.reference !== reference) {
      await flagPayment(supabase, row, `Paystack returned reference ${data.reference} for ${reference}`);
      return 'flagged';
    }
    if (data.currency !== 'GHS') {
      await flagPayment(supabase, row, `Currency mismatch: Paystack reported ${data.currency ?? 'none'}`);
      return 'flagged';
    }
    if (data.amount !== expectedPesewas) {
      await flagPayment(supabase, row, `Amount mismatch: Paystack reported ${data.amount} pesewas, expected ${expectedPesewas}`);
      return 'flagged';
    }
    const returnedSubaccount = typeof data.subaccount === 'string' ? data.subaccount : data.subaccount?.subaccount_code;
    if (row.subaccount_code && returnedSubaccount && returnedSubaccount !== row.subaccount_code) {
      await flagPayment(supabase, row, `Subaccount mismatch: Paystack reported ${returnedSubaccount}, expected ${row.subaccount_code}`);
      return 'flagged';
    }
    const overpayment = await findOverpayment(supabase, row);
    if (overpayment) {
      await flagPayment(supabase, row, overpayment);
      return 'flagged';
    }
    const split = data.fees_split ?? null;
    const { data: updated, error: updateError } = await supabase
      .from('payments')
      .update({
        status: 'paid',
        paid_at: new Date().toISOString(),
        paystack_fee: toCedis(split?.paystack ?? data.fees),
        platform_share: toCedis(split?.integration),
        landlord_share: toCedis(split?.subaccount),
        provider_split: { fees: data.fees ?? null, fees_split: split, subaccount: returnedSubaccount ?? null, split: data.split ?? null },
      })
      .eq('id', row.id)
      .in('status', ['pending', 'failed'])
      .is('flagged_at', null)
      .select('id');
    if (isDuplicatePaidMonthError(updateError)) {
      await flagPayment(supabase, row, databaseOverpaymentReason(updateError?.message ?? ''));
      return 'flagged';
    }
    return updated && updated.length > 0 ? 'paid' : 'skipped';
  }

  if (row.status === 'failed') return 'skipped';

  const definitelyFailed = verified.status && ['failed', 'abandoned', 'reversed'].includes(data?.status ?? '');
  const notFound = !verified.status && !data && /not found/i.test(verified.message ?? '');
  const hardExpired = ageMinutes >= PENDING_HARD_EXPIRY_MINUTES;
  const notFoundExpired = notFound && ageMinutes >= PENDING_HOLD_MINUTES;

  if (definitelyFailed || hardExpired || notFoundExpired) {
    await supabase.from('payments').update({ status: 'failed' }).eq('id', row.id).eq('status', 'pending');
    return 'failed';
  }
  return 'still_pending';
}
