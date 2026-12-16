// Verifies a tenant's or landlord's identity: looks up their Ghana Card
// with Dojah, checks the submitted selfie is a live capture, and confirms
// that selfie's face matches the photo on the card. Called by the app with
// the Supabase anon key — the Dojah secret key stays server-side.
//
// The caller's role/identity always comes from their own Supabase Auth JWT
// (via current_tenant_id/current_landlord_id), never from the request body -
// otherwise anyone with the anon key could mark an arbitrary tenant or
// landlord as verified.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { lookupGhanaCard, checkLiveness, compareFaceToId } from '../_shared/dojah.ts';
import { OutcomeUnknownError } from '../_shared/http.ts';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

// Dojah bills each of the three calls below per request, so a resubmit
// isn't free - these cooldowns stop a flaky client (or a direct call with
// the anon key) from hammering it. A verification actually in flight is
// blocked outright; a finished attempt (approved/rejected) can be retried
// once the shorter cooldown passes.
const PENDING_COOLDOWN_MINUTES = 2;
const RETRY_COOLDOWN_MINUTES = 5;

const GHANA_CARD_PATTERN = /^GHA-\d{9}-\d$/;
// A base64 JPEG at reasonable phone-camera quality comfortably fits under
// this; it exists only to reject an obviously wrong/oversized payload
// before spending a Dojah call on it.
const MAX_IMAGE_BASE64_LENGTH = 8_000_000;

const FACE_MATCH_MIN_CONFIDENCE = 60; // Dojah's own documented "successful match" floor.

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

type Role = 'tenant' | 'landlord';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (Deno.env.get('DOJAH_ENABLED') !== 'true') {
    return json({ error: 'Automated verification is not available right now.' }, 503);
  }

  let body: {
    role?: Role;
    ghanaCardNumber?: string;
    idImageBase64?: string;
    selfieImageBase64?: string;
  };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }

  const { role, idImageBase64, selfieImageBase64 } = body;
  const ghanaCardNumber = body.ghanaCardNumber?.trim().toUpperCase();
  if (role !== 'tenant' && role !== 'landlord') {
    return json({ error: 'role must be "tenant" or "landlord".' }, 400);
  }
  if (!ghanaCardNumber || !idImageBase64 || !selfieImageBase64) {
    return json({ error: 'ghanaCardNumber, idImageBase64 and selfieImageBase64 are required.' }, 400);
  }
  if (!GHANA_CARD_PATTERN.test(ghanaCardNumber)) {
    return json({ error: 'Enter a valid Ghana Card number, e.g. GHA-123456789-0.' }, 400);
  }
  if (idImageBase64.length > MAX_IMAGE_BASE64_LENGTH || selfieImageBase64.length > MAX_IMAGE_BASE64_LENGTH) {
    return json({ error: 'Image is too large. Please try again.' }, 400);
  }

  const table = role === 'tenant' ? 'tenants' : 'landlords';

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  );
  const userClient = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  });
  const { data: callerId, error: callerError } = await userClient.rpc(
    role === 'tenant' ? 'current_tenant_id' : 'current_landlord_id',
  );
  if (callerError) return json({ error: 'Could not verify your account.' }, 500);
  if (!callerId) return json({ error: `No ${role} profile found for your account.` }, 403);

  const { data: current, error: currentError } = await supabase
    .from(table)
    .select('kyc_status, kyc_submitted_at')
    .eq('id', callerId)
    .maybeSingle();
  if (currentError || !current) return json({ error: 'Could not load your profile.' }, 500);

  if (current.kyc_status === 'approved') {
    return json({ status: 'approved', message: 'Your identity is already verified.' });
  }
  if (current.kyc_submitted_at) {
    const minutesSinceSubmit = (Date.now() - new Date(current.kyc_submitted_at).getTime()) / 60_000;
    if (current.kyc_status === 'pending' && minutesSinceSubmit < PENDING_COOLDOWN_MINUTES) {
      return json({ error: 'A verification is already in progress. Please wait a moment.' }, 409);
    }
    if (current.kyc_status !== 'pending' && minutesSinceSubmit < RETRY_COOLDOWN_MINUTES) {
      return json({ error: 'Please wait a few minutes before trying verification again.' }, 429);
    }
  }

  const now = new Date().toISOString();
  await supabase.from(table).update({ kyc_status: 'pending', kyc_submitted_at: now }).eq('id', callerId);

  const fail = async (message: string, matchConfidence: number | null = null) => {
    await supabase
      .from(table)
      .update({ kyc_status: 'rejected', kyc_verified_at: null, kyc_match_confidence: matchConfidence })
      .eq('id', callerId);
    return json({ status: 'rejected', message });
  };

  // An unknown outcome (timeout/network error, or a Dojah 5xx) is left as
  // neither approved nor rejected - clearing kyc_submitted_at lets the
  // person retry immediately instead of waiting out the failed-attempt
  // cooldown for something that was never actually assessed.
  const unknown = async (message: string) => {
    await supabase.from(table).update({ kyc_status: null, kyc_submitted_at: null }).eq('id', callerId);
    return json({ status: 'unknown', message }, 502);
  };

  try {
    const lookup = await lookupGhanaCard(ghanaCardNumber);
    if (!lookup.entity?.first_name) {
      return await fail("We couldn't find that Ghana Card number. Please check it and try again.");
    }

    const liveness = await checkLiveness(selfieImageBase64);
    if (!liveness.entity?.face?.detected) {
      return await fail('We couldn’t detect a face in your selfie. Please try again with your face clearly visible.');
    }
    // Fail closed: only an explicit `false` counts as "not a spoof" - a
    // missing/undefined field (an unexpected response shape) is treated
    // the same as a detected spoof, not waved through.
    if (liveness.entity?.liveness?.spoof !== false) {
      return await fail('We couldn’t confirm your selfie was taken live. Try again in good lighting, holding the camera yourself.');
    }

    const faceCompare = await compareFaceToId({
      idImageBase64,
      selfieImageBase64,
      firstName: lookup.entity.first_name,
      lastName: lookup.entity.last_name,
    });
    const confidence = faceCompare.entity?.selfie?.confidence_value ?? null;
    if (!faceCompare.entity?.selfie?.match || (confidence ?? 0) < FACE_MATCH_MIN_CONFIDENCE) {
      return await fail('Your selfie doesn’t match the photo on your Ghana Card. Try again with a clear, well-lit selfie.', confidence);
    }

    await supabase
      .from(table)
      .update({ kyc_status: 'approved', kyc_verified_at: new Date().toISOString(), kyc_match_confidence: confidence })
      .eq('id', callerId);
    return json({ status: 'approved', message: 'Your identity has been verified.' });
  } catch (e) {
    if (e instanceof OutcomeUnknownError) {
      return await unknown('We could not reach the verification service. Please try again.');
    }
    return await unknown((e as Error).message ?? 'Verification failed. Please try again.');
  }
});
