export type EmailSender = (to: string | null | undefined, subject: string, text: string) => Promise<boolean>;

type Db = { from: (table: string) => any };

export type EmailResult = 'sent' | 'already_sent' | 'failed' | 'no_recipient';

export type PaymentEmailResults = { landlord: EmailResult | null; tenant: EmailResult | null };

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const PAYMENT_EMAIL_SELECT =
  'id, amount, status, paid_at, paid_for_month, provider_transaction_id, platform_fee, paystack_fee, platform_share, landlord_share, landlord_email_sent_at, tenant_email_sent_at, tenants(first_name, last_name, email), rooms(room_number, properties(name, landlords(first_name, last_name, email)))';

const one = <T>(value: T | T[] | null | undefined): T | null => (Array.isArray(value) ? (value[0] ?? null) : (value ?? null));

export const formatCedis = (value: unknown): string => {
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) ? `GH₵${n.toFixed(2)}` : 'not available';
};

export const formatPaidForMonth = (value: string | null | undefined): string => {
  const match = /^(\d{4})-(\d{2})/.exec(value ?? '');
  if (!match) return 'not available';
  const month = MONTHS[Number(match[2]) - 1];
  return month ? `${month} ${match[1]}` : 'not available';
};

export const formatAccraDate = (iso: string | null | undefined): string => {
  const date = new Date(iso ?? '');
  if (Number.isNaN(date.getTime())) return 'not available';
  return new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Africa/Accra' }).format(date);
};

const fullName = (person: { first_name?: string | null; last_name?: string | null } | null) =>
  [person?.first_name, person?.last_name].filter(Boolean).join(' ').trim();

export function landlordEmailBody(row: any, tenantName: string, roomLabel: string): { subject: string; text: string } {
  const platformFee = row.platform_share ?? row.platform_fee;
  return {
    subject: `Rent received: ${formatCedis(row.amount)} from ${tenantName}`,
    text: [
      'A rent payment has been received on CasaRentPay.',
      '',
      `Tenant: ${tenantName}`,
      `Room: ${roomLabel}`,
      `Month paid for: ${formatPaidForMonth(row.paid_for_month)}`,
      `Amount paid: ${formatCedis(row.amount)}`,
      `CasaRentPay platform fee: ${formatCedis(platformFee)}`,
      `Paystack processing fee: ${formatCedis(row.paystack_fee)}`,
      `Your share: ${formatCedis(row.landlord_share)}`,
      '',
      'Your share is paid to your mobile money number the next working day.',
      `Reference: ${row.provider_transaction_id ?? 'not available'}`,
    ].join('\n'),
  };
}

export function tenantEmailBody(row: any, roomLabel: string): { subject: string; text: string } {
  return {
    subject: `Rent receipt: ${formatCedis(row.amount)}`,
    text: [
      'Thank you. Your rent payment has been received.',
      '',
      `Amount: ${formatCedis(row.amount)}`,
      `Room: ${roomLabel}`,
      `Month paid for: ${formatPaidForMonth(row.paid_for_month)}`,
      `Paystack reference: ${row.provider_transaction_id ?? 'not available'}`,
      `Date: ${formatAccraDate(row.paid_at)}`,
      '',
      'Keep this email as your receipt.',
    ].join('\n'),
  };
}

async function claim(db: Db, paymentId: string | number, column: string, stamp: string): Promise<boolean> {
  const { data, error } = await db
    .from('payments')
    .update({ [column]: stamp })
    .eq('id', paymentId)
    .is(column, null)
    .select('id');
  return !error && Array.isArray(data) && data.length > 0;
}

async function release(db: Db, paymentId: string | number, column: string, stamp: string): Promise<void> {
  await db.from('payments').update({ [column]: null }).eq('id', paymentId).eq(column, stamp);
}

async function sendOnce(
  db: Db,
  paymentId: string | number,
  column: string,
  alreadySent: string | null,
  recipient: string | null | undefined,
  message: { subject: string; text: string },
  send: EmailSender,
  log: (message: string, detail?: unknown) => void,
): Promise<EmailResult> {
  if (alreadySent) return 'already_sent';
  if (!recipient) {
    log('Payment email skipped: no recipient address', { paymentId, column });
    return 'no_recipient';
  }
  const stamp = new Date().toISOString();
  if (!(await claim(db, paymentId, column, stamp))) return 'already_sent';
  try {
    if (await send(recipient, message.subject, message.text)) return 'sent';
  } catch (e) {
    log('Payment email threw', { paymentId, column, error: e instanceof Error ? e.message : String(e) });
  }
  try {
    await release(db, paymentId, column, stamp);
  } catch (e) {
    log('Could not release the email claim', { paymentId, column, error: e instanceof Error ? e.message : String(e) });
  }
  log('Payment email failed and will be retried on the next check', { paymentId, column });
  return 'failed';
}

export async function sendPaymentEmails(
  db: Db,
  paymentId: string | number,
  send: EmailSender,
  log: (message: string, detail?: unknown) => void = console.error,
): Promise<PaymentEmailResults> {
  const results: PaymentEmailResults = { landlord: null, tenant: null };
  try {
    const { data: row, error } = await db.from('payments').select(PAYMENT_EMAIL_SELECT).eq('id', paymentId).maybeSingle();
    if (error || !row) {
      log('Payment email skipped: payment could not be loaded', { paymentId });
      return results;
    }
    if (row.status !== 'paid') return results;

    const tenant = one<any>(row.tenants);
    const room = one<any>(row.rooms);
    const property = one<any>(room?.properties);
    const landlord = one<any>(property?.landlords);
    const tenantName = fullName(tenant) || 'A tenant';
    const roomLabel = [property?.name, room?.room_number ? `Room ${room.room_number}` : null].filter(Boolean).join(', ') || 'your room';

    results.landlord = await sendOnce(db, paymentId, 'landlord_email_sent_at', row.landlord_email_sent_at, landlord?.email, landlordEmailBody(row, tenantName, roomLabel), send, log);
    results.tenant = await sendOnce(db, paymentId, 'tenant_email_sent_at', row.tenant_email_sent_at, tenant?.email, tenantEmailBody(row, roomLabel), send, log);
  } catch (e) {
    log('Payment emails failed', { paymentId, error: e instanceof Error ? e.message : String(e) });
  }
  return results;
}
