// fetch with a hard timeout, and optional retry-with-backoff, for calls to
// third-party APIs (Paystack, Arkesel). Without a timeout, a hanging
// provider holds the Edge Function open until the platform kills it, and
// the caller gets a generic gateway error instead of a clean failure.
//
// Retries are opt-in and must only be used for idempotent requests (GETs
// like Paystack's Verify Transaction). Retrying a POST that creates a charge
// or sends an SMS could charge the tenant or text them twice.

// Thrown when the request may or may not have reached the provider - a
// timeout or network error after sending. Callers that create something
// (a charge) must treat this as "outcome unknown", not "failed".
export class OutcomeUnknownError extends Error {
  constructor(url: string, cause: unknown) {
    super(`No response from ${new URL(url).host}: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = 'OutcomeUnknownError';
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function fetchJson<T>(
  url: string,
  init: RequestInit,
  { timeoutMs, retries = 0, backoffMs = 500 }: { timeoutMs: number; retries?: number; backoffMs?: number },
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const isLastAttempt = attempt >= retries;
    let res: Response;
    try {
      res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      if (isLastAttempt) throw new OutcomeUnknownError(url, e);
      await sleep(backoffMs * 2 ** attempt);
      continue;
    }
    // 5xx is the provider's own failure: retried when allowed, otherwise
    // reported as outcome-unknown (a gateway error can come back after the
    // provider already acted). 4xx bodies are the provider's structured
    // error (e.g. Paystack's { status: false, message }) and are returned
    // for the caller to interpret.
    if (res.status >= 500) {
      await res.body?.cancel();
      if (isLastAttempt) throw new OutcomeUnknownError(url, new Error(`HTTP ${res.status}`));
      await sleep(backoffMs * 2 ** attempt);
      continue;
    }
    return (await res.json()) as T;
  }
}
