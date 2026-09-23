// Turns a raw Supabase/Postgres error into a message safe to show a user.
//
// Unlike Clerk's errors (clerkErrors.ts), a Postgres error's raw `message`
// is NOT safe to display as-is - it routinely includes real column,
// table, and constraint names ("Could not find the 'full_name' column of
// 'tenants' in the schema cache", "duplicate key value violates unique
// constraint \"tenants_clerk_user_id_key\""). That's exactly the failure
// mode that shipped to a real user this session (a schema rename left
// tenant sign-in querying a column that no longer existed, and the raw
// Postgres error surfaced verbatim on her screen instead of anything
// actionable). So the default here is the opposite of clerkErrors.ts: an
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
  console.error('Supabase error:', error);

  switch (error.code) {
    case '23505': // unique_violation
      return 'That already exists - check for a duplicate.';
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
