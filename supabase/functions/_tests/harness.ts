import { registerHooks, createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHmac } from 'node:crypto';

type Row = Record<string, unknown>;
type DbError = { code?: string; message: string };
type Result = { data: unknown; error: DbError | null; count?: number | null };
type RpcHandler = (args: Record<string, unknown> | undefined, auth: string) => Result;
type FetchHandler = (url: string, init: RequestInit) => Response | Promise<Response>;

const require = createRequire(import.meta.url);
const ts = require('typescript') as typeof import('typescript');
const stubUrl = pathToFileURL(fileURLToPath(new URL('./supabaseStub.ts', import.meta.url))).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('npm:@supabase/supabase-js')) return { url: stubUrl, shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith('file:') && url.endsWith('.ts') && !url.includes('/node_modules/')) {
      const source = readFileSync(fileURLToPath(url), 'utf8');
      const output = ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
        fileName: fileURLToPath(url),
      });
      return { format: 'module', source: output.outputText, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

export const ENV: Record<string, string> = {
  SUPABASE_URL: 'http://supabase.test',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
  SUPABASE_ANON_KEY: 'anon-key',
  PAYSTACK_SECRET_KEY: 'sk_test_casarentpay',
  RESEND_API_KEY: 're_test_casarentpay',
  ADMIN_NOTIFY_EMAIL: 'admin@casarentpay.test',
  CRON_SECRET: 'cron-secret-test',
};

const env = new Map<string, string>(Object.entries(ENV));
const servedHandlers: ((req: Request) => Promise<Response>)[] = [];

(globalThis as unknown as { Deno: unknown }).Deno = {
  env: {
    get: (key: string) => env.get(key),
    set: (key: string, value: string) => env.set(key, value),
    delete: (key: string) => env.delete(key),
  },
  serve: (handler: (req: Request) => Promise<Response>) => {
    servedHandlers.push(handler);
    return { finished: Promise.resolve() };
  },
};

export function setEnv(key: string, value: string | undefined) {
  if (value === undefined) env.delete(key);
  else env.set(key, value);
}

export function resetEnv() {
  env.clear();
  for (const [k, v] of Object.entries(ENV)) env.set(k, v);
}

export async function loadFunction(relativePath: string): Promise<(req: Request) => Promise<Response>> {
  const before = servedHandlers.length;
  await import(new URL(relativePath, import.meta.url).href);
  const handler = servedHandlers[before];
  if (!handler) throw new Error(`${relativePath} did not call Deno.serve`);
  return handler;
}

export type FetchCall = { url: string; method: string; body: unknown };
export const fetchCalls: FetchCall[] = [];
let fetchHandler: FetchHandler = (url) => {
  throw new Error(`Unexpected fetch to ${url}`);
};

globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  let body: unknown = init.body;
  if (typeof init.body === 'string') {
    try {
      body = JSON.parse(init.body);
    } catch {
      body = init.body;
    }
  }
  fetchCalls.push({ url, method: init.method ?? 'GET', body });
  return fetchHandler(url, init);
}) as typeof fetch;

export function setFetch(handler: FetchHandler) {
  fetchHandler = handler;
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

export type PaystackVerifyData = {
  status: string;
  amount?: number;
  currency?: string;
  reference?: string;
  fees?: number;
  subaccount?: { subaccount_code?: string } | string | null;
};
export type PaystackScript = {
  verify?: Record<string, PaystackVerifyData | 'not_found' | 'unreachable'>;
  charge?: (body: Record<string, unknown>) => Response;
};

export function paystackAndResend(script: PaystackScript): FetchHandler {
  return (url, init) => {
    if (url.startsWith('https://api.resend.com/')) return jsonResponse({ id: 'email_1' });
    const verifyMatch = url.match(/^https:\/\/api\.paystack\.co\/transaction\/verify\/(.+)$/);
    if (verifyMatch) {
      const reference = decodeURIComponent(verifyMatch[1]);
      const entry = script.verify?.[reference];
      if (!entry || entry === 'not_found') {
        return jsonResponse({ status: false, message: 'Transaction reference not found' }, 400);
      }
      if (entry === 'unreachable') throw new TypeError('fetch failed');
      return jsonResponse({ status: true, message: 'Verification successful', data: { reference, ...entry } });
    }
    if (url === 'https://api.paystack.co/charge') {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      if (script.charge) return script.charge(body);
      return jsonResponse({
        status: true,
        message: 'Charge attempted',
        data: { reference: body.reference, status: 'pay_offline', display_text: 'Approve the prompt on your phone' },
      });
    }
    throw new Error(`Unexpected fetch to ${url}`);
  };
}

export function paystackCalls(kind: 'verify' | 'charge'): FetchCall[] {
  return fetchCalls.filter((c) =>
    kind === 'verify' ? c.url.includes('/transaction/verify/') : c.url === 'https://api.paystack.co/charge',
  );
}

export function emailsSent(): { to: string[]; subject: string; text: string }[] {
  return fetchCalls
    .filter((c) => c.url.startsWith('https://api.resend.com/'))
    .map((c) => c.body as { to: string[]; subject: string; text: string });
}

export function signPaystack(rawBody: string, secret = ENV.PAYSTACK_SECRET_KEY): string {
  return createHmac('sha512', secret).update(rawBody).digest('hex');
}

const yieldTurn = () => new Promise<void>((resolve) => setImmediate(resolve));
const clone = <T>(value: T): T => structuredClone(value);

type Filter = (row: Row) => boolean;

class FakeQuery implements PromiseLike<Result> {
  private op: 'select' | 'insert' | 'update' | 'delete' = 'select';
  private filters: Filter[] = [];
  private values: Row | Row[] | null = null;
  private returning = false;
  private head = false;
  private count = false;
  private mode: 'many' | 'single' | 'maybeSingle' = 'many';
  private orderBy: { column: string; ascending: boolean } | null = null;
  private max: number | null = null;
  private db: FakeDb;
  private table: string;

  constructor(db: FakeDb, table: string) {
    this.db = db;
    this.table = table;
  }

  select(_columns?: string, options?: { count?: string; head?: boolean }) {
    if (this.op === 'select') {
      this.head = Boolean(options?.head);
      this.count = Boolean(options?.count);
    } else {
      this.returning = true;
    }
    return this;
  }

  insert(values: Row | Row[]) {
    this.op = 'insert';
    this.values = values;
    return this;
  }

  update(values: Row) {
    this.op = 'update';
    this.values = values;
    return this;
  }

  delete() {
    this.op = 'delete';
    return this;
  }

  eq(column: string, value: unknown) {
    this.filters.push((r) => r[column] === value);
    return this;
  }

  neq(column: string, value: unknown) {
    this.filters.push((r) => r[column] !== value);
    return this;
  }

  is(column: string, value: null) {
    this.filters.push((r) => (value === null ? r[column] == null : r[column] === value));
    return this;
  }

  in(column: string, values: unknown[]) {
    this.filters.push((r) => values.includes(r[column]));
    return this;
  }

  not(column: string, operator: string, value: unknown) {
    if (operator !== 'is' || value !== null) throw new Error(`Fake supports only not(col, 'is', null)`);
    this.filters.push((r) => r[column] != null);
    return this;
  }

  lt(column: string, value: string) {
    this.filters.push((r) => String(r[column]) < value);
    return this;
  }

  gte(column: string, value: string) {
    this.filters.push((r) => String(r[column]) >= value);
    return this;
  }

  order(column: string, options?: { ascending?: boolean }) {
    this.orderBy = { column, ascending: options?.ascending !== false };
    return this;
  }

  limit(n: number) {
    this.max = n;
    return this;
  }

  single() {
    this.mode = 'single';
    return this;
  }

  maybeSingle() {
    this.mode = 'maybeSingle';
    return this;
  }

  then<A = Result, B = never>(
    onFulfilled?: ((value: Result) => A | PromiseLike<A>) | null,
    onRejected?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): Promise<A | B> {
    return this.run().then(onFulfilled, onRejected);
  }

  private shape(rows: Row[]): Result {
    if (this.mode === 'single') {
      if (rows.length !== 1) return { data: null, error: { code: 'PGRST116', message: 'Expected one row' } };
      return { data: clone(rows[0]), error: null };
    }
    if (this.mode === 'maybeSingle') {
      if (rows.length > 1) return { data: null, error: { code: 'PGRST116', message: 'Expected at most one row' } };
      return { data: rows[0] ? clone(rows[0]) : null, error: null };
    }
    return { data: clone(rows), error: null };
  }

  private async run(): Promise<Result> {
    await yieldTurn();
    const injected = this.db.errorFor?.(this.table, this.op);
    if (injected) return { data: null, error: injected };
    const rows = this.db.rows(this.table);
    const matches = rows.filter((r) => this.filters.every((f) => f(r)));

    if (this.op === 'select') {
      let out = [...matches];
      if (this.orderBy) {
        const { column, ascending } = this.orderBy;
        out.sort(
          (a, b) => (String(a[column]) < String(b[column]) ? -1 : String(a[column]) > String(b[column]) ? 1 : 0) * (ascending ? 1 : -1),
        );
      }
      if (this.max !== null) out = out.slice(0, this.max);
      this.db.log.push({ table: this.table, op: 'select' });
      if (this.head) return { data: null, error: null, count: this.count ? out.length : null };
      return this.shape(out);
    }

    if (this.op === 'update') {
      for (const row of matches) Object.assign(row, clone(this.values as Row));
      this.db.log.push({ table: this.table, op: 'update', values: clone(this.values as Row), matched: matches.length });
      return this.returning ? this.shape(matches) : { data: null, error: null };
    }

    if (this.op === 'delete') {
      const removed = matches.length;
      this.db.tables[this.table] = rows.filter((r) => !matches.includes(r));
      this.db.log.push({ table: this.table, op: 'delete', matched: removed });
      return { data: null, error: null };
    }

    const incoming = (Array.isArray(this.values) ? this.values : [this.values as Row]).map((v) => ({
      id: crypto.randomUUID(),
      created_at: new Date().toISOString(),
      flagged_at: null,
      ...clone(v),
    }));
    for (const row of incoming) {
      this.db.beforeInsert?.(this.table, row);
      const violation = this.db.uniqueViolation(this.table, row);
      if (violation) {
        this.db.log.push({ table: this.table, op: 'insert_rejected', values: clone(row), matched: 0 });
        return { data: null, error: violation };
      }
      rows.push(row);
    }
    this.db.log.push({ table: this.table, op: 'insert', values: clone(incoming[0]), matched: incoming.length });
    return this.returning ? this.shape(incoming) : { data: null, error: null };
  }
}

export type LogEntry = { table: string; op: string; values?: Row; matched?: number };

export class FakeDb {
  tables: Record<string, Row[]> = {};
  rpcs: Record<string, RpcHandler> = {};
  log: LogEntry[] = [];
  beforeInsert?: (table: string, row: Row) => void;
  errorFor?: (table: string, op: string) => DbError | null;

  rows(table: string): Row[] {
    if (!this.tables[table]) this.tables[table] = [];
    return this.tables[table];
  }

  seed(table: string, ...rows: Row[]): Row[] {
    const target = this.rows(table);
    const added = rows.map((r) => ({ id: crypto.randomUUID(), created_at: new Date().toISOString(), ...r }));
    target.push(...added);
    return added;
  }

  find(table: string, id: unknown): Row | undefined {
    return this.rows(table).find((r) => r.id === id);
  }

  uniqueViolation(table: string, row: Row): DbError | null {
    if (table === 'rent_reminder_log') {
      const clash = this.rows(table).some(
        (r) => r.tenant_id === row.tenant_id && r.paid_for_month === row.paid_for_month && r.occasion === row.occasion,
      );
      return clash
        ? { code: '23505', message: 'duplicate key value violates unique constraint "rent_reminder_log_once"' }
        : null;
    }
    if (table !== 'payments' || row.status !== 'pending' || row.flagged_at != null) return null;
    const clash = this.rows('payments').some(
      (r) => r.status === 'pending' && r.flagged_at == null && r.room_id === row.room_id && r.paid_for_month === row.paid_for_month,
    );
    return clash
      ? { code: '23505', message: 'duplicate key value violates unique constraint "payments_one_pending_per_room_month"' }
      : null;
  }

  client(key: string, options?: { global?: { headers?: Record<string, string> } }) {
    const auth = options?.global?.headers?.Authorization ?? `key:${key}`;
    return {
      from: (table: string) => new FakeQuery(this, table),
      rpc: async (name: string, args?: Record<string, unknown>) => {
        await yieldTurn();
        const handler = this.rpcs[name];
        if (!handler) return { data: null, error: { message: `No fake rpc ${name}` } };
        return handler(args, auth);
      },
    };
  }

  install() {
    (globalThis as unknown as { __casaFakeSupabase: FakeDb }).__casaFakeSupabase = this;
    return this;
  }
}

export function resetWorld(): FakeDb {
  fetchCalls.length = 0;
  resetEnv();
  setFetch((url) => {
    throw new Error(`Unexpected fetch to ${url}`);
  });
  return new FakeDb().install();
}

export function minutesAgo(minutes: number): string {
  return new Date(Date.now() - minutes * 60_000).toISOString();
}
