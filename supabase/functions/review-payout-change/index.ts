import { createClient } from 'npm:@supabase/supabase-js@2';
import { sendEmail } from '../_shared/email.ts';
import { createSubaccount, resolvePayoutAccount } from '../_shared/paystack.ts';
import { MIN_APPROVAL_REASON_LENGTH, legalNameMatchesResolved } from '../_shared/nameMatch.ts';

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

  let body: { requestId?: string; decision?: string; reason?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }
  if (!body.requestId || (body.decision !== 'approved' && body.decision !== 'rejected')) {
    return json({ error: 'requestId and a decision of approved or rejected are required.' }, 400);
  }

  const userClient = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: authorization } },
  });
  const { data: isAdmin, error: adminError } = await userClient.rpc('is_admin');
  if (adminError) return json({ error: 'Could not verify your account.' }, 500);
  if (!isAdmin) return json({ error: 'Not allowed.' }, 403);
  const { data: userData } = await userClient.auth.getUser();
  const adminId = userData.user?.id;
  if (!adminId) return json({ error: 'Could not verify your account.' }, 401);

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: request } = await admin
    .from('payout_change_requests')
    .select('id, landlord_id, status, network, momo_number, account_name, hold_until')
    .eq('id', body.requestId)
    .maybeSingle();
  if (!request || request.status !== 'pending') return json({ error: 'This request is not waiting for review.' }, 400);

  if (body.decision === 'rejected') {
    const { data, error } = await admin.rpc('reject_payout_request', {
      p_request_id: request.id,
      p_admin_id: adminId,
      p_reason: body.reason ?? '',
    });
    if (error) {
      if (error.code === 'CR001') return json({ error: error.message }, 400);
      console.error('reject_payout_request failed', error);
      return json({ error: 'Could not save the decision. Please try again.' }, 500);
    }
    const landlord = data as { email: string | null };
    await sendEmail(
      landlord.email,
      'Your payout details were not approved',
      `Hello,\n\nWe could not approve the payout details you submitted.\n\nReason: ${(body.reason ?? '').trim()}\n\nYour previous payout details, if any, stay in use. You can submit new details from the Payouts screen.\n\nCasaRentPay`,
    );
    return json({ ok: true });
  }

  if (new Date(request.hold_until).getTime() > Date.now()) {
    return json({ error: `This change is on hold until ${new Date(request.hold_until).toUTCString()}.` }, 409);
  }

  const resolution = await resolvePayoutAccount(request.network, request.momo_number);
  if (!resolution.ok) {
    return json({ error: `Paystack could not resolve this number now: ${resolution.error}. Approval is blocked.`, code: 'payout_unresolved' }, 409);
  }
  if (resolution.accountName.trim().toLowerCase() !== String(request.account_name).trim().toLowerCase()) {
    return json({ error: `The account name changed from "${request.account_name}" to "${resolution.accountName}". Reject this request and ask the landlord to submit again.`, code: 'payout_name_changed' }, 409);
  }

  const { data: owner } = await admin
    .from('landlords')
    .select('legal_first_name, legal_last_name, first_name, last_name')
    .eq('id', request.landlord_id)
    .maybeSingle();
  const nameMatches = legalNameMatchesResolved(owner?.legal_first_name ?? owner?.first_name, owner?.legal_last_name ?? owner?.last_name, resolution.accountName);
  const approvalNote = (body.reason ?? '').trim();
  if (!nameMatches && approvalNote.length < MIN_APPROVAL_REASON_LENGTH) {
    return json({ error: `The wallet name does not match the landlord's legal name. Enter a reason of at least ${MIN_APPROVAL_REASON_LENGTH} characters to approve.`, code: 'name_mismatch_reason_required' }, 400);
  }

  const created = await createSubaccount({
    businessName: resolution.accountName,
    bankCode: resolution.bankCode,
    accountNumber: request.momo_number,
    description: `CasaRentPay landlord ${request.landlord_id}`,
  });
  if (!created.ok) {
    console.error('Subaccount creation failed', { requestId: request.id, error: created.error });
    return json({ error: `Paystack could not create the payout account: ${created.error}. Nothing was changed.`, code: 'subaccount_failed' }, 502);
  }

  if (!nameMatches) {
    const { error: noteError } = await admin.from('payout_change_requests').update({ approval_note: approvalNote }).eq('id', request.id);
    if (noteError) {
      console.error('Could not store the approval reason', { requestId: request.id, subaccount: created.code, noteError });
      return json({ error: 'Could not save the approval reason. Nothing was approved. Please try again.' }, 500);
    }
  }

  const { data, error } = await admin.rpc('approve_payout_request', {
    p_request_id: request.id,
    p_admin_id: adminId,
    p_subaccount_code: created.code,
  });
  if (error) {
    if (!nameMatches) await admin.from('payout_change_requests').update({ approval_note: null }).eq('id', request.id);
    if (error.code === 'CR001') return json({ error: error.message }, 400);
    console.error('approve_payout_request failed', { requestId: request.id, subaccount: created.code, error });
    return json({ error: 'Could not save the decision. Please try again.' }, 500);
  }

  const landlord = data as { email: string | null };
  await sendEmail(
    landlord.email,
    'Your payout details are approved',
    `Hello,\n\nYour payout details are approved: ${request.network} ${request.momo_number} (${resolution.accountName}). Rent is paid to this mobile money number the next working day.\n\nCasaRentPay`,
  );
  await sendEmail(
    Deno.env.get('ADMIN_NOTIFY_EMAIL'),
    'Payout details approved',
    `Payout details for landlord ${request.landlord_id} were approved: ${request.network} ${request.momo_number} (${resolution.accountName}). New subaccount: ${created.code}.`,
  );
  return json({ ok: true });
});
