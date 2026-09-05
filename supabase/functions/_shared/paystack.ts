// Thin client for Paystack's Charge API (https://paystack.com/docs/payments/mobile-money/).
const PAYSTACK_BASE_URL = 'https://api.paystack.co';

const PROVIDER_CODE: Record<string, string> = {
  MTN: 'mtn',
  AirtelTigo: 'tgo',
  Vodafone: 'vod',
};

function authHeaders() {
  const secretKey = Deno.env.get('PAYSTACK_SECRET_KEY');
  if (!secretKey) throw new Error('Paystack API credentials are not configured.');
  return {
    Authorization: `Bearer ${secretKey}`,
    'Content-Type': 'application/json',
  };
}

export function providerCode(provider: string): string {
  const code = PROVIDER_CODE[provider];
  if (!code) throw new Error(`Unsupported mobile money provider: ${provider}`);
  return code;
}

// Ghana local numbers are stored in the app without the leading 0 (the UI
// shows a fixed +233 prefix); Paystack expects the 0-prefixed local format.
export function toLocalMsisdn(momoNumber: string): string {
  return momoNumber.startsWith('0') ? momoNumber : `0${momoNumber}`;
}

// Tenants have no email column — Paystack's Charge API requires one, so this
// synthesizes a deterministic placeholder that's never actually emailed.
export function placeholderEmail(phone: string): string {
  return `${toLocalMsisdn(phone)}@casarentpay.app`;
}

export type PaystackChargeResponse = {
  status: boolean;
  message: string;
  data?: {
    reference: string;
    status: string;
    display_text?: string;
  };
};

export type PaystackVerifyResponse = {
  status: boolean;
  message: string;
  data?: {
    reference: string;
    status: string;
    amount: number;
  };
};

export async function chargeMobileMoney(params: {
  email: string;
  amount: number; // in cedis — converted to pesewas here
  phone: string;
  provider: string;
}): Promise<PaystackChargeResponse> {
  const res = await fetch(`${PAYSTACK_BASE_URL}/charge`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({
      email: params.email,
      amount: Math.round(params.amount * 100),
      currency: 'GHS',
      mobile_money: {
        phone: toLocalMsisdn(params.phone),
        provider: providerCode(params.provider),
      },
    }),
  });
  return res.json();
}

export async function submitOtp(params: { otp: string; reference: string }): Promise<PaystackChargeResponse> {
  const res = await fetch(`${PAYSTACK_BASE_URL}/charge/submit_otp`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(params),
  });
  return res.json();
}

export async function verifyTransaction(reference: string): Promise<PaystackVerifyResponse> {
  const res = await fetch(`${PAYSTACK_BASE_URL}/transaction/verify/${encodeURIComponent(reference)}`, {
    method: 'GET',
    headers: authHeaders(),
  });
  return res.json();
}

// Verifies the x-paystack-signature header: HMAC-SHA512 of the raw request
// body, signed with the secret key. Deno has no crypto.createHmac, so this
// uses the Web Crypto (SubtleCrypto) HMAC equivalent.
export async function verifyWebhookSignature(rawBody: string, signature: string | null): Promise<boolean> {
  if (!signature) return false;
  const secretKey = Deno.env.get('PAYSTACK_SECRET_KEY');
  if (!secretKey) return false;

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secretKey),
    { name: 'HMAC', hash: 'SHA-512' },
    false,
    ['sign'],
  );
  const signatureBytes = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(rawBody));
  const computed = Array.from(new Uint8Array(signatureBytes))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
  return computed === signature;
}
