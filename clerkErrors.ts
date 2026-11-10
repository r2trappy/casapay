// Turns a raw Clerk error into a message worth showing a user. Clerk's
// short `errors[0].message` is frequently a near-useless fragment (e.g.
// "is unknown", "is incorrect", "is invalid") meant to be read alongside a
// field name in Clerk's own hosted UI - `longMessage` has the actual
// sentence. A handful of the most common failures get an even friendlier,
// specific translation on top of that; everything else falls back to
// longMessage, then message, then the caller's fallback text.
//
// Codes below marked (live) were reproduced directly against this
// project's real Clerk instance while building this - the exact code,
// message and longMessage were captured, not guessed. Codes marked
// (documented) are Clerk's standard, stable error codes for that
// situation but weren't independently reproduced here (form_identifier_exists
// needs a real verified duplicate account; verification_expired needs
// waiting out a real code's expiry window) - if the code name is ever
// slightly off, callers still safely fall through to longMessage, so
// nothing breaks silently.
//
// Never pass the password itself into this function or anything it logs -
// only Clerk's error objects, which don't carry the password value.
export type ClerkErrorInfo = {
  message: string;
  isEmailAlreadyRegistered: boolean;
};

function suggestionText(err: any): string {
  const suggestions = err?.errors?.[0]?.meta?.zxcvbn?.suggestions;
  if (!Array.isArray(suggestions) || suggestions.length === 0) return '';
  return ' ' + suggestions.map((s: any) => s.message).filter(Boolean).join(' ');
}

const FIELD_LABELS: Record<string, string> = {
  email_address: 'email address',
  password: 'password',
  phone_number: 'phone number',
  first_name: 'first name',
  last_name: 'last name',
  username: 'username',
};

export function missingFieldsMessage(fields: string[]): string {
  const labels = fields.map(f => FIELD_LABELS[f] ?? f.replace(/_/g, ' '));
  if (labels.length === 0) return 'We could not finish creating your account. Please try again.';
  return `We still need your ${labels.join(' and ')} to finish creating your account.`;
}

function userFacing(text: string | undefined, fallback: string): string {
  if (!text || /dashboard|clerk/i.test(text)) return fallback;
  return text;
}

export function clerkErrorMessage(err: any, fallback: string): ClerkErrorInfo {
  const first = err?.errors?.[0];
  if (!first) {
    // No structured Clerk error at all - still log the full object (not a
    // password) so an unexpected shape is diagnosable from the console.
    console.error('Unrecognized auth error (no errors[] array):', err);
    return { message: err?.message ?? fallback, isEmailAlreadyRegistered: false };
  }

  switch (first.code) {
    // --- password (live) ---
    case 'form_password_length_too_short':
      return { message: `Password must be at least 8 characters.`, isEmailAlreadyRegistered: false };
    case 'form_password_not_strong_enough':
      return { message: `That password is too easy to guess.${suggestionText(err)}`, isEmailAlreadyRegistered: false };
    case 'form_password_pwned':
      return {
        message: 'That password has appeared in a known data breach. Please choose a different one.',
        isEmailAlreadyRegistered: false,
      };

    // --- identity (live: form_param_format_invalid; documented: form_identifier_exists) ---
    case 'form_param_format_invalid':
      return { message: 'Enter a valid email address.', isEmailAlreadyRegistered: false };
    case 'form_identifier_exists':
      return { message: 'An account with that email already exists.', isEmailAlreadyRegistered: true };

    // --- verification code (live: form_code_incorrect; documented: expiry) ---
    case 'form_code_incorrect':
      return { message: 'That code is incorrect. Check the digits and try again.', isEmailAlreadyRegistered: false };
    case 'verification_expired':
    case 'verification_failed':
      return { message: 'That code has expired. Request a new one and try again.', isEmailAlreadyRegistered: false };

    case 'too_many_requests':
    case 'rate_limit_exceeded':
      return { message: 'Too many attempts. Please wait a minute and try again.', isEmailAlreadyRegistered: false };
    case 'form_password_incorrect':
      return { message: 'Incorrect email or password.', isEmailAlreadyRegistered: false };
    case 'form_identifier_not_found':
      return { message: 'No account found with that email. Check the address or create an account.', isEmailAlreadyRegistered: false };
    case 'session_exists':
      return { message: 'You are already signed in. Please refresh the page.', isEmailAlreadyRegistered: false };

    // --- anything else: Clerk's own longMessage is always more complete
    // than message, so prefer it; log the full error for diagnosis.
    default:
      console.error('Unhandled Clerk error code:', first.code, err);
      return { message: userFacing(first.longMessage || first.message, fallback), isEmailAlreadyRegistered: false };
  }
}
