// Receives Paystack's charge webhook and flips a payments row pending -> paid/failed.
//
// The x-paystack-signature header is checked first (HMAC-SHA512 of the raw
// body, signed with our secret key) so a forged POST can't reach the DB at
// all. Even so, the callback body's own fields aren't trusted beyond the
// reference used to look up which row to check — the actual paid/failed
// decision always comes from re-fetching status via Verify Transaction with
// our own server-held credentials rather than trusting the callback body.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { verifyTransaction, verifyWebhookSignature } from '../_shared/paystack.ts';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const rawBody = await req.text();
  const signature = req.headers.get('x-paystack-signature');
  if (!(await verifyWebhookSignature(rawBody, signature))) {
    return json({ error: 'Invalid signature' }, 401);
  }

  let payload: { event?: string; data?: { reference?: string } };
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return json({ ok: true }); // nothing parseable to act on; ack so Paystack stops retrying
  }

  const reference = payload.data?.reference;
  if (!reference) return json({ ok: true });

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  );

  const { data: paymentRow } = await supabase
    .from('payments')
    .select('id, status')
    .eq('provider_transaction_id', reference)
    .maybeSingle();

  // Unknown reference, or already finalized (webhooks can be delivered more
  // than once) — nothing to do, ack so it isn't retried forever.
  if (!paymentRow || paymentRow.status !== 'pending') return json({ ok: true });

  let verified;
  try {
    verified = await verifyTransaction(reference);
  } catch (e) {
    // verifyTransaction already retried with backoff. Paystack only
    // re-delivers a webhook on a non-200 response, so returning 200 here
    // would leave this payment stuck 'pending' even though the tenant paid.
    console.error('Paystack verify failed', e);
    return json({ error: 'Could not verify transaction' }, 503);
  }

  if (verified.data?.status === 'success') {
    await supabase
      .from('payments')
      .update({ status: 'paid', paid_at: new Date().toISOString() })
      .eq('id', paymentRow.id)
      .eq('status', 'pending'); // idempotent guard against a race with another delivery
  } else if (verified.data?.status === 'failed' || verified.data?.status === 'abandoned') {
    await supabase.from('payments').update({ status: 'failed' }).eq('id', paymentRow.id).eq('status', 'pending');
  }
  // any other status (e.g. still pending/ongoing) — leave the row as-is for the next callback

  return json({ ok: true });
});
