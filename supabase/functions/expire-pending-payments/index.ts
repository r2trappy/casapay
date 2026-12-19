import { createClient } from 'npm:@supabase/supabase-js@2';
import { PAYMENT_SELECT, PENDING_HOLD_MINUTES, reconcilePayment } from '../_shared/payments.ts';
import { sendPaymentEmails } from '../_shared/paymentEmails.ts';
import { sendEmail } from '../_shared/email.ts';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const BATCH_SIZE = 50;

Deno.serve(async (req) => {
  const cronSecret = Deno.env.get('CRON_SECRET');
  if (!cronSecret || req.headers.get('x-cron-secret') !== cronSecret) {
    return json({ error: 'Unauthorized' }, 401);
  }

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  );

  const cutoff = new Date(Date.now() - PENDING_HOLD_MINUTES * 60 * 1000).toISOString();
  const { data: rows, error } = await supabase
    .from('payments')
    .select(PAYMENT_SELECT)
    .eq('status', 'pending')
    .is('flagged_at', null)
    .not('provider_transaction_id', 'is', null)
    .lt('created_at', cutoff)
    .order('created_at', { ascending: true })
    .limit(BATCH_SIZE);
  if (error) {
    console.error('Could not load pending payments', error);
    return json({ error: 'Could not load pending payments' }, 500);
  }

  const counts: Record<string, number> = { paid: 0, failed: 0, flagged: 0, still_pending: 0, skipped: 0, errors: 0 };
  for (const row of rows ?? []) {
    try {
      const outcome = await reconcilePayment(supabase, row);
      counts[outcome] += 1;
      if (outcome === 'paid') await sendPaymentEmails(supabase, row.id, sendEmail);
    } catch (e) {
      counts.errors += 1;
      console.error('Reconcile failed', { paymentId: row.id, error: e instanceof Error ? e.message : String(e) });
    }
  }

  return json({ checked: rows?.length ?? 0, ...counts });
});
