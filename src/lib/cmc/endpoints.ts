import { cmcGet, CmcResponse } from "./client";
import { CmcError } from "./types";

/**
 * Typed wrappers for every CMC endpoint Premise uses. Only the fields we read are typed.
 * Paths verified against https://coinmarketcap.com/api/documentation (Nov 2026) and live calls.
 */

export const EP = {
  map: "/v1/cryptocurrency/map",
  quotesLatest: "/v3/cryptocurrency/quotes/latest",
  quotesHistorical: "/v3/cryptocurrency/quotes/historical",
  categories: "/v1/cryptocurrency/categories",
  category: "/v1/cryptocurrency/category",
  globalLatest: "/v1/global-metrics/quotes/latest",
  globalHistorical: "/v1/global-metrics/quotes/historical",
  fearGreedLatest: "/v3/fear-and-greed/latest",
  fearGreedHistorical: "/v3/fear-and-greed/historical",
  cmc100Latest: "/v3/index/cmc100-latest",
  cmc100Historical: "/v3/index/cmc100-historical",
  marketPairs: "/v2/cryptocurrency/market-pairs/latest",
  trending: "/v1/cryptocurrency/trending/latest",
  dexSpotPairs: "/v4/dex/spot-pairs/latest",
} as const;

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------

export interface MapEntry {
  id: number;
  rank: number | null;
  name: string;
  symbol: string;
  slug: string;
  is_active: number;
}

export interface QuoteFields {
  price: number;
  volume_24h: number;
  market_cap: number;
  percent_change_24h?: number;
  percent_change_7d?: number;
  percent_change_30d?: number;
  percent_change_60d?: number;
  percent_change_90d?: number;
  last_updated?: string;
  timestamp?: string;
}

/** v3 quotes/latest: `data` is an array and each `quote` is an array with a `symbol` per convert currency. */
export interface QuoteLatestV3 {
  id: number;
  name: string;
  symbol: string;
  slug: string;
  circulating_supply: number;
  total_supply: number;
  last_updated: string;
  quote: Array<QuoteFields & { symbol: string }> | Record<string, QuoteFields>;
}

export interface HistoricalQuotePoint {
  timestamp: string;
  quote: Record<string, QuoteFields & { circulating_supply?: number; total_supply?: number }>;
}

export interface QuotesHistoricalAsset {
  id: number;
  name: string;
  symbol: string;
  quotes: HistoricalQuotePoint[];
}

export interface GlobalLatest {
  btc_dominance: number;
  eth_dominance: number;
  last_updated: string;
  quote: Record<string, { total_market_cap: number; total_volume_24h: number; last_updated: string }>;
}

export interface GlobalHistoricalPoint {
  timestamp: string;
  btc_dominance: number;
  eth_dominance: number;
  quote: Record<string, { total_market_cap: number; total_volume_24h: number; timestamp: string }>;
}

export interface FearGreedPoint {
  value: number;
  value_classification: string;
  update_time?: string;
  timestamp?: string;
}

export interface Cmc100Latest {
  value: number;
  value_24h_percentage_change: number;
  last_update: string;
}

export interface Cmc100HistoricalPoint {
  value: number;
  update_time: string;
}

export interface CategorySummary {
  id: string;
  name: string;
  title: string;
  num_tokens: number;
  avg_price_change: number;
  market_cap: number;
  last_updated: string;
}

export interface CategoryDetail extends CategorySummary {
  coins: Array<{
    id: number;
    symbol: string;
    name: string;
    quote: Record<string, QuoteFields>;
  }>;
}

export interface MarketPair {
  exchange: { id: number; name: string; slug: string };
  market_pair: string;
  category: string;
  quote: Record<string, { volume_24h: number; price: number; last_updated: string }>;
}

export interface MarketPairsResult {
  id: number;
  symbol: string;
  num_market_pairs: number;
  market_pairs: MarketPair[];
}

export interface TrendingCoin {
  id: number;
  symbol: string;
  name: string;
  cmc_rank: number;
}

export interface DexSpotPair {
  name: string;
  contract_address: string;
  base_asset_symbol: string;
  quote_asset_symbol: string;
  dex_slug: string;
  network_slug: string;
  quote: Array<{ convert_id?: string; price?: number; volume_24h?: number; liquidity?: number; last_updated?: string }>;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** v3 latest returns quote as an array, v1/v2 as a map keyed by currency. Normalise. */
export function pickQuote(
  quote: QuoteLatestV3["quote"] | undefined,
  currency = "USD",
): (QuoteFields & { symbol?: string }) | undefined {
  if (!quote) return undefined;
  if (Array.isArray(quote)) return quote.find((q) => q.symbol === currency) ?? quote[0];
  return quote[currency];
}

/** v3 quotes/historical wraps results in an object keyed by id (even for one id); tolerate an array too. */
export function historicalAssets(data: unknown): QuotesHistoricalAsset[] {
  if (Array.isArray(data)) return data as QuotesHistoricalAsset[];
  if (data && typeof data === "object") {
    const obj = data as Record<string, unknown>;
    if (Array.isArray(obj.quotes)) return [obj as unknown as QuotesHistoricalAsset];
    return Object.values(obj).flatMap((v) => (Array.isArray(v) ? v : [v])) as QuotesHistoricalAsset[];
  }
  return [];
}

export function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// Endpoint calls
// ---------------------------------------------------------------------------

/** Resolve a ticker to the active CMC id with the best rank. */
export async function resolveSymbol(symbol: string): Promise<{ entry: MapEntry; res: CmcResponse<MapEntry[]> }> {
  const sym = symbol.trim().toUpperCase();
  const res = await cmcGet<MapEntry[]>(EP.map, { symbol: sym }, { ttl: 300 });
  const candidates = (res.data ?? []).filter((e) => e.is_active === 1);
  candidates.sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9));
  const entry = candidates[0];
  if (!entry) throw new CmcError("not_found", `No active CMC asset for symbol ${sym}`, EP.map);
  return { entry, res };
}

export function quotesLatest(ids: number[], convert = "USD") {
  return cmcGet<QuoteLatestV3[]>(EP.quotesLatest, { id: ids.join(","), convert }, { ttl: 60 });
}

/** Daily history ending at `end` (UTC day), `count` points. */
export function quotesHistorical(ids: number[], timeStart: Date, timeEnd: Date) {
  return cmcGet<unknown>(
    EP.quotesHistorical,
    {
      id: ids.join(","),
      time_start: isoDay(timeStart),
      time_end: isoDay(timeEnd),
      interval: "daily",
      convert: "USD",
    },
    { ttl: 300 },
  );
}

export function globalLatest() {
  return cmcGet<GlobalLatest>(EP.globalLatest, { convert: "USD" }, { ttl: 120 });
}

export function globalHistorical(timeStart: Date, timeEnd: Date) {
  return cmcGet<{ quotes: GlobalHistoricalPoint[] }>(
    EP.globalHistorical,
    { time_start: isoDay(timeStart), time_end: isoDay(timeEnd), interval: "daily", convert: "USD" },
    { ttl: 300 },
  );
}

export function fearGreedLatest() {
  return cmcGet<FearGreedPoint>(EP.fearGreedLatest, {}, { ttl: 300 });
}

export function fearGreedHistorical(limit: number) {
  return cmcGet<FearGreedPoint[]>(EP.fearGreedHistorical, { start: 1, limit }, { ttl: 300 });
}

export function cmc100Latest() {
  return cmcGet<Cmc100Latest>(EP.cmc100Latest, {}, { ttl: 300 });
}

export function cmc100Historical(timeStart: Date, timeEnd: Date) {
  return cmcGet<Cmc100HistoricalPoint[]>(
    EP.cmc100Historical,
    { time_start: isoDay(timeStart), time_end: isoDay(timeEnd), interval: "daily" },
    { ttl: 300 },
  );
}

export function categories() {
  return cmcGet<CategorySummary[]>(EP.categories, { start: 1, limit: 5000 }, { ttl: 300 });
}

export function category(id: string, limit = 100) {
  return cmcGet<CategoryDetail>(EP.category, { id, start: 1, limit, convert: "USD" }, { ttl: 120 });
}

export function marketPairs(id: number, limit = 100) {
  return cmcGet<MarketPairsResult>(
    EP.marketPairs,
    { id, limit, category: "spot", convert: "USD" },
    { ttl: 120 },
  );
}

export function trending(limit = 100) {
  return cmcGet<TrendingCoin[]>(EP.trending, { start: 1, limit, time_period: "24h", convert: "USD" }, { ttl: 300 });
}

export function dexSpotPairs(networkSlug: string, dexSlug: string, limit = 100) {
  return cmcGet<DexSpotPair[]>(
    EP.dexSpotPairs,
    { network_slug: networkSlug, dex_slug: dexSlug, sort: "volume_24h", sort_dir: "desc", limit, convert_id: 2781 },
    { ttl: 120 },
  );
}
