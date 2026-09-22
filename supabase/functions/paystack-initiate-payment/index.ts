// Initiates a Paystack mobile money charge for a tenant's rent payment.
// Called by the app with the Supabase anon key (verify_jwt = true is
// satisfied by that key itself, since it's a signed Supabase JWT) — the
// Paystack secret key stays server-side and is never exposed to the app.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { chargeMobileMoney, submitOtp, toLocalMsisdn, placeholderEmail, PaystackChargeResponse } from '../_shared/paystack.ts';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const getCurrentMonthStart = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
};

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

  // Only new-payment attempts count against the limit - resubmitting an
  // OTP for an already-started payment isn't a new attempt at initiating
  // a charge, and blocking retries there would strand a tenant mid-flow.
  if (!paymentId) {
    const windowStart = new Date(Date.now() - RATE_LIMIT_WINDOW_MINUTES * 60 * 1000).toISOString();
    const { count, error: rateLimitError } = await supabase
      .from('payments')
      .select('id', { count: 'exact', head: true })
      .eq('tenant_id', tenantId)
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
  } else {
    // Re-derive the real remaining balance for this room's current month
    // server-side rather than trusting the client's claimed amount - the
    // client only ever offers a "remaining" figure as a UI convenience.
    const currentMonth = getCurrentMonthStart();
    const [{ data: room, error: roomError }, { data: existingPayments, error: paymentsError }] = await Promise.all([
      supabase.from('rooms').select('rent_amount').eq('id', roomId).maybeSingle(),
      supabase.from('payments').select('amount').eq('room_id', roomId).eq('status', 'paid').eq('paid_for_month', currentMonth),
    ]);
    if (roomError || !room) return json({ error: 'Room not found.' }, 404);
    if (paymentsError) return json({ error: 'Could not verify remaining balance.' }, 500);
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
        paid_for_month: getCurrentMonthStart(),
        paid_at: null,
        external_ref: externalRef,
        note: `MoMo ${provider} ${toLocalMsisdn(momoNumber)}`,
      })
      .select('id')
      .single();
    if (error || !created) {
      return json({ error: error?.message ?? 'Could not create payment record.' }, 500);
    }
    activePaymentId = String(created.id);
  }

  try {
    let resp: PaystackChargeResponse;
    if (otpcode && existingReference) {
      resp = await submitOtp({ otp: otpcode, reference: existingReference });
    } else {
      resp = await chargeMobileMoney({
        email: placeholderEmail(momoNumber),
        amount,
        phone: momoNumber,
        provider,
      });
      if (resp.data?.reference) {
        await supabase.from('payments').update({ provider_transaction_id: resp.data.reference }).eq('id', activePaymentId);
      }
    }

    const mapped = mapChargeResponse(resp);
    if (mapped.status === 'failed') {
      await supabase.from('payments').update({ status: 'failed' }).eq('id', activePaymentId);
    }
    return json({ status: mapped.status, paymentId: activePaymentId, message: mapped.message });
  } catch (e) {
    await supabase.from('payments').update({ status: 'failed' }).eq('id', activePaymentId);
    return json({ status: 'failed', paymentId: activePaymentId, message: (e as Error).message }, 502);
  }
});
