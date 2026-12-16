// Turns a raw Supabase/Postgres error into a message safe to show a user.
//
// A Postgres error's raw `message`
// is NOT safe to display as-is - it routinely includes real column,
// table, and constraint names ("Could not find the 'full_name' column of
// 'tenants' in the schema cache", "duplicate key value violates unique
// constraint \"tenants_clerk_user_id_key\""). That's exactly the failure
// mode that shipped to a real user this session (a schema rename left
// tenant sign-in querying a column that no longer existed, and the raw
// Postgres error surfaced verbatim on her screen instead of anything
// actionable). So an
// unrecognized error code falls back to a generic, safe message - never
// the raw text - while still logging the full error object for debugging.
// supabase.functions.invoke()'s error.message is *always* the literal
// string "Edge Function returned a non-2xx status code" for a non-2xx
// response - never the function's own JSON error body. That body (e.g.
// { error: "Amount exceeds the remaining balance..." }) only lives on
// error.context, which is the raw, still-unread Response object. Without
// this, every Edge Function's own carefully-written error message is
// silently replaced by that generic transport-level string.
export async function edgeFunctionErrorMessage(error: any, fallback: string): Promise<string> {
  if (!error) return fallback;
  console.error('Edge Function error:', error);
  try {
    const body = await error.context?.json?.();
    if (typeof body?.error === 'string') return body.error;
    if (typeof body?.message === 'string') return body.message;
  } catch {
    // Response body wasn't JSON (or was already consumed) - fall through.
  }
  return fallback;
}

export function supabaseErrorMessage(error: any, fallback: string): string {
  if (!error) return fallback;
  console.error('Supabase error:', { code: error.code, message: error.message, details: error.details, hint: error.hint, status: error.status });

  const text = `${error.message ?? ''} ${error.details ?? ''}`;
  if (error.status === 401 || error.code === 'PGRST301' || error.code === 'PGRST302' || error.code === 'PGRST303' || /\bJWT\b/.test(text)) {
    return 'Your session could not be verified. Please sign out and sign in again.';
  }

  switch (error.code) {
    case '23505': // unique_violation
      if (/phone/i.test(text)) return 'That phone number is already registered to another account.';
      if (/user_id/i.test(text)) return 'A profile already exists for this account.';
      return 'That already exists - check for a duplicate.';
    case '22007': // invalid_datetime_format
    case '22008': // datetime_field_overflow
      return 'That date isn\'t valid.';
    case '22P02': // invalid_text_representation
      return 'One of the values entered isn\'t valid.';
    case '23503': // foreign_key_violation
      return 'That record is linked to something else and can\'t be changed right now.';
    case '23502': // not_null_violation
      return 'A required field is missing.';
    case '23514': // check_violation
      return 'One of the values entered isn\'t valid.';
    case '42501': // insufficient_privilege (RLS denial)
      return 'You don\'t have permission to do that.';
    case 'PGRST116': // .single()/.maybeSingle() found no matching row
      return 'That record could not be found.';
    case 'CR001': // raised by our own Postgres functions with a message written for users
      return error.message;
    default:
      return fallback;
  }
}
