// Thin client for Arkesel's SMS v2 API (https://developers.arkesel.com/).
import { fetchJson } from './http.ts';

const ARKESEL_BASE_URL = 'https://sms.arkesel.com/api/v2';
// Not retried: a send whose response timed out may still have gone out,
// and a duplicate rent reminder is worse than a missed one (the cron runs
// again next cycle).
const SEND_TIMEOUT_MS = 15_000;

// Arkesel expects recipients in 233XXXXXXXXX format (no leading 0, no +).
// Ghana local numbers are stored in the app without the leading 0 already,
// but callers may pass either form.
export function toArkeselMsisdn(momoNumber: string): string {
  const local = momoNumber.startsWith('0') ? momoNumber.slice(1) : momoNumber;
  return `233${local}`;
}

export type ArkeselResponse = {
  status: string;
  data?: { id: string; credits_used: number };
  message?: string;
};

export async function sendSms(recipients: string[], message: string): Promise<ArkeselResponse> {
  const apiKey = Deno.env.get('ARKESEL_API_KEY');
  const sender = Deno.env.get('ARKESEL_SENDER_ID');
  if (!apiKey || !sender) throw new Error('Arkesel API credentials are not configured.');

  return fetchJson<ArkeselResponse>(
    `${ARKESEL_BASE_URL}/sms/send`,
    {
      method: 'POST',
      headers: {
        'api-key': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ sender, message, recipients }),
    },
    { timeoutMs: SEND_TIMEOUT_MS },
  );
}
