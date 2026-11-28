/** A single CoinMarketCap HTTP call, recorded so every verdict can show its source. */
export interface CmcCall {
  /** Path only, e.g. "/v1/global-metrics/quotes/latest". Never includes the key. */
  endpoint: string;
  params: Record<string, string>;
  httpStatus: number;
  /** status.timestamp from the CMC envelope (server time of the response). */
  cmcTimestamp: string;
  /** When our server made (or cached) the call. */
  fetchedAt: string;
  creditCount: number;
  /** Served from our in-memory cache instead of a fresh HTTP request. */
  cached: boolean;
  /** Served from recorded sample fixtures because no CMC_API_KEY is configured. */
  sample: boolean;
}

/** One number read from one CMC response, shown on a verdict card. */
export interface EvidenceItem {
  endpoint: string;
  params: Record<string, string>;
  /** JSON path of the field that was read, e.g. "data.btc_dominance". */
  field: string;
  value: number | string | boolean | null;
  /** Timestamp of the data point itself (quote timestamp / last_updated). */
  dataTimestamp: string;
  cmcTimestamp: string;
  fetchedAt: string;
  cached: boolean;
  sample: boolean;
  /** Pretty-printed excerpt of the raw response around the field. */
  snippet: string;
}

export type CmcErrorKind =
  | "missing_key"
  | "unauthorized"
  | "payment_required"
  | "forbidden"
  | "rate_limited"
  | "bad_request"
  | "not_found"
  | "server"
  | "network"
  | "sample_missing";

export class CmcError extends Error {
  constructor(
    public kind: CmcErrorKind,
    message: string,
    public endpoint: string,
    public httpStatus?: number,
    public cmcCode?: string,
  ) {
    super(message);
    this.name = "CmcError";
  }

  /** Human-readable explanation for the UI. */
  get userMessage(): string {
    switch (this.kind) {
      case "unauthorized":
        return `CMC rejected the API key (HTTP 401, code ${this.cmcCode ?? "?"}) on ${this.endpoint}. Check CMC_API_KEY.`;
      case "payment_required":
        return `CMC says the plan needs payment (HTTP 402) on ${this.endpoint}.`;
      case "forbidden":
        return `This endpoint is not included in the current CMC plan (HTTP 403, code ${this.cmcCode ?? "?"}): ${this.endpoint}.`;
      case "rate_limited":
        return `CMC rate limit hit (HTTP 429, code ${this.cmcCode ?? "?"}) on ${this.endpoint}. Try again in a minute.`;
      case "sample_missing":
        return `No recorded sample response for ${this.endpoint}. Configure CMC_API_KEY to fetch live data.`;
      default:
        return `${this.message} (${this.endpoint})`;
    }
  }
}
