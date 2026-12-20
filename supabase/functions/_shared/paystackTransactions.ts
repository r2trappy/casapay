import { fetchJson } from './http.ts';
import type { PaystackTransaction } from './reconcile.ts';

const PAYSTACK_BASE_URL = 'https://api.paystack.co';

export const TRANSACTIONS_PER_PAGE = 100;
export const MAX_TRANSACTION_PAGES = 20;
const LIST_TIMEOUT_MS = 15_000;
const LIST_RETRIES = 2;

type RawTransaction = {
  reference?: unknown;
  status?: unknown;
  amount?: unknown;
  currency?: unknown;
  paid_at?: unknown;
  created_at?: unknown;
};

type ListResponse = { status: boolean; message?: string; data?: RawTransaction[] };

export type ListedTransactions = { transactions: PaystackTransaction[]; truncated: boolean; pagesRead: number };

const textOrNull = (value: unknown) => (typeof value === 'string' && value !== '' ? value : null);

function toTransaction(raw: RawTransaction): PaystackTransaction | null {
  const reference = textOrNull(raw.reference);
  const amount = typeof raw.amount === 'string' ? Number(raw.amount) : raw.amount;
  if (!reference || typeof amount !== 'number' || !Number.isFinite(amount)) return null;
  return {
    reference,
    status: textOrNull(raw.status) ?? 'unknown',
    amount: Math.round(amount),
    currency: textOrNull(raw.currency),
    paid_at: textOrNull(raw.paid_at),
    created_at: textOrNull(raw.created_at),
  };
}

function secretKey(): string {
  const key = Deno.env.get('PAYSTACK_SECRET_KEY');
  if (!key) throw new Error('PAYSTACK_SECRET_KEY is not set.');
  return key;
}

async function fetchPage(from: string, to: string, page: number, key: string): Promise<RawTransaction[]> {
  const params = new URLSearchParams({ perPage: String(TRANSACTIONS_PER_PAGE), page: String(page), from, to });
  const response = await fetchJson<ListResponse>(
    `${PAYSTACK_BASE_URL}/transaction?${params.toString()}`,
    { method: 'GET', headers: { Authorization: `Bearer ${key}` } },
    { timeoutMs: LIST_TIMEOUT_MS, retries: LIST_RETRIES },
  );
  if (!response.status) throw new Error(`Paystack refused the transaction list: ${response.message ?? 'no message'}`);
  return response.data ?? [];
}

export async function listTransactions(from: string, to: string): Promise<ListedTransactions> {
  const key = secretKey();
  const transactions: PaystackTransaction[] = [];
  for (let page = 1; page <= MAX_TRANSACTION_PAGES; page++) {
    const raw = await fetchPage(from, to, page, key);
    for (const item of raw) {
      const tx = toTransaction(item);
      if (tx) transactions.push(tx);
      else console.error('Skipped a Paystack transaction without a reference or amount');
    }
    if (raw.length < TRANSACTIONS_PER_PAGE) return { transactions, truncated: false, pagesRead: page };
  }
  return { transactions, truncated: true, pagesRead: MAX_TRANSACTION_PAGES };
}
