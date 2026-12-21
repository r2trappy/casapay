export type MfaFactor = { id: string; factor_type: string; status: string; friendly_name?: string | null };
export type GateState = 'enroll' | 'challenge' | 'ready';

export const verifiedTotpFactors = <T extends MfaFactor>(factors: readonly T[] | null | undefined): T[] =>
  (factors ?? []).filter(f => f.factor_type === 'totp' && f.status === 'verified');

export const unverifiedTotpFactors = <T extends MfaFactor>(factors: readonly T[] | null | undefined): T[] =>
  (factors ?? []).filter(f => f.factor_type === 'totp' && f.status !== 'verified');

export function chooseGateState(factors: readonly MfaFactor[] | null | undefined, currentLevel: string | null | undefined): GateState {
  if (verifiedTotpFactors(factors).length === 0) return 'enroll';
  return currentLevel === 'aal2' ? 'ready' : 'challenge';
}

export const canRemoveFactor = (factors: readonly MfaFactor[] | null | undefined, factorId: string): boolean => {
  const verified = verifiedTotpFactors(factors);
  return verified.length > 1 && verified.some(f => f.id === factorId);
};

export const cleanCode = (raw: string): string => raw.replace(/\s+/g, '');

export const isValidCode = (raw: string): boolean => /^\d{6}$/.test(cleanCode(raw));

export const newFactorName = (now: number, random: number): string =>
  `Authenticator ${now.toString(36)}${Math.floor(random * 1296).toString(36).padStart(2, '0')}`;

type ErrorLike = { code?: string; status?: number; message?: string } | null | undefined;

export function mfaErrorMessage(error: ErrorLike, fallback: string): string {
  const code = error?.code ?? '';
  const status = error?.status;
  if (code === 'mfa_verification_failed') return 'That code is not correct, or it has expired. Wait for a new code in your authenticator app and try again.';
  if (code === 'mfa_challenge_expired') return 'That code request timed out. Enter a fresh code from your authenticator app.';
  if (code === 'mfa_factor_not_found') return 'That authenticator is no longer set up. Go back and start again.';
  if (code === 'over_request_rate_limit' || code === 'over_email_send_rate_limit' || status === 429) return 'Too many attempts. Wait a minute and try again.';
  if (code === 'mfa_factor_name_conflict') return 'An authenticator with that name already exists. Try again.';
  if (code === 'insufficient_aal') return 'Enter a code from your authenticator app first, then try again.';
  if (code === 'session_not_found' || code === 'refresh_token_not_found' || status === 401) return 'Your session has ended. Sign out and sign in again.';
  return fallback;
}

export function qrSvgDataUri(qr: string | null | undefined): string {
  if (!qr) return '';
  let svg = qr.trim();
  const match = /^data:image\/svg\+xml(;[^,]*)?,/i.exec(svg);
  if (match) {
    const payload = svg.slice(match[0].length);
    if (/;base64/i.test(match[1] ?? '')) {
      try {
        svg = atob(payload);
      } catch {
        return '';
      }
    } else if (/%[0-9a-f]{2}/i.test(payload)) {
      try {
        svg = decodeURIComponent(payload);
      } catch {
        svg = payload;
      }
    } else {
      svg = payload;
    }
  }
  if (!/^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(svg)) return '';
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}
