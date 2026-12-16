import { createClient } from 'npm:@supabase/supabase-js@2';
import { verifyWebhookSignature } from '../_shared/paystack.ts';
import { reconcilePayment } from '../_shared/payments.ts';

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
    return json({ ok: true });
  }

  const reference = payload.data?.reference;
  if (!reference) return json({ ok: true });

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  );

  const { data: paymentRow } = await supabase
    .from('payments')
    .select('id, amount, status, provider_transaction_id, flagged_at, created_at')
    .eq('provider_transaction_id', reference)
    .maybeSingle();

  if (!paymentRow) return json({ ok: true });

  try {
    const outcome = await reconcilePayment(supabase, paymentRow);
    return json({ ok: true, outcome });
  } catch (e) {
    console.error('Paystack verify failed', e);
    return json({ error: 'Could not verify transaction' }, 503);
  }
});
