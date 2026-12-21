import { createClient } from 'npm:@supabase/supabase-js@2';
import { sendEmail } from '../_shared/email.ts';
import { createSubaccount, resolvePayoutAccount } from '../_shared/paystack.ts';
import { validateLandlordDecision } from '../_shared/nameMatch.ts';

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

  let body: { landlordId?: string; decision?: string; reason?: string; idName?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }
  if (!body.landlordId || (body.decision !== 'approved' && body.decision !== 'rejected' && body.decision !== 'more_info' && body.decision !== 'recheck')) {
    return json({ error: 'landlordId and a decision of approved, rejected, more_info or recheck are required.' }, 400);
  }
  if (body.decision === 'rejected' || body.decision === 'more_info') {
    const checked = validateLandlordDecision({ decision: body.decision, reason: body.reason, idName: body.idName, legalFirstName: null, legalLastName: null, momoName: null });
    if (!checked.ok) return json({ error: checked.message, code: checked.code }, 400);
  }
  if (typeof body.idName === 'string' && body.idName.length > 200) {
    return json({ error: 'The name on the Ghana Card is too long.' }, 400);
  }

  const userClient = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: authorization } },
  });
  const { data: isAdmin, error: adminError } = await userClient.rpc('is_admin');
  if (adminError) return json({ error: 'Could not verify your account.' }, 500);
  if (!isAdmin) return json({ error: 'Not allowed.' }, 403);

  let approvalNote = '';
  let idName = '';
  if (body.decision === 'approved' || body.decision === 'recheck') {
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { data: target } = await admin
      .from('landlords')
      .select('kyc_status, payout_network, payout_momo_number, paystack_subaccount_code, legal_first_name, legal_last_name')
      .eq('id', body.landlordId)
      .is('deleted_at', null)
      .maybeSingle();
    if (!target || target.kyc_status !== 'pending') {
      return json({ error: 'This landlord is not awaiting review.' }, 400);
    }
    if (!target.payout_network || !target.payout_momo_number) {
      return json({ error: 'This landlord has no payout details on file.' }, 400);
    }
    const resolution = await resolvePayoutAccount(target.payout_network, target.payout_momo_number);
    await admin.from('landlords').update({
      payout_account_name: resolution.ok ? resolution.accountName : null,
      payout_resolved_at: new Date().toISOString(),
      payout_resolve_error: resolution.ok ? null : resolution.error,
    }).eq('id', body.landlordId);
    if (!resolution.ok) {
      return json({ error: `Paystack could not resolve this payout number: ${resolution.error}. Approval is blocked.`, code: 'payout_unresolved' }, 409);
    }
    if (body.decision === 'recheck') {
      return json({ ok: true, accountName: resolution.accountName });
    }
    const checked = validateLandlordDecision({
      decision: 'approved',
      reason: body.reason,
      idName: body.idName,
      legalFirstName: target.legal_first_name,
      legalLastName: target.legal_last_name,
      momoName: resolution.accountName,
    });
    if (!checked.ok) return json({ error: checked.message, code: checked.code }, 400);
    approvalNote = checked.reason;
    idName = checked.idName;
    if (!target.paystack_subaccount_code) {
      const created = await createSubaccount({
        businessName: resolution.accountName,
        bankCode: resolution.bankCode,
        accountNumber: target.payout_momo_number,
        description: `CasaRentPay landlord ${body.landlordId}`,
      });
      if (!created.ok) {
        console.error('Subaccount creation failed', { landlordId: body.landlordId, error: created.error });
        return json({ error: `Paystack could not create the payout account: ${created.error}. Approval did not go through.`, code: 'subaccount_failed' }, 502);
      }
      const { error: storeError } = await admin.from('landlords').update({ paystack_subaccount_code: created.code }).eq('id', body.landlordId);
      if (storeError) {
        console.error('Could not store the subaccount code', { landlordId: body.landlordId, subaccount: created.code, storeError });
        return json({ error: 'The payout account was created but could not be saved. Try approving again.' }, 500);
      }
    }
  }

  const { data, error } = await userClient.rpc('review_landlord', {
    p_landlord_id: body.landlordId,
    p_decision: body.decision,
    p_reason: body.decision === 'approved' ? approvalNote : (body.reason ?? '').trim(),
    p_id_name: body.decision === 'approved' ? idName : (body.idName ?? '').trim(),
  });
  if (error) {
    if (error.code === '42501') return json({ error: 'Not allowed.' }, 403);
    if (error.code === 'CR001') return json({ error: error.message }, 400);
    console.error('review_landlord failed', error);
    return json({ error: 'Could not save the decision. Please try again.' }, 500);
  }

  if (body.decision === 'approved') {
    const activator = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { error: activateError } = await activator
      .from('landlords')
      .update({ payout_status: 'active', payout_activated_at: new Date().toISOString() })
      .eq('id', body.landlordId);
    if (activateError) console.error('Could not activate payouts - set payout_status manually', { landlordId: body.landlordId, activateError });
  }

  const landlord = data as { email: string | null; first_name: string | null };
  const greeting = landlord.first_name && landlord.first_name !== 'New User' ? `Hello ${landlord.first_name},` : 'Hello,';
  if (body.decision === 'approved') {
    await sendEmail(
      landlord.email,
      'Your CasaRentPay account is approved',
      `${greeting}\n\nYour CasaRentPay landlord account has been approved. Your listings are now visible to tenants and rent is paid to your mobile money the next working day.\n\nThank you,\nCasaRentPay`,
    );
  } else if (body.decision === 'more_info') {
    await sendEmail(
      landlord.email,
      'CasaRentPay needs more information to verify your account',
      `${greeting}\n\nWe have not made a decision on your landlord verification yet because we need more information from you.\n\nWhat we need: ${(body.reason ?? '').trim()}\n\nYou can sign in, add this information and submit your verification again.\n\nThank you,\nCasaRentPay`,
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
