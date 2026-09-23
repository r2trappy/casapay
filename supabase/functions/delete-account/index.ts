// Deletes the signed-in user's account: anonymises their database rows
// (delete_my_account, one transaction - see the account_deletion migration
// for what is kept and why), removes their storage files, then deletes
// their Clerk user so they can't sign back in to the tombstoned profile.
//
// The caller is identified only by their own Clerk session token: the
// database function runs as that user and reads auth.jwt()->>'sub', so
// nothing in the request body can point it at someone else's account.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { fetchJson } from '../_shared/http.ts';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const CLERK_TIMEOUT_MS = 10_000;
const CLERK_RETRIES = 2; // DELETE is idempotent, so safe to retry

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

// Public URLs look like .../storage/v1/object/public/property-photos/<path>.
function propertyPhotoPath(url: string): string | null {
  const marker = '/object/public/property-photos/';
  const i = url.indexOf(marker);
  return i === -1 ? null : decodeURIComponent(url.slice(i + marker.length));
}

type DeleteResult = { clerk_user_id: string; tenant_id: string | null; photo_urls: string[] };
type ClerkDeleteResponse = { deleted?: boolean; errors?: { code: string }[] };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const authorization = req.headers.get('Authorization');
  if (!authorization) return json({ error: 'You need to be signed in to delete your account.' }, 401);

  const userClient = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: authorization } },
  });
  const { data, error } = await userClient.rpc('delete_my_account');
  if (error) {
    // CR001 messages are written for users (e.g. "You still have tenants
    // in your rooms..."); anything else stays generic.
    if (error.code === 'CR001') return json({ error: error.message }, 409);
    console.error('delete_my_account failed', error);
    return json({ error: 'Could not delete your account. Please try again.' }, 500);
  }
  const result = data as DeleteResult;

  // The database part is already committed, so storage failures are logged
  // for manual cleanup rather than failing the request.
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  if (result.tenant_id) {
    const { data: files, error: listError } = await admin.storage.from('kyc-documents').list(result.tenant_id);
    const paths = (files ?? []).map(f => `${result.tenant_id}/${f.name}`);
    const { error: removeError } = paths.length
      ? await admin.storage.from('kyc-documents').remove(paths)
      : { error: null };
    if (listError || removeError) {
      console.error('KYC document cleanup failed - remove manually', { tenantId: result.tenant_id, listError, removeError });
    }
  }
  const photoPaths = result.photo_urls.map(propertyPhotoPath).filter((p): p is string => p !== null);
  if (photoPaths.length) {
    const { error: photoError } = await admin.storage.from('property-photos').remove(photoPaths);
    if (photoError) console.error('Photo cleanup failed - remove manually', { photoPaths, photoError });
  }

  // Last, so a failure here can simply be retried: delete_my_account finds
  // no profile the second time and just returns the Clerk id again.
  const clerkSecret = Deno.env.get('CLERK_SECRET_KEY');
  if (!clerkSecret) {
    console.error('CLERK_SECRET_KEY is not set');
    return json({ error: 'Could not finish deleting your account. Please try again.' }, 500);
  }
  try {
    const resp = await fetchJson<ClerkDeleteResponse>(
      `https://api.clerk.com/v1/users/${encodeURIComponent(result.clerk_user_id)}`,
      { method: 'DELETE', headers: { Authorization: `Bearer ${clerkSecret}` } },
      { timeoutMs: CLERK_TIMEOUT_MS, retries: CLERK_RETRIES },
    );
    const alreadyGone = resp.errors?.some(e => e.code === 'resource_not_found');
    if (!resp.deleted && !alreadyGone) {
      console.error('Clerk user delete failed', resp);
      return json({ error: 'Could not finish deleting your account. Please try again.' }, 502);
    }
  } catch (e) {
    console.error('Clerk user delete failed', e);
    return json({ error: 'Could not finish deleting your account. Please try again.' }, 502);
  }

  return json({ deleted: true });
});
