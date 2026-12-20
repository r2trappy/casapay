type ClientOptions = { global?: { headers?: Record<string, string> } };

type FakeFactory = { client: (key: string, options?: ClientOptions) => unknown };

export class SupabaseClient {}

export function createClient(_url: string, key: string, options?: ClientOptions): unknown {
  const factory = (globalThis as unknown as { __casaFakeSupabase?: FakeFactory }).__casaFakeSupabase;
  if (!factory) throw new Error('Fake Supabase is not installed');
  return factory.client(key, options);
}
