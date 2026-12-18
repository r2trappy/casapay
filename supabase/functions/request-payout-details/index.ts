import { createClient } from 'npm:@supabase/supabase-js@2';
import { sendEmail } from '../_shared/email.ts';
import { resolvePayoutAccount } from '../_shared/paystack.ts';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const LOOKUPS_PER_HOUR = 6;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

function normalizeNumber(raw: string): string | null {
  const digits = raw.replace(/[^0-9]/g, '');
  const local = digits.length === 9 ? `0${digits}` : digits.length === 12 && digits.startsWith('233') ? `0${digits.slice(3)}` : digits;
  return /^0[0-9]{9}$/.test(local) ? local : null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const authorization = req.headers.get('Authorization');
  if (!authorization) return json({ error: 'You need to be signed in.' }, 401);

  let body: { network?: string; number?: string; confirm?: boolean };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }
  const network = body.network ?? '';
  const number = normalizeNumber(body.number ?? '');
  if (!['MTN', 'Vodafone', 'AirtelTigo'].includes(network)) return json({ error: 'Choose a mobile money network.' }, 400);
  if (!number) return json({ error: 'Enter a valid 10-digit mobile money number.' }, 400);

  const userClient = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: authorization } },
  });
  const { data: landlordId, error: idError } = await userClient.rpc('current_landlord_id');
  if (idError) return json({ error: 'Could not verify your account.' }, 500);
  if (!landlordId) return json({ error: 'No landlord profile found for your account.' }, 403);

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: landlord } = await admin
    .from('landlords')
    .select('kyc_status, payout_status, payout_network, payout_momo_number, email, first_name, last_name, legal_first_name, legal_last_name')
    .eq('id', landlordId)
    .is('deleted_at', null)
    .maybeSingle();
  if (!landlord || landlord.kyc_status !== 'approved') {
    return json({ error: 'Your account must be approved before you can add payout details.' }, 403);
  }
  if (landlord.payout_status === 'active' && landlord.payout_network === network && landlord.payout_momo_number === number) {
    return json({ error: 'These are already your payout details.' }, 400);
  }

  const { count } = await admin
    .from('payout_lookup_log')
    .select('id', { count: 'exact', head: true })
    .eq('landlord_id', landlordId)
    .gte('created_at', new Date(Date.now() - 60 * 60 * 1000).toISOString());
  if ((count ?? 0) >= LOOKUPS_PER_HOUR) {
    return json({ error: 'Too many number checks. Please try again in an hour.' }, 429);
  }
  await admin.from('payout_lookup_log').insert({ landlord_id: landlordId });

  const resolution = await resolvePayoutAccount(network, number);
  if (!resolution.ok) {
    return json({ error: 'We could not find a mobile money account for this number and network. Check both and try again.' }, 400);
  }
  if (!body.confirm) return json({ accountName: resolution.accountName });

  const { data, error } = await admin.rpc('create_payout_request', {
    p_landlord_id: landlordId,
    p_network: network,
    p_number: number,
    p_account_name: resolution.accountName,
  });
  if (error) {
    if (error.code === 'CR001') return json({ error: error.message }, 400);
    console.error('create_payout_request failed', error);
    return json({ error: 'Could not submit your payout details. Please try again.' }, 500);
  }

  const result = data as { kind: string; hold_until: string };
  const name = [landlord.legal_first_name ?? landlord.first_name, landlord.legal_last_name ?? landlord.last_name].filter(Boolean).join(' ') || 'A landlord';
  const details = `${network} ${number} (${resolution.accountName})`;
  const isChange = result.kind === 'change';

  await sendEmail(
    landlord.email,
    isChange ? 'Payout details change requested on CasaRentPay' : 'We received your payout details',
    isChange
      ? `Hello,\n\nA change to your payout details was requested on your CasaRentPay account.\n\nNew details: ${details}\n\nFor your security the change is on hold for 24 hours and then needs our approval. Until then your current payout details stay in use.\n\nIf you did not request this, sign in and cancel the request on the Payouts screen, and contact us straight away.\n\nCasaRentPay`
      : `Hello,\n\nWe received your payout details (${details}). They will be reviewed within 1 to 2 business days. Once approved, rent is paid to this mobile money number the next working day.\n\nCasaRentPay`,
  );
  await sendEmail(
    Deno.env.get('ADMIN_NOTIFY_EMAIL'),
    isChange ? 'Landlord payout change needs review' : 'Landlord payout details need review',
    `${name} (${landlord.email ?? 'no email'}) submitted ${isChange ? 'a CHANGE to their' : 'their'} payout details.\n\nNew details: ${details}\nPrevious: ${isChange ? `${landlord.payout_network} ${landlord.payout_momo_number}` : 'none'}\n${isChange ? `On hold until: ${result.hold_until}\n` : ''}\nOpen the admin screen to review.`,
  );

  return json({ status: 'pending', kind: result.kind, holdUntil: result.hold_until });
});
