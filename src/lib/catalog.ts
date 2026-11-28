/**
 * The fixed metric catalog. Premises may ONLY reference metrics listed here.
 * The LLM picks a metric id + params + comparator + threshold; deterministic code
 * in src/lib/metrics.ts fetches CMC data and computes the value.
 */

export const METRIC_IDS = [
  "price_change_vs_btc",
  "asset_vs_category",
  "btc_dominance",
  "total_market_cap_change",
  "fear_greed",
  "cmc100_change",
  "liquidity_ratio",
  "exchange_concentration",
  "supply_dilution",
  "dex_volume_24h",
  "dex_liquidity",
  "trending",
] as const;

export type MetricId = (typeof METRIC_IDS)[number];

export type MetricUnit = "%" | "pp" | "index" | "USD" | "bool";

export interface MetricParamSpec {
  /** Premise needs an asset ticker (defaults to the thesis asset). */
  asset?: boolean;
  /** Premise needs a lookback window in days. */
  windowDays?: { min: number; max: number; default: number };
  /** Premise needs a CMC category name, e.g. "Tokenized Gold". */
  category?: boolean;
  /** Premise needs a DEX network slug + dex slug, e.g. solana / raydium. */
  dex?: boolean;
}

export interface MetricDef {
  id: MetricId;
  label: string;
  /** Shown to the LLM so it can map plain-English reasons to metrics. */
  description: string;
  unit: MetricUnit;
  endpoints: string[];
  /** JSON path(s) read from the responses. */
  jsonPath: string;
  /** How the value is computed from the fields. */
  computation: string;
  params: MetricParamSpec;
  /** Can be re-evaluated at past dates from CMC historical endpoints. */
  replay: boolean;
  /**
   * STRAINED band floor in metric units. A satisfied premise is STRAINED when
   * |value - threshold| <= max(10% of |threshold|, strainFloor). The floor stops
   * thresholds at or near zero (e.g. "change > 0%") from never straining.
   */
  strainFloor: number;
  /** Example threshold the LLM can use as a sensible default. */
  example: string;
}

export const CATALOG: Record<MetricId, MetricDef> = {
  price_change_vs_btc: {
    id: "price_change_vs_btc",
    label: "Price change vs BTC",
    description:
      "Percent change of the asset's price measured in BTC (asset/BTC ratio) over N days. Positive = outperforming BTC. Use for 'alts gaining on BTC', 'ETH outperforming BTC'.",
    unit: "%",
    endpoints: ["/v3/cryptocurrency/quotes/latest", "/v3/cryptocurrency/quotes/historical"],
    jsonPath: "data[].quote[symbol=USD].price (latest); data.{id}.quotes[].quote.USD.price (historical)",
    computation: "((P_asset/P_btc)_now / (P_asset/P_btc)_N_days_ago - 1) * 100",
    params: { asset: true, windowDays: { min: 1, max: 90, default: 30 } },
    replay: true,
    strainFloor: 1,
    example: "> 0 over 30 days",
  },
  asset_vs_category: {
    id: "asset_vs_category",
    label: "Asset vs its category",
    description:
      "Asset's percent price change minus the market-cap-weighted average change of a CMC category's top 100 coins, over a window of 1, 7, 30, 60 or 90 days. Positive = beating its sector.",
    unit: "pp",
    endpoints: ["/v1/cryptocurrency/categories", "/v1/cryptocurrency/category", "/v3/cryptocurrency/quotes/latest"],
    jsonPath: "data.coins[].quote.USD.percent_change_{24h|7d|30d|60d|90d}, data.coins[].quote.USD.market_cap",
    computation: "asset percent_change_W - sum(mcap_i * change_i) / sum(mcap_i) over category coins",
    params: { asset: true, category: true, windowDays: { min: 1, max: 90, default: 7 } },
    replay: false,
    strainFloor: 1,
    example: "> 0 over 7 days vs 'Layer 1'",
  },
  btc_dominance: {
    id: "btc_dominance",
    label: "BTC dominance",
    description:
      "Bitcoin's share of total crypto market cap, in percent. Falling dominance is the usual proxy for 'alt season' / 'alts gaining on BTC' at the market level.",
    unit: "%",
    endpoints: ["/v1/global-metrics/quotes/latest", "/v1/global-metrics/quotes/historical"],
    jsonPath: "data.btc_dominance (latest); data.quotes[].btc_dominance (historical)",
    computation: "value as reported",
    params: {},
    replay: true,
    strainFloor: 0.5,
    example: "< 60",
  },
  total_market_cap_change: {
    id: "total_market_cap_change",
    label: "Total market cap change",
    description: "Percent change of total crypto market cap over N days. Use for 'the overall market is growing'.",
    unit: "%",
    endpoints: ["/v1/global-metrics/quotes/latest", "/v1/global-metrics/quotes/historical"],
    jsonPath: "data.quote.USD.total_market_cap; data.quotes[].quote.USD.total_market_cap",
    computation: "(mcap_now / mcap_N_days_ago - 1) * 100",
    params: { windowDays: { min: 1, max: 90, default: 30 } },
    replay: true,
    strainFloor: 1,
    example: "> 0 over 30 days",
  },
  fear_greed: {
    id: "fear_greed",
    label: "Fear & Greed index",
    description:
      "CMC Crypto Fear & Greed Index, 0 (extreme fear) to 100 (extreme greed). 'Not in extreme greed' = value < 75. 'Not in extreme fear' = value > 25.",
    unit: "index",
    endpoints: ["/v3/fear-and-greed/latest", "/v3/fear-and-greed/historical"],
    jsonPath: "data.value (latest); data[].value (historical)",
    computation: "value as reported",
    params: {},
    replay: true,
    strainFloor: 2,
    example: "< 75",
  },
  cmc100_change: {
    id: "cmc100_change",
    label: "CMC100 index trend",
    description: "Percent change of the CoinMarketCap 100 index over N days. Use for 'large caps broadly trending up'.",
    unit: "%",
    endpoints: ["/v3/index/cmc100-latest", "/v3/index/cmc100-historical"],
    jsonPath: "data.value (latest); data[].value (historical)",
    computation: "(index_now / index_N_days_ago - 1) * 100",
    params: { windowDays: { min: 1, max: 90, default: 30 } },
    replay: true,
    strainFloor: 1,
    example: "> 0 over 30 days",
  },
  liquidity_ratio: {
    id: "liquidity_ratio",
    label: "Liquidity (volume / market cap)",
    description:
      "24h trading volume divided by market cap, in percent. Higher = more actively traded / liquid. Use for 'it is liquid', 'trading activity is healthy'.",
    unit: "%",
    endpoints: ["/v3/cryptocurrency/quotes/latest", "/v3/cryptocurrency/quotes/historical"],
    jsonPath: "quote.USD.volume_24h, quote.USD.market_cap",
    computation: "volume_24h / market_cap * 100",
    params: { asset: true },
    replay: true,
    strainFloor: 0.5,
    example: "> 2",
  },
  exchange_concentration: {
    id: "exchange_concentration",
    label: "Exchange concentration",
    description:
      "Share of the asset's spot volume (top 100 market pairs) on its single largest exchange, in percent. Lower = less dependent on one venue.",
    unit: "%",
    endpoints: ["/v2/cryptocurrency/market-pairs/latest"],
    jsonPath: "data.market_pairs[].exchange.name, data.market_pairs[].quote.USD.volume_24h",
    computation: "max_exchange(sum volume_24h) / sum(volume_24h) * 100",
    params: { asset: true },
    replay: false,
    strainFloor: 2,
    example: "< 40",
  },
  supply_dilution: {
    id: "supply_dilution",
    label: "Supply dilution",
    description:
      "Percent change in circulating supply over N days. Use for 'supply isn't being diluted', 'unlocks are under control'.",
    unit: "%",
    endpoints: ["/v3/cryptocurrency/quotes/latest", "/v3/cryptocurrency/quotes/historical"],
    jsonPath: "data[].circulating_supply (latest); quotes[].quote.USD.circulating_supply (historical)",
    computation: "(circ_now / circ_N_days_ago - 1) * 100",
    params: { asset: true, windowDays: { min: 1, max: 90, default: 30 } },
    replay: true,
    strainFloor: 0.25,
    example: "< 2 over 30 days",
  },
  dex_volume_24h: {
    id: "dex_volume_24h",
    label: "DEX volume (top pairs)",
    description:
      "Sum of 24h USD volume across the top 100 spot pairs of one DEX on one network (e.g. network 'solana', dex 'raydium'; 'ethereum'/'uniswap-v3'; 'bsc'/'pancakeswap-v3'). Use for on-chain activity on a chain.",
    unit: "USD",
    endpoints: ["/v4/dex/spot-pairs/latest"],
    jsonPath: "data[].quote[].volume_24h",
    computation: "sum(volume_24h) over top 100 pairs sorted by volume",
    params: { dex: true },
    replay: false,
    strainFloor: 0,
    example: "> 100000000",
  },
  dex_liquidity: {
    id: "dex_liquidity",
    label: "DEX liquidity (top pairs)",
    description:
      "Sum of USD liquidity across the top 100 spot pairs (by volume) of one DEX on one network. Use for 'deep on-chain liquidity'.",
    unit: "USD",
    endpoints: ["/v4/dex/spot-pairs/latest"],
    jsonPath: "data[].quote[].liquidity",
    computation: "sum(liquidity) over top 100 pairs sorted by volume",
    params: { dex: true },
    replay: false,
    strainFloor: 0,
    example: "> 500000000",
  },
  trending: {
    id: "trending",
    label: "Trending presence",
    description:
      "1 if the asset is in CMC's top-100 24h trending list (by search volume), else 0. 'Is trending' = '>' 0.5; 'not a hype trade' = '<' 0.5.",
    unit: "bool",
    endpoints: ["/v1/cryptocurrency/trending/latest"],
    jsonPath: "data[].id",
    computation: "1 if asset id appears in data[], else 0",
    params: { asset: true },
    replay: false,
    strainFloor: 0,
    example: "> 0.5",
  },
};

/**
 * Metrics removed from what the LLM may choose because the live probe showed the
 * endpoint is not available on the configured plan. Filled from PREMISE_DISABLED_METRICS
 * (comma separated) so a tier change needs no code change. See API_FEEDBACK.md.
 */
export function disabledMetrics(): Set<MetricId> {
  const raw = process.env.PREMISE_DISABLED_METRICS ?? "";
  return new Set(
    raw
      .split(",")
      .map((s) => s.trim())
      .filter((s): s is MetricId => (METRIC_IDS as readonly string[]).includes(s)),
  );
}

export function enabledMetrics(): MetricDef[] {
  const off = disabledMetrics();
  return METRIC_IDS.filter((id) => !off.has(id)).map((id) => CATALOG[id]);
}

/** Map an arbitrary window to the nearest percent_change field CMC returns. */
export function nearestChangeWindow(days: number): { days: 1 | 7 | 30 | 60 | 90; field: string } {
  const options = [
    { days: 1, field: "percent_change_24h" },
    { days: 7, field: "percent_change_7d" },
    { days: 30, field: "percent_change_30d" },
    { days: 60, field: "percent_change_60d" },
    { days: 90, field: "percent_change_90d" },
  ] as const;
  let best: (typeof options)[number] = options[0];
  for (const o of options) if (Math.abs(o.days - days) < Math.abs(best.days - days)) best = o;
  return best;
}
