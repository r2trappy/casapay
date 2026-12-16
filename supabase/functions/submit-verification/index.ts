import { createClient } from 'npm:@supabase/supabase-js@2';
import { sendEmail } from '../_shared/email.ts';
import { resolvePayoutAccount } from '../_shared/paystack.ts';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const authorization = req.headers.get('Authorization');
  if (!authorization) return json({ error: 'You need to be signed in.' }, 401);

  let body: {
    ghanaCardNumber?: string;
    cardFrontPath?: string;
    cardBackPath?: string;
    selfiePath?: string;
    documentPath?: string;
    legalFirstName?: string;
    legalLastName?: string;
    payoutNetwork?: string;
    payoutNumber?: string;
  };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }

  const userClient = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: authorization } },
  });
  const { data: submittedAt, error } = await userClient.rpc('submit_landlord_verification', {
    p_card_number: body.ghanaCardNumber ?? '',
    p_card_front_path: body.cardFrontPath ?? '',
    p_card_back_path: body.cardBackPath ?? '',
    p_selfie_path: body.selfiePath ?? '',
    p_document_path: body.documentPath ?? '',
    p_legal_first_name: body.legalFirstName ?? '',
    p_legal_last_name: body.legalLastName ?? '',
    p_payout_network: body.payoutNetwork ?? '',
    p_payout_number: body.payoutNumber ?? '',
  });
  if (error) {
    if (error.code === 'CR001') return json({ error: error.message }, 400);
    console.error('submit_landlord_verification failed', error);
    return json({ error: 'Could not submit your verification. Please try again.' }, 500);
  }

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: landlordId } = await userClient.rpc('current_landlord_id');
  const { data: landlord } = landlordId
    ? await admin.from('landlords').select('first_name, last_name, email, phone, legal_first_name, legal_last_name, payout_network, payout_momo_number').eq('id', landlordId).maybeSingle()
    : { data: null };

  let resolvedName = 'not checked';
  if (landlordId && landlord?.payout_network && landlord.payout_momo_number) {
    const resolution = await resolvePayoutAccount(landlord.payout_network, landlord.payout_momo_number);
    await admin.from('landlords').update({
      payout_account_name: resolution.ok ? resolution.accountName : null,
      payout_resolved_at: new Date().toISOString(),
      payout_resolve_error: resolution.ok ? null : resolution.error,
    }).eq('id', landlordId);
    resolvedName = resolution.ok ? resolution.accountName : `could not resolve (${resolution.error})`;
  }

  const name = [landlord?.legal_first_name, landlord?.legal_last_name].filter(Boolean).join(' ') || 'A landlord';
  const adminEmail = Deno.env.get('ADMIN_NOTIFY_EMAIL');
  await sendEmail(
    adminEmail,
    'New landlord awaiting approval',
    `${name} has submitted their verification documents on CasaRentPay.\n\nEmail: ${landlord?.email ?? 'not provided'}\nPhone: ${landlord?.phone || 'not provided'}\nPayout: ${landlord?.payout_network ?? ''} ${landlord?.payout_momo_number ?? ''}\nPaystack account name: ${resolvedName}\nSubmitted: ${submittedAt}\n\nOpen the app and sign in as admin to review.`,
  );

  return json({ status: 'pending', submittedAt });
});
