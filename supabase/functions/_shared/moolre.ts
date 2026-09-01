// Thin client for the Moolre Collections API (https://docs.moolre.com/ai/).
const MOOLRE_BASE_URL = 'https://api.moolre.com/open';

const MOMO_CHANNEL: Record<string, string> = {
  MTN: '13',
  Vodafone: '6',
  AirtelTigo: '7',
};

function authHeaders() {
  const apiUser = Deno.env.get('MOOLRE_API_USER');
  const apiPubkey = Deno.env.get('MOOLRE_API_PUBKEY');
  if (!apiUser || !apiPubkey) throw new Error('Moolre API credentials are not configured.');
  return {
    'X-API-USER': apiUser,
    'X-API-PUBKEY': apiPubkey,
    'Content-Type': 'application/json',
  };
}

export function momoChannel(provider: string): string {
  const channel = MOMO_CHANNEL[provider];
  if (!channel) throw new Error(`Unsupported mobile money provider: ${provider}`);
  return channel;
}

// Ghana local numbers are stored in the app without the leading 0 (the UI
// shows a fixed +233 prefix); Moolre expects the 0-prefixed local format.
export function toLocalMsisdn(momoNumber: string): string {
  return momoNumber.startsWith('0') ? momoNumber : `0${momoNumber}`;
}

export type MoolreResponse<T = unknown> = {
  status: number | string;
  code: string;
  message: string | null;
  data: T;
  go: string | null;
};

export async function initiateCollection(params: {
  channel: string;
  payer: string;
  amount: string;
  externalref: string;
  otpcode?: string;
}): Promise<MoolreResponse<string>> {
  const accountnumber = Deno.env.get('MOOLRE_ACCOUNT_NUMBER');
  if (!accountnumber) throw new Error('MOOLRE_ACCOUNT_NUMBER is not configured.');

  const res = await fetch(`${MOOLRE_BASE_URL}/transact/payment`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({
      type: 1,
      currency: 'GHS',
      accountnumber,
      ...params,
    }),
  });
  return res.json();
}

// Sends rent-reminder SMS via Moolre's SMS API. Uses a separate auth header
// (X-API-VASKEY, not the X-API-USER/X-API-PUBKEY pair used for payments) and
// requires a sender ID pre-approved on app.moolre.com — see MOOLRE_SMS_VASKEY
// / MOOLRE_SMS_SENDER_ID. The exact `messages` object field names
// (recipient/message/ref) are the docs' stated names but unconfirmed by a
// live call as of writing — verify against the first real response.
export async function sendSms(messages: { recipient: string; message: string; ref?: string }[]): Promise<MoolreResponse> {
  const vaskey = Deno.env.get('MOOLRE_SMS_VASKEY');
  const senderid = Deno.env.get('MOOLRE_SMS_SENDER_ID');
  if (!vaskey || !senderid) throw new Error('Moolre SMS credentials are not configured.');

  const res = await fetch(`${MOOLRE_BASE_URL}/sms/send`, {
    method: 'POST',
    headers: {
      'X-API-VASKEY': vaskey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ type: 1, senderid, messages }),
  });
  return res.json();
}

export async function checkStatus(externalref: string): Promise<MoolreResponse<{
  txstatus: number;
  transactionid: string;
  externalref: string;
  amount: string;
}>> {
  const accountnumber = Deno.env.get('MOOLRE_ACCOUNT_NUMBER');
  if (!accountnumber) throw new Error('MOOLRE_ACCOUNT_NUMBER is not configured.');

  const res = await fetch(`${MOOLRE_BASE_URL}/transact/status`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({
      type: 1,
      idtype: 1, // look up by our externalref, not Moolre's internal id
      id: externalref,
      accountnumber,
    }),
  });
  return res.json();
}
