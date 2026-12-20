import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const LABELS: Record<string, string> = {
  card_front: 'Ghana Card front',
  card_back: 'Ghana Card back',
  selfie: 'Selfie',
  ownership: 'Proof of ownership / authority to let',
};

const SIGNED_URL_SECONDS = 300;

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

  let body: { landlordId?: string; kinds?: string[] };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }
  if (!body.landlordId) return json({ error: 'landlordId is required.' }, 400);
  const kinds = Array.isArray(body.kinds) ? body.kinds : [];

  const userClient = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: authorization } },
  });
  const { data: entries, error } = await userClient.rpc('admin_log_document_views', {
    p_landlord_id: body.landlordId,
    p_kinds: kinds,
  });
  if (error) {
    if (error.code === '42501') return json({ error: 'Not allowed.' }, 403);
    if (error.code === 'CR001') return json({ error: error.message }, 400);
    console.error('admin_log_document_views failed', error);
    return json({ error: 'Could not open the documents.' }, 500);
  }

  const rows = (entries ?? []) as { kind: string; path: string }[];
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: signed, error: signError } = await admin.storage
    .from('kyc-documents')
    .createSignedUrls(rows.map(r => r.path), SIGNED_URL_SECONDS);
  if (signError || !signed) {
    console.error('createSignedUrls failed', signError);
    return json({ error: 'Could not open the documents.' }, 500);
  }

  const documents = rows
    .map((r, i) => ({ kind: r.kind, label: LABELS[r.kind] ?? r.kind, url: signed[i]?.signedUrl ?? '' }))
    .filter(d => d.url);
  return json({ documents, expiresInSeconds: SIGNED_URL_SECONDS });
});
