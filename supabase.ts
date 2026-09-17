import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL!;
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY!;

// Set by the top-level app component whenever Clerk's session changes (see
// AppScreens in App.tsx), so this one shared client can attach the current
// user's Clerk session token to every request without every one of the
// ~80 call sites across App.tsx needing to know about auth. Supabase's
// third-party-auth support - Clerk configured as a trusted provider in the
// Supabase dashboard/config.toml - verifies this token itself and populates
// auth.jwt() for RLS policies to key off (see the 20260914000001_enable_rls
// migration). Returning null (signed out, or no getter registered yet)
// just falls back to the anon key's own (unauthenticated) claims.
//
// IMPORTANT: do not deploy this until Supabase has been configured to trust
// Clerk's domain (supabase/config.toml [auth.third_party.clerk] pushed) -
// otherwise every request's Authorization header carries a JWT Supabase
// can't verify, and ALL requests fail, not just RLS-protected ones.
let currentTokenGetter: (() => Promise<string | null>) | null = null;
export function setSupabaseTokenGetter(getter: (() => Promise<string | null>) | null) {
  currentTokenGetter = getter;
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  accessToken: async () => {
    if (!currentTokenGetter) return null;
    try {
      return await currentTokenGetter();
    } catch {
      return null;
    }
  },
});
