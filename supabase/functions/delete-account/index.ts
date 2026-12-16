import { createClient } from 'npm:@supabase/supabase-js@2';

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

function propertyPhotoPath(url: string): string | null {
  const marker = '/object/public/property-photos/';
  const i = url.indexOf(marker);
  return i === -1 ? null : decodeURIComponent(url.slice(i + marker.length));
}

type DeleteResult = { user_id: string; tenant_id: string | null; photo_urls: string[] };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const authorization = req.headers.get('Authorization');
  if (!authorization) return json({ error: 'You need to be signed in to delete your account.' }, 401);

  const userClient = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: authorization } },
  });
  const { data: landlordId } = await userClient.rpc('current_landlord_id');
  const { data, error } = await userClient.rpc('delete_my_account');
  if (error) {
    if (error.code === 'CR001') return json({ error: error.message }, 409);
    console.error('delete_my_account failed', error);
    return json({ error: 'Could not delete your account. Please try again.' }, 500);
  }
  const result = data as DeleteResult;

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
  if (landlordId) {
    const { error: verificationError } = await admin.from('landlord_verifications').delete().eq('landlord_id', landlordId);
    if (verificationError) console.error('Verification record cleanup failed - remove manually', { landlordId, verificationError });
    const { data: docs, error: docsListError } = await admin.storage.from('kyc-documents').list(result.user_id);
    const docPaths = (docs ?? []).map(f => `${result.user_id}/${f.name}`);
    const { error: docsRemoveError } = docPaths.length
      ? await admin.storage.from('kyc-documents').remove(docPaths)
      : { error: null };
    if (docsListError || docsRemoveError) {
      console.error('Verification document cleanup failed - remove manually', { userId: result.user_id, docsListError, docsRemoveError });
    }
  }
  const photoPaths = result.photo_urls.map(propertyPhotoPath).filter((p): p is string => p !== null);
  if (photoPaths.length) {
    const { error: photoError } = await admin.storage.from('property-photos').remove(photoPaths);
    if (photoError) console.error('Photo cleanup failed - remove manually', { photoPaths, photoError });
  }

  const { error: deleteUserError } = await admin.auth.admin.deleteUser(result.user_id);
  if (deleteUserError && deleteUserError.status !== 404) {
    console.error('Auth user delete failed', deleteUserError);
    return json({ error: 'Could not finish deleting your account. Please try again.' }, 502);
  }

  return json({ deleted: true });
});
