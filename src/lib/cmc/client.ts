import { CmcCall, CmcError, CmcErrorKind } from "./types";

/**
 * Server-only CoinMarketCap client.
 *
 * - The key is read from CMC_API_KEY and sent only as the X-CMC_PRO_API_KEY header.
 *   It is never logged, returned, or stored in recorded calls.
 * - Responses are cached in memory (TTL 60-300s) and identical in-flight requests are shared.
 * - Concurrency is capped and a minute-rate-limit 429 is retried once with backoff.
 * - Without a key, responses come from recorded sample fixtures and every call is flagged
 *   `sample: true` so the UI can label it.
 */

export const CMC_BASE_URL = "https://pro-api.coinmarketcap.com";

export interface CmcResponse<T = unknown> {
  data: T;
  raw: unknown;
  call: CmcCall;
}

interface CacheEntry {
  expires: number;
  value: CmcResponse;
}

const cache = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<CmcResponse>>();

const MAX_CONCURRENT = 4;
let active = 0;
const queue: Array<() => void> = [];

async function withSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= MAX_CONCURRENT) {
    await new Promise<void>((resolve) => queue.push(resolve));
  }
  active++;
  try {
    return await fn();
  } finally {
    active--;
    queue.shift()?.();
  }
}

export function isSampleMode(): boolean {
  return !process.env.CMC_API_KEY;
}

/** Stable cache/fixture key: endpoint + params sorted by name. */
export function callKey(endpoint: string, params: Record<string, string>): string {
  const qs = Object.keys(params)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join("&");
  return qs ? `${endpoint}?${qs}` : endpoint;
}

export function clearCmcCache(): void {
  cache.clear();
  inflight.clear();
}

// ---------------------------------------------------------------------------
// Sample fixtures (recorded real responses, used only when no key is configured)
// ---------------------------------------------------------------------------

export interface SampleFixtures {
  recordedAt: string;
  note: string;
  responses: Record<string, { httpStatus: number; body: unknown }>;
}

let fixturesPromise: Promise<SampleFixtures | null> | null = null;

export async function loadSampleFixtures(): Promise<SampleFixtures | null> {
  if (!fixturesPromise) {
    fixturesPromise = import("@/fixtures/cmc-sample.json")
      .then((m) => (m.default ?? m) as unknown as SampleFixtures)
      .catch(() => null);
  }
  return fixturesPromise;
}

/** Hook used by scripts/record-fixtures.ts to capture live responses. */
type Recorder = (key: string, httpStatus: number, body: unknown) => void;
let recorder: Recorder | null = null;
export function setRecorder(fn: Recorder | null): void {
  recorder = fn;
}

// ---------------------------------------------------------------------------

function kindForStatus(status: number): CmcErrorKind {
  if (status === 401) return "unauthorized";
  if (status === 402) return "payment_required";
  if (status === 403) return "forbidden";
  if (status === 429) return "rate_limited";
  if (status === 404) return "not_found";
  if (status >= 500) return "server";
  return "bad_request";
}

interface Envelope {
  status?: {
    timestamp?: string;
    error_code?: number | string;
    error_message?: string | null;
    credit_count?: number;
  };
  data?: unknown;
}

function toCmcError(endpoint: string, httpStatus: number, body: Envelope | null): CmcError {
  const code = body?.status?.error_code;
  const msg = body?.status?.error_message || `HTTP ${httpStatus}`;
  return new CmcError(kindForStatus(httpStatus), msg, endpoint, httpStatus, code != null ? String(code) : undefined);
}

function buildResponse(
  endpoint: string,
  params: Record<string, string>,
  httpStatus: number,
  body: Envelope,
  sample: boolean,
): CmcResponse {
  // error_code is a number on v1/v2 endpoints and a string on v3 endpoints ("0").
  const code = body.status?.error_code;
  if (code != null && String(code) !== "0") {
    throw toCmcError(endpoint, httpStatus, body);
  }
  return {
    data: body.data,
    raw: body,
    call: {
      endpoint,
      params,
      httpStatus,
      cmcTimestamp: body.status?.timestamp ?? "",
      fetchedAt: new Date().toISOString(),
      creditCount: body.status?.credit_count ?? 0,
      cached: false,
      sample,
    },
  };
}

async function fetchLive(endpoint: string, params: Record<string, string>): Promise<CmcResponse> {
  const key = process.env.CMC_API_KEY;
  if (!key) throw new CmcError("missing_key", "CMC_API_KEY is not configured", endpoint);
  const url = new URL(endpoint, CMC_BASE_URL);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);

  for (let attempt = 0; attempt < 2; attempt++) {
    let res: Response;
    try {
      res = await withSlot(() =>
        fetch(url, {
          headers: { "X-CMC_PRO_API_KEY": key, Accept: "application/json" },
          cache: "no-store",
          signal: AbortSignal.timeout(15000),
        }),
      );
    } catch (err) {
      throw new CmcError("network", `Network error: ${(err as Error).message}`, endpoint);
    }
    let body: Envelope | null = null;
    try {
      body = (await res.json()) as Envelope;
    } catch {
      body = null;
    }
    recorder?.(callKey(endpoint, params), res.status, body);

    // 1008 = per-minute limit: worth one retry. Daily/monthly limits (1009/1010) are not.
    const code = body?.status?.error_code != null ? String(body.status.error_code) : "";
    if (res.status === 429 && attempt === 0 && (code === "1008" || code === "1011" || code === "")) {
      const retryAfter = Number(res.headers.get("retry-after"));
      await new Promise((r) => setTimeout(r, Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 5) * 1000 : 1500));
      continue;
    }
    if (!res.ok || !body) throw toCmcError(endpoint, res.status, body);
    return buildResponse(endpoint, params, res.status, body, false);
  }
  throw new CmcError("rate_limited", "Rate limited after retry", endpoint, 429);
}

async function fetchSample(endpoint: string, params: Record<string, string>): Promise<CmcResponse> {
  const fixtures = await loadSampleFixtures();
  const entry = fixtures?.responses[callKey(endpoint, params)];
  if (!entry) {
    throw new CmcError("sample_missing", "No recorded sample for this request", endpoint);
  }
  const body = entry.body as Envelope;
  if (entry.httpStatus >= 400) throw toCmcError(endpoint, entry.httpStatus, body);
  return buildResponse(endpoint, params, entry.httpStatus, body, true);
}

export interface CmcGetOptions {
  /** Cache TTL in seconds (clamped to 60-300). */
  ttl?: number;
}

/** GET a CMC endpoint. Params with undefined values are dropped. */
export async function cmcGet<T = unknown>(
  endpoint: string,
  params: Record<string, string | number | undefined> = {},
  opts: CmcGetOptions = {},
): Promise<CmcResponse<T>> {
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) if (v !== undefined) clean[k] = String(v);
  const key = callKey(endpoint, clean);
  const ttl = Math.min(300, Math.max(60, opts.ttl ?? 60)) * 1000;

  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) {
    return { ...hit.value, call: { ...hit.value.call, cached: true } } as CmcResponse<T>;
  }
  const pending = inflight.get(key);
  if (pending) return pending as Promise<CmcResponse<T>>;

  const p = (isSampleMode() ? fetchSample(endpoint, clean) : fetchLive(endpoint, clean))
    .then((value) => {
      cache.set(key, { expires: Date.now() + ttl, value });
      return value;
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p as Promise<CmcResponse<T>>;
}
