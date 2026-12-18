// Initiates a Paystack mobile money charge for a tenant's rent payment.
// Called by the app with the Supabase anon key (verify_jwt = true is
// satisfied by that key itself, since it's a signed Supabase JWT) — the
// Paystack secret key stays server-side and is never exposed to the app.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { chargeMobileMoney, submitOtp, verifyTransaction, toLocalMsisdn, placeholderEmail, PaystackChargeResponse } from '../_shared/paystack.ts';
import { OutcomeUnknownError } from '../_shared/http.ts';
import { accraMonthStart } from '../_shared/accra.ts';
import { PAYMENT_SELECT, PENDING_HOLD_MINUTES, reconcilePayment } from '../_shared/payments.ts';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const getCurrentMonthStart = () => accraMonthStart();

// This function is only reachable with the public anon key (bundled in the
// app), so nothing stops it being hammered directly. Edge Functions are
// stateless across instances (no shared in-memory counter would actually
// work here), so the rate limit is backed by the payments table itself -
// no new table needed, since every attempt already writes a row.
const RATE_LIMIT_WINDOW_MINUTES = 5;
const RATE_LIMIT_MAX_ATTEMPTS = 5;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

// Paystack's charge response uses `status` for both the HTTP-level call
// result (boolean `status`) and, on success, a collection-state string in
// `data.status` ("send_otp" | "pay_offline" | ...). Only "send_otp" needs
// another round trip from the app; everything else that isn't an outright
// failure is treated as "prompt sent, wait for the webhook".
function mapChargeResponse(resp: PaystackChargeResponse): { status: 'otp_required' | 'pending' | 'failed'; message: string } {
  if (!resp.status || !resp.data) {
    return { status: 'failed', message: resp.message ?? 'Payment could not be initiated.' };
  }
  if (resp.data.status === 'send_otp') {
    return { status: 'otp_required', message: resp.data.display_text ?? 'Please enter the code sent to your phone.' };
  }
  return { status: 'pending', message: resp.data.display_text ?? 'Approve the prompt sent to your phone to complete this payment.' };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  let body: {
    tenantId?: string;
    roomId?: string;
    amount?: number;
    provider?: string;
    momoNumber?: string;
    paymentId?: string;
    otpcode?: string;
  };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }

  const { tenantId, roomId, amount, provider, momoNumber, paymentId, otpcode } = body;
  if (!tenantId || !roomId || !amount || !provider || !momoNumber) {
    return json({ error: 'tenantId, roomId, amount, provider and momoNumber are required.' }, 400);
  }
  // `!amount` above only rejects 0 - a negative number is truthy, so it
  // passes that check. The UI's "can't pay more than what's owed" cap is
  // client-side only and trivially bypassed by calling this function
  // directly with the anon key, so both the type/sign and the real
  // remaining-balance cap have to be enforced here too, not trusted from
  // the client's claimed amount.
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
    return json({ error: 'amount must be a positive number.' }, 400);
  }

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  );

  // The service-role client above bypasses RLS, so tenantId/roomId from the
  // body can't be trusted as-is - otherwise any signed-in user could start
  // (or submit an OTP for) a payment recorded against another tenant or a
  // room they don't live in. The caller's own tenant id is resolved from
  // their Supabase Auth token, and the room must be the one they're assigned to.
  const userClient = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  });
  const { data: callerTenantId, error: callerError } = await userClient.rpc('current_tenant_id');
  if (callerError) return json({ error: 'Could not verify your account.' }, 500);
  if (!callerTenantId || callerTenantId !== tenantId) {
    return json({ error: 'You can only make payments for your own account.' }, 403);
  }
  const { data: callerTenant, error: callerTenantError } = await supabase
    .from('tenants')
    .select('room_id, kyc_status')
    .eq('id', tenantId)
    .maybeSingle();
  if (callerTenantError) return json({ error: 'Could not verify your account.' }, 500);
  if (callerTenant?.room_id !== roomId) {
    return json({ error: 'You can only pay rent for the room you are assigned to.' }, 403);
  }
  // Enforced here, not just in the UI, since this function is reachable
  // directly with the anon key: an unverified tenant can't be trusted to
  // be who their profile says they are, so no charge is initiated for them.
  if (Deno.env.get('DOJAH_ENABLED') === 'true' && callerTenant?.kyc_status !== 'approved') {
    return json({ error: 'Please verify your identity before paying rent.', code: 'kyc_required' }, 403);
  }

  const { data: roomOwner, error: roomOwnerError } = await supabase
    .from('rooms')
    .select('property:properties(landlord:landlords(kyc_status, deleted_at, paystack_subaccount_code, payout_status))')
    .eq('id', roomId)
    .maybeSingle();
  if (roomOwnerError) return json({ error: 'Could not verify this room.' }, 500);
  const landlordRef = (roomOwner as unknown as { property?: { landlord?: { kyc_status: string | null; deleted_at: string | null; paystack_subaccount_code: string | null; payout_status: string | null } } } | null)?.property?.landlord;
  if (!landlordRef || landlordRef.deleted_at || landlordRef.kyc_status !== 'approved') {
    return json({ error: 'This landlord has not been approved yet, so rent cannot be paid right now.', code: 'landlord_not_approved' }, 403);
  }
  if (landlordRef.payout_status !== 'active' || !landlordRef.paystack_subaccount_code) {
    return json({ error: 'This landlord has not set up their payout details yet, so rent cannot be paid right now.', code: 'landlord_payout_not_ready' }, 403);
  }
  const subaccountCode = landlordRef.paystack_subaccount_code;

  const feePercent = Number(Deno.env.get('PLATFORM_FEE_PERCENT') ?? '0');
  if (!Number.isFinite(feePercent) || feePercent < 0 || feePercent > 50) {
    console.error('PLATFORM_FEE_PERCENT is invalid', Deno.env.get('PLATFORM_FEE_PERCENT'));
    return json({ error: 'Payments are temporarily unavailable. Please try again later.' }, 500);
  }
  const bearerSetting = Deno.env.get('PAYSTACK_FEE_BEARER') ?? 'account';
  if (bearerSetting !== 'account' && bearerSetting !== 'subaccount') {
    console.error('PAYSTACK_FEE_BEARER is invalid', bearerSetting);
    return json({ error: 'Payments are temporarily unavailable. Please try again later.' }, 500);
  }
  const platformFeePesewas = Math.round(Math.round(amount * 100) * feePercent / 100);

  // Only new-payment attempts count against the limit - resubmitting an
  // OTP for an already-started payment isn't a new attempt at initiating
  // a charge, and blocking retries there would strand a tenant mid-flow.
  if (!paymentId) {
    const windowStart = new Date(Date.now() - RATE_LIMIT_WINDOW_MINUTES * 60 * 1000).toISOString();
    const { count, error: rateLimitError } = await supabase
      .from('payments')
      .select('id', { count: 'exact', head: true })
      .eq('tenant_id', tenantId)
      .neq('status', 'failed')
      .gte('created_at', windowStart);
    if (rateLimitError) return json({ error: 'Could not verify request rate.' }, 500);
    if ((count ?? 0) >= RATE_LIMIT_MAX_ATTEMPTS) {
      return json({ error: 'Too many payment attempts. Please wait a few minutes and try again.' }, 429);
    }
  }

  // Reuse the pending row (and its stored Paystack reference) if we're
  // resubmitting an OTP for a payment already started; otherwise start a new one.
  let activePaymentId: string;
  let existingReference: string | null = null;
  let reference: string;

  if (paymentId) {
    const { data: existing, error } = await supabase
      .from('payments')
      .select('id, provider_transaction_id, status')
      .eq('id', paymentId)
      .eq('tenant_id', tenantId)
      .maybeSingle();
    if (error || !existing || !existing.provider_transaction_id) {
      return json({ error: 'Original payment not found.' }, 404);
    }
    if (existing.status !== 'pending') {
      return json({ error: `Payment is already ${existing.status}.` }, 409);
    }
    activePaymentId = String(existing.id);
    existingReference = existing.provider_transaction_id;
    reference = existing.provider_transaction_id;
  } else {
    // Re-derive the real remaining balance for this room's current month
    // server-side rather than trusting the client's claimed amount - the
    // client only ever offers a "remaining" figure as a UI convenience.
    const currentMonth = getCurrentMonthStart();

    const { data: openRows, error: openError } = await supabase
      .from('payments')
      .select(PAYMENT_SELECT)
      .eq('room_id', roomId)
      .eq('paid_for_month', currentMonth)
      .eq('status', 'pending')
      .is('flagged_at', null);
    if (openError) return json({ error: 'Could not verify remaining balance.' }, 500);
    const holdCutoff = Date.now() - PENDING_HOLD_MINUTES * 60 * 1000;
    for (const row of openRows ?? []) {
      if (new Date(row.created_at).getTime() < holdCutoff) {
        try {
          await reconcilePayment(supabase, row);
        } catch (e) {
          console.error('Could not re-check a stale payment', { paymentId: row.id, error: e instanceof Error ? e.message : String(e) });
        }
      }
    }

    const [{ data: room, error: roomError }, { data: existingPayments, error: paymentsError }] = await Promise.all([
      supabase.from('rooms').select('rent_amount').eq('id', roomId).maybeSingle(),
      supabase
        .from('payments')
        .select('amount, status, created_at')
        .eq('room_id', roomId)
        .eq('paid_for_month', currentMonth)
        .in('status', ['paid', 'pending'])
        .is('flagged_at', null),
    ]);
    if (roomError || !room) return json({ error: 'Room not found.' }, 404);
    if (paymentsError) return json({ error: 'Could not verify remaining balance.' }, 500);
    const inProgress = (existingPayments ?? []).some(p => p.status === 'pending');
    if (inProgress) {
      return json({
        error: 'A payment for this room is already in progress. Approve the prompt on your phone, or wait a few minutes and try again.',
        code: 'payment_in_progress',
      }, 409);
    }
    const alreadyPaid = (existingPayments ?? []).reduce((sum, p) => sum + p.amount, 0);
    const remaining = Math.max(0, room.rent_amount - alreadyPaid);
    if (amount > remaining) {
      return json({ error: `Amount exceeds the remaining balance of GH₵${remaining} for this month.` }, 400);
    }

    const externalRef = crypto.randomUUID();
    const { data: created, error } = await supabase
      .from('payments')
      .insert({
        tenant_id: tenantId,
        room_id: roomId,
        amount,
        method: `Mobile Money (${provider})`,
        status: 'pending',
        paid_for_month: currentMonth,
        paid_at: null,
        external_ref: externalRef,
        // Stored up front (and sent to Paystack as the charge reference) so
        // the webhook can match this row even if the charge response itself
        // is lost to a timeout.
        provider_transaction_id: externalRef,
        subaccount_code: subaccountCode,
        platform_fee: platformFeePesewas / 100,
        note: `MoMo ${provider} ${toLocalMsisdn(momoNumber)}`,
      })
      .select('id')
      .single();
    if (error?.code === '23505') {
      return json({
        error: 'A payment for this room is already in progress. Approve the prompt on your phone, or wait a few minutes and try again.',
        code: 'payment_in_progress',
      }, 409);
    }
    if (error || !created) {
      return json({ error: error?.message ?? 'Could not create payment record.' }, 500);
    }
    activePaymentId = String(created.id);
    reference = externalRef;
  }

  try {
    let resp: PaystackChargeResponse;
    if (otpcode && existingReference) {
      resp = await submitOtp({ otp: otpcode, reference: existingReference });
    } else {
      resp = await chargeMobileMoney({
        reference,
        email: placeholderEmail(momoNumber),
        amount,
        phone: momoNumber,
        provider,
        subaccount: subaccountCode,
        transactionCharge: platformFeePesewas,
        bearer: bearerSetting,
      });
    }

    const mapped = mapChargeResponse(resp);
    if (mapped.status === 'failed') {
      await supabase.from('payments').update({ status: 'failed' }).eq('id', activePaymentId);
    }
    return json({ status: mapped.status, paymentId: activePaymentId, message: mapped.message });
  } catch (e) {
    if (e instanceof OutcomeUnknownError) {
      // The charge may have reached Paystack even though we got no answer -
      // marking it failed could hide a real payment. Ask Paystack directly;
      // only a definite "no such transaction" is safe to mark failed.
      let known = true;
      try {
        known = (await verifyTransaction(reference)).status;
      } catch {
        // Paystack still unreachable - leave the row pending for the webhook.
      }
      if (known) {
        return json({
          status: 'pending',
          paymentId: activePaymentId,
          message: 'We could not confirm your payment yet. If you receive a prompt on your phone, approve it and your payment will update automatically.',
        });
      }
    }
    await supabase.from('payments').update({ status: 'failed' }).eq('id', activePaymentId);
    return json({ status: 'failed', paymentId: activePaymentId, message: (e as Error).message }, 502);
  }
});
