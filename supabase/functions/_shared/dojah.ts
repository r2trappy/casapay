// Thin client for the Dojah APIs used for ID verification
// (https://docs.dojah.io/api-reference): a Ghana Card (NIA) lookup, a
// selfie liveness check, and a selfie-vs-ID-photo face match. Unlike
// Paystack, Dojah has separate sandbox/production hosts, so the base URL
// is configured via env rather than hardcoded.
import { fetchJson } from './http.ts';

// All three calls below are billed per-request on Dojah's side and none of
// them are safe to retry blind (a lookup retried after a timeout could be
// double-billed, and a retried face-compare re-uploads a full image for no
// benefit) - so, unlike Paystack's verify-transaction call, nothing here
// opts into http.ts's retry option. A timeout surfaces as
// OutcomeUnknownError and is left for the caller to treat as "unknown",
// not "failed".
const CARD_LOOKUP_TIMEOUT_MS = 10_000;
const LIVENESS_TIMEOUT_MS = 20_000;
const FACE_COMPARE_TIMEOUT_MS = 20_000;

function baseUrl(): string {
  const url = Deno.env.get('DOJAH_BASE_URL');
  if (!url) throw new Error('Dojah API is not configured.');
  return url.replace(/\/+$/, '');
}

function authHeaders(): Record<string, string> {
  const secretKey = Deno.env.get('DOJAH_SECRET_KEY');
  const appId = Deno.env.get('DOJAH_APP_ID');
  if (!secretKey || !appId) throw new Error('Dojah API credentials are not configured.');
  return {
    // Dojah wants the raw secret key here, not a "Bearer <key>" value -
    // sending it with a Bearer prefix is rejected with a 401.
    Authorization: secretKey,
    AppId: appId,
    'Content-Type': 'application/json',
  };
}

// Accepts either a raw base64 string or a data: URI (what most RN image
// pickers hand back when asked for base64) and strips the prefix Dojah
// doesn't want.
export function stripBase64Prefix(value: string): string {
  const commaIndex = value.indexOf(',');
  return value.startsWith('data:') && commaIndex !== -1 ? value.slice(commaIndex + 1) : value;
}

export type GhanaCardLookupResponse = {
  entity?: {
    first_name?: string;
    last_name?: string;
    gender?: string;
  };
};

export async function lookupGhanaCard(cardNumber: string): Promise<GhanaCardLookupResponse> {
  return fetchJson<GhanaCardLookupResponse>(
    `${baseUrl()}/api/v1/gh/kyc/card?id=${encodeURIComponent(cardNumber)}`,
    { method: 'GET', headers: authHeaders() },
    { timeoutMs: CARD_LOOKUP_TIMEOUT_MS },
  );
}

// The field names here were confirmed against a live sandbox call, not
// taken from the docs as-is - Dojah's actual response nests a `spoof`
// boolean (true = detected as a spoof, i.e. NOT a live capture) rather
// than the `liveness_check`/`liveness_probability` fields the docs site
// describes.
export type LivenessResponse = {
  entity?: {
    face?: {
      detected?: boolean;
    };
    liveness?: {
      spoof?: boolean;
      confidence?: number;
    };
  };
};

export async function checkLiveness(selfieImageBase64: string): Promise<LivenessResponse> {
  return fetchJson<LivenessResponse>(
    `${baseUrl()}/api/v1/ml/liveness`,
    {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ image: stripBase64Prefix(selfieImageBase64) }),
    },
    { timeoutMs: LIVENESS_TIMEOUT_MS },
  );
}

export type FaceCompareResponse = {
  entity?: {
    selfie?: {
      match?: boolean;
      confidence_value?: number;
    };
  };
};

export async function compareFaceToId(params: {
  idImageBase64: string;
  selfieImageBase64: string;
  firstName?: string;
  lastName?: string;
}): Promise<FaceCompareResponse> {
  return fetchJson<FaceCompareResponse>(
    `${baseUrl()}/api/v1/kyc/photoid/verify`,
    {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({
        photoid_image: stripBase64Prefix(params.idImageBase64),
        selfie_image: stripBase64Prefix(params.selfieImageBase64),
        first_name: params.firstName,
        last_name: params.lastName,
      }),
    },
    { timeoutMs: FACE_COMPARE_TIMEOUT_MS },
  );
}
