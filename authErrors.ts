export type AuthErrorInfo = {
  message: string;
  isEmailAlreadyRegistered: boolean;
  needsEmailConfirmation: boolean;
};

const info = (message: string, extra: Partial<AuthErrorInfo> = {}): AuthErrorInfo => ({
  message,
  isEmailAlreadyRegistered: false,
  needsEmailConfirmation: false,
  ...extra,
});

export function authErrorMessage(err: any, fallback: string): AuthErrorInfo {
  const code: string | undefined = err?.code;
  const text: string = `${err?.message ?? ''}`.toLowerCase();

  switch (code) {
    case 'user_already_exists':
    case 'email_exists':
      return info('An account with that email already exists.', { isEmailAlreadyRegistered: true });
    case 'invalid_credentials':
      return info('Incorrect email or password.');
    case 'email_not_confirmed':
      return info('Please verify your email first. We can send you a new code.', { needsEmailConfirmation: true });
    case 'otp_expired':
      return info('That code is incorrect or has expired. Request a new one and try again.');
    case 'weak_password':
      return info('That password is too weak. Choose a longer or less common one.');
    case 'same_password':
      return info('Choose a password you have not used before.');
    case 'over_request_rate_limit':
    case 'over_email_send_rate_limit':
    case 'over_sms_send_rate_limit':
      return info('Too many attempts. Please wait a minute and try again.');
    case 'email_address_invalid':
    case 'validation_failed':
      return info('Enter a valid email address.');
    case 'signup_disabled':
    case 'email_provider_disabled':
      return info('Sign-up is not available right now. Please try again later.');
    case 'session_expired':
    case 'session_not_found':
    case 'refresh_token_not_found':
    case 'refresh_token_already_used':
      return info('Your session has expired. Please sign in again.');
    case 'user_not_found':
      return info('No account found with that email.');
    default:
      break;
  }

  if (err?.status === 429 || text.includes('rate limit')) {
    return info('Too many attempts. Please wait a minute and try again.');
  }
  if (text.includes('already registered')) {
    return info('An account with that email already exists.', { isEmailAlreadyRegistered: true });
  }
  if (text.includes('invalid login credentials')) return info('Incorrect email or password.');
  if (text.includes('token has expired') || text.includes('invalid')) {
    return info('That code is incorrect or has expired. Request a new one and try again.');
  }
  if (err?.name === 'AuthRetryableFetchError' || text.includes('failed to fetch') || text.includes('network')) {
    return info('We could not reach the server. Check your connection and try again.');
  }

  console.error('Unhandled auth error:', { code, status: err?.status, message: err?.message });
  return info(fallback);
}
