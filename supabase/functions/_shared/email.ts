const FROM_ADDRESS = 'CasaRentPay <notifications@casarentpay.app>';
const TIMEOUT_MS = 10_000;

export async function sendEmail(to: string | null | undefined, subject: string, text: string): Promise<boolean> {
  const apiKey = Deno.env.get('RESEND_API_KEY');
  if (!apiKey) {
    console.error('RESEND_API_KEY is not set - email not sent', { subject });
    return false;
  }
  if (!to) {
    console.error('No recipient address - email not sent', { subject });
    return false;
  }
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM_ADDRESS, to: [to], subject, text }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      console.error('Resend rejected email', { status: res.status, body: await res.text(), subject });
      return false;
    }
    return true;
  } catch (e) {
    console.error('Email send failed', { subject, error: e instanceof Error ? e.message : String(e) });
    return false;
  }
}
