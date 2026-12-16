import { createClient } from 'npm:@supabase/supabase-js@2';
import { sendEmail } from '../_shared/email.ts';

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

  let body: { landlordId?: string; decision?: string; reason?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }
  if (!body.landlordId || (body.decision !== 'approved' && body.decision !== 'rejected')) {
    return json({ error: 'landlordId and a decision of approved or rejected are required.' }, 400);
  }

  const userClient = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: authorization } },
  });
  const { data, error } = await userClient.rpc('review_landlord', {
    p_landlord_id: body.landlordId,
    p_decision: body.decision,
    p_reason: body.reason ?? '',
  });
  if (error) {
    if (error.code === '42501') return json({ error: 'Not allowed.' }, 403);
    if (error.code === 'CR001') return json({ error: error.message }, 400);
    console.error('review_landlord failed', error);
    return json({ error: 'Could not save the decision. Please try again.' }, 500);
  }

  const landlord = data as { email: string | null; first_name: string | null };
  const greeting = landlord.first_name && landlord.first_name !== 'New User' ? `Hello ${landlord.first_name},` : 'Hello,';
  if (body.decision === 'approved') {
    await sendEmail(
      landlord.email,
      'Your CasaRentPay account is approved',
      `${greeting}\n\nYour CasaRentPay landlord account has been approved. Your listings are now visible to tenants and you can receive rent and withdraw your balance.\n\nThank you,\nCasaRentPay`,
    );
  } else {
    await sendEmail(
      landlord.email,
      'Your CasaRentPay verification needs attention',
      `${greeting}\n\nWe could not approve your landlord verification.\n\nReason: ${(body.reason ?? '').trim()}\n\nYou can sign in, correct this and submit your verification again.\n\nThank you,\nCasaRentPay`,
    );
  }

  return json({ ok: true });
});
