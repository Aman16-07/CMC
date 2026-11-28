import { CATALOG, nearestChangeWindow } from "./catalog";
import type { Premise } from "./premise";
import { CmcResponse } from "./cmc/client";
import {
  EP,
  GlobalHistoricalPoint,
  HistoricalQuotePoint,
  categories,
  category,
  cmc100Historical,
  cmc100Latest,
  dexSpotPairs,
  fearGreedHistorical,
  fearGreedLatest,
  globalHistorical,
  globalLatest,
  historicalAssets,
  isoDay,
  marketPairs,
  pickQuote,
  quotesHistorical,
  quotesLatest,
  resolveSymbol,
  trending,
} from "./cmc/endpoints";
import { CmcError, EvidenceItem } from "./cmc/types";

/**
 * Deterministic metric computation. Each metric reads named fields from CMC responses
 * and records an EvidenceItem for every number it uses.
 */

export const BTC_ID = 1;
/** Every history request covers this many days back from the evaluation date, so latest
 *  evaluation and 90-day replay (with up to 90-day lookbacks) share one cached call. */
export const HISTORY_DAYS = 182;
const DAY = 86_400_000;

export interface MetricResult {
  value: number | null;
  /** Human-readable arithmetic, e.g. "(0.00120 / 0.00131 - 1) * 100". */
  formula: string;
  evidence: EvidenceItem[];
  /** Timestamp of the freshest data point used. */
  dataTimestamp: string;
}

export interface SeriesResult {
  values: Array<number | null>;
  evidence: EvidenceItem[];
}

// ---------------------------------------------------------------------------
// Evidence helpers
// ---------------------------------------------------------------------------

const SNIPPET_MAX = 1400;

export function snippet(obj: unknown): string {
  const text = JSON.stringify(obj, null, 2) ?? "null";
  return text.length > SNIPPET_MAX ? `${text.slice(0, SNIPPET_MAX)}\n  … (truncated)` : text;
}

function ev(
  res: CmcResponse<unknown>,
  field: string,
  value: EvidenceItem["value"],
  dataTimestamp: string,
  excerpt: unknown,
): EvidenceItem {
  return {
    endpoint: res.call.endpoint,
    params: res.call.params,
    field,
    value,
    dataTimestamp,
    cmcTimestamp: res.call.cmcTimestamp,
    fetchedAt: res.call.fetchedAt,
    cached: res.call.cached,
    sample: res.call.sample,
    snippet: snippet(excerpt),
  };
}

function stripTags<T extends object>(o: T): T {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { tags, ...rest } = o as T & { tags?: unknown };
  return rest as T;
}

function fmt(n: number, digits = 6): string {
  if (!Number.isFinite(n)) return "n/a";
  const abs = Math.abs(n);
  if (abs !== 0 && (abs < 0.001 || abs >= 1e7)) return n.toExponential(4);
  return Number(n.toPrecision(digits)).toString();
}

function pct(now: number, then: number): number | null {
  if (!Number.isFinite(now) || !Number.isFinite(then) || then === 0) return null;
  return (now / then - 1) * 100;
}

/** Parse CMC timestamps: ISO strings or unix seconds (as number or numeric string). */
export function parseTs(t: string | number | undefined): number {
  if (t == null) return NaN;
  if (typeof t === "number") return t < 1e12 ? t * 1000 : t;
  if (/^\d+$/.test(t)) {
    const n = Number(t);
    return n < 1e12 ? n * 1000 : n;
  }
  return Date.parse(t);
}

export function startOfUtcDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

export function daysBefore(d: Date, n: number): Date {
  return new Date(startOfUtcDay(d).getTime() - n * DAY);
}

/**
 * Daily series lookup: value for the UTC day of `target`, or the closest earlier point
 * within `toleranceDays` (CMC skips intervals with no data).
 */
export class DailySeries<T> {
  private byDay = new Map<string, T>();
  private days: string[] = [];
  constructor(points: T[], ts: (p: T) => string | number | undefined) {
    for (const p of points) {
      const t = parseTs(ts(p));
      if (!Number.isFinite(t)) continue;
      const day = isoDay(new Date(t));
      if (!this.byDay.has(day)) this.byDay.set(day, p);
    }
    this.days = [...this.byDay.keys()].sort();
  }
  at(target: Date, toleranceDays = 3): T | undefined {
    const day = isoDay(target);
    const exact = this.byDay.get(day);
    if (exact) return exact;
    for (let i = this.days.length - 1; i >= 0; i--) {
      const d = this.days[i];
      if (d < day) {
        const gap = (Date.parse(day) - Date.parse(d)) / DAY;
        return gap <= toleranceDays ? this.byDay.get(d) : undefined;
      }
    }
    return undefined;
  }
  get size(): number {
    return this.days.length;
  }
  first(): T | undefined {
    return this.byDay.get(this.days[0]);
  }
  last(): T | undefined {
    return this.byDay.get(this.days[this.days.length - 1]);
  }
}

// ---------------------------------------------------------------------------
// Shared fetchers (cached by the client, so repeated use is free)
// ---------------------------------------------------------------------------

async function assetId(symbol: string): Promise<number> {
  if (symbol.toUpperCase() === "BTC") return BTC_ID;
  return (await resolveSymbol(symbol)).entry.id;
}

async function assetHistory(id: number, asOf: Date) {
  const res = await quotesHistorical([id], daysBefore(asOf, HISTORY_DAYS), startOfUtcDay(asOf));
  const asset = historicalAssets(res.data).find((a) => a.id === id) ?? historicalAssets(res.data)[0];
  if (!asset || !asset.quotes?.length) {
    throw new CmcError("not_found", `No historical quotes returned for id ${id}`, EP.quotesHistorical);
  }
  return { res, asset, series: new DailySeries<HistoricalQuotePoint>(asset.quotes, (q) => q.timestamp) };
}

async function globalHistory(asOf: Date) {
  const res = await globalHistorical(daysBefore(asOf, HISTORY_DAYS), startOfUtcDay(asOf));
  const quotes = res.data?.quotes ?? [];
  if (!quotes.length) throw new CmcError("not_found", "No global metrics history returned", EP.globalHistorical);
  return { res, series: new DailySeries<GlobalHistoricalPoint>(quotes, (q) => q.timestamp) };
}

async function cmc100History(asOf: Date) {
  const res = await cmc100Historical(daysBefore(asOf, HISTORY_DAYS), startOfUtcDay(asOf));
  const pts = Array.isArray(res.data) ? res.data : [];
  if (!pts.length) throw new CmcError("not_found", "No CMC100 history returned", EP.cmc100Historical);
  return { res, series: new DailySeries(pts, (p) => p.update_time) };
}

async function fearGreedHistory() {
  const res = await fearGreedHistorical(HISTORY_DAYS);
  const pts = Array.isArray(res.data) ? res.data : [];
  if (!pts.length) throw new CmcError("not_found", "No Fear & Greed history returned", EP.fearGreedHistorical);
  return { res, series: new DailySeries(pts, (p) => p.timestamp ?? p.update_time) };
}

function usd(point: HistoricalQuotePoint | undefined) {
  return point?.quote?.USD;
}

function missing(what: string, endpoint: string): never {
  throw new CmcError("not_found", `${what} not present in CMC response`, endpoint);
}

// ---------------------------------------------------------------------------
// Latest value per metric
// ---------------------------------------------------------------------------

export async function computeLatest(p: Premise, asOf: Date): Promise<MetricResult> {
  const def = CATALOG[p.metric];
  const N = p.window_days ?? def.params.windowDays?.default ?? 0;

  switch (p.metric) {
    case "price_change_vs_btc": {
      const sym = p.asset!;
      const id = await assetId(sym);
      if (id === BTC_ID) throw new CmcError("bad_request", "Price vs BTC is meaningless for BTC itself", EP.quotesLatest);
      const latest = await quotesLatest([id, BTC_ID]);
      const a = latest.data.find((x) => x.id === id);
      const b = latest.data.find((x) => x.id === BTC_ID);
      const qa = pickQuote(a?.quote);
      const qb = pickQuote(b?.quote);
      if (!a || !b || !qa || !qb) missing("Asset or BTC quote", EP.quotesLatest);
      const [ha, hb] = await Promise.all([assetHistory(id, asOf), assetHistory(BTC_ID, asOf)]);
      const target = daysBefore(asOf, N);
      const pa = ha.series.at(target);
      const pb = hb.series.at(target);
      if (!usd(pa) || !usd(pb)) missing(`Price ${N}d ago`, EP.quotesHistorical);
      const ratioNow = qa.price / qb.price;
      const ratioThen = usd(pa)!.price / usd(pb)!.price;
      const value = pct(ratioNow, ratioThen);
      return {
        value,
        formula: `(${sym}/BTC now ${fmt(ratioNow)} ÷ ${sym}/BTC ${N}d ago ${fmt(ratioThen)} − 1) × 100`,
        dataTimestamp: qa.last_updated ?? a.last_updated,
        evidence: [
          ev(latest, `data[id=${id}].quote[symbol=USD].price`, qa.price, qa.last_updated ?? "", stripTags(a)),
          ev(latest, `data[id=1].quote[symbol=USD].price`, qb.price, qb.last_updated ?? "", stripTags(b)),
          ev(ha.res, `data.${id}.quotes[${isoDay(target)}].quote.USD.price`, usd(pa)!.price, pa!.timestamp, pa),
          ev(hb.res, `data.1.quotes[${isoDay(target)}].quote.USD.price`, usd(pb)!.price, pb!.timestamp, pb),
        ],
      };
    }

    case "asset_vs_category": {
      const sym = p.asset!;
      const id = await assetId(sym);
      const win = nearestChangeWindow(N);
      const cats = await categories();
      const wanted = (p.category ?? "").trim().toLowerCase();
      const cat =
        cats.data.find((c) => c.name.toLowerCase() === wanted || c.title?.toLowerCase() === wanted) ??
        cats.data.find((c) => c.name.toLowerCase().includes(wanted));
      if (!cat) throw new CmcError("not_found", `No CMC category named "${p.category}"`, EP.categories);
      const [detail, latest] = await Promise.all([category(cat.id), quotesLatest([id])]);
      const coins = detail.data.coins ?? [];
      let wsum = 0;
      let msum = 0;
      for (const c of coins) {
        const q = c.quote?.USD as unknown as Record<string, number> | undefined;
        const ch = q?.[win.field];
        const mc = q?.market_cap;
        if (typeof ch === "number" && typeof mc === "number" && Number.isFinite(ch) && mc > 0) {
          wsum += ch * mc;
          msum += mc;
        }
      }
      if (msum === 0) missing(`Category ${win.field}`, EP.category);
      const catChange = wsum / msum;
      const a = latest.data.find((x) => x.id === id);
      const qa = pickQuote(a?.quote) as unknown as Record<string, number> | undefined;
      const assetChange = qa?.[win.field];
      if (!a || typeof assetChange !== "number" || !Number.isFinite(assetChange)) missing(`Asset ${win.field}`, EP.quotesLatest);
      return {
        value: assetChange - catChange,
        formula: `${sym} ${win.field} ${fmt(assetChange, 4)}% − mcap-weighted "${cat.name}" ${win.field} ${fmt(catChange, 4)}% (${coins.length} coins)`,
        dataTimestamp: detail.data.last_updated ?? a.last_updated,
        evidence: [
          ev(cats, `data[name="${cat.name}"].id`, cat.id, cat.last_updated, cat),
          ev(detail, `data.coins[].quote.USD.${win.field} (mcap-weighted)`, Number(catChange.toFixed(4)), detail.data.last_updated, {
            id: detail.data.id,
            name: detail.data.name,
            num_tokens: detail.data.num_tokens,
            coins: coins.slice(0, 5).map((c) => ({ symbol: c.symbol, quote: { USD: pick(c.quote?.USD, ["market_cap", win.field]) } })),
          }),
          ev(latest, `data[id=${id}].quote[symbol=USD].${win.field}`, assetChange, a.last_updated, stripTags(a)),
        ],
      };
    }

    case "btc_dominance": {
      const g = await globalLatest();
      const v = g.data?.btc_dominance;
      if (!Number.isFinite(v)) missing("btc_dominance", EP.globalLatest);
      return {
        value: v,
        formula: `btc_dominance = ${fmt(v, 5)}%`,
        dataTimestamp: g.data.last_updated,
        evidence: [ev(g, "data.btc_dominance", v, g.data.last_updated, pick(g.data, ["btc_dominance", "eth_dominance", "btc_dominance_yesterday", "last_updated"]))],
      };
    }

    case "total_market_cap_change": {
      const [g, h] = await Promise.all([globalLatest(), globalHistory(asOf)]);
      const now = g.data?.quote?.USD?.total_market_cap;
      const target = daysBefore(asOf, N);
      const then = h.series.at(target);
      const thenV = then?.quote?.USD?.total_market_cap;
      if (!Number.isFinite(now)) missing("total_market_cap", EP.globalLatest);
      if (!Number.isFinite(thenV)) missing(`total_market_cap ${N}d ago`, EP.globalHistorical);
      return {
        value: pct(now, thenV!),
        formula: `(${fmt(now)} ÷ ${fmt(thenV!)} − 1) × 100`,
        dataTimestamp: g.data.last_updated,
        evidence: [
          ev(g, "data.quote.USD.total_market_cap", now, g.data.quote.USD.last_updated, { quote: { USD: pick(g.data.quote.USD, ["total_market_cap", "total_volume_24h", "last_updated"]) } }),
          ev(h.res, `data.quotes[${isoDay(target)}].quote.USD.total_market_cap`, thenV!, then!.timestamp, then),
        ],
      };
    }

    case "fear_greed": {
      const f = await fearGreedLatest();
      const v = Number(f.data?.value);
      if (!Number.isFinite(v)) missing("value", EP.fearGreedLatest);
      return {
        value: v,
        formula: `value = ${v} (${f.data.value_classification})`,
        dataTimestamp: f.data.update_time ?? f.call.cmcTimestamp,
        evidence: [ev(f, "data.value", v, f.data.update_time ?? "", f.data)],
      };
    }

    case "cmc100_change": {
      const [l, h] = await Promise.all([cmc100Latest(), cmc100History(asOf)]);
      const now = l.data?.value;
      const target = daysBefore(asOf, N);
      const then = h.series.at(target);
      if (!Number.isFinite(now)) missing("CMC100 value", EP.cmc100Latest);
      if (!then || !Number.isFinite(then.value)) missing(`CMC100 value ${N}d ago`, EP.cmc100Historical);
      return {
        value: pct(now, then.value),
        formula: `(CMC100 ${fmt(now)} ÷ ${fmt(then.value)} ${N}d ago − 1) × 100`,
        dataTimestamp: l.data.last_update,
        evidence: [
          ev(l, "data.value", now, l.data.last_update, pick(l.data, ["value", "value_24h_percentage_change", "last_update", "next_update"])),
          ev(h.res, `data[${isoDay(target)}].value`, then.value, then.update_time, pick(then, ["value", "update_time"])),
        ],
      };
    }

    case "liquidity_ratio": {
      const sym = p.asset!;
      const id = await assetId(sym);
      const latest = await quotesLatest([id]);
      const a = latest.data.find((x) => x.id === id);
      const q = pickQuote(a?.quote);
      if (!a || !q || !(q.market_cap > 0)) missing("volume_24h / market_cap", EP.quotesLatest);
      const value = (q.volume_24h / q.market_cap) * 100;
      return {
        value,
        formula: `${fmt(q.volume_24h)} ÷ ${fmt(q.market_cap)} × 100`,
        dataTimestamp: q.last_updated ?? a.last_updated,
        evidence: [
          ev(latest, `data[id=${id}].quote[symbol=USD].volume_24h`, q.volume_24h, q.last_updated ?? "", stripTags(a)),
          ev(latest, `data[id=${id}].quote[symbol=USD].market_cap`, q.market_cap, q.last_updated ?? "", pick(q, ["market_cap", "volume_24h", "last_updated"])),
        ],
      };
    }

    case "exchange_concentration": {
      const sym = p.asset!;
      const id = await assetId(sym);
      const mp = await marketPairs(id);
      const byEx = new Map<string, number>();
      let total = 0;
      for (const pair of mp.data?.market_pairs ?? []) {
        const v = pair.quote?.USD?.volume_24h;
        if (!Number.isFinite(v)) continue;
        byEx.set(pair.exchange.name, (byEx.get(pair.exchange.name) ?? 0) + v);
        total += v;
      }
      if (total === 0) missing("market pair volume", EP.marketPairs);
      const [topName, topVol] = [...byEx.entries()].sort((x, y) => y[1] - x[1])[0];
      return {
        value: (topVol / total) * 100,
        formula: `${topName} ${fmt(topVol)} ÷ total ${fmt(total)} across ${mp.data.market_pairs.length} pairs × 100`,
        dataTimestamp: mp.call.cmcTimestamp,
        evidence: [
          ev(mp, "data.market_pairs[].quote.USD.volume_24h grouped by exchange.name", Number(((topVol / total) * 100).toFixed(4)), mp.call.cmcTimestamp, {
            num_market_pairs: mp.data.num_market_pairs,
            market_pairs: mp.data.market_pairs.slice(0, 3),
          }),
        ],
      };
    }

    case "supply_dilution": {
      const sym = p.asset!;
      const id = await assetId(sym);
      const [latest, h] = await Promise.all([quotesLatest([id]), assetHistory(id, asOf)]);
      const a = latest.data.find((x) => x.id === id);
      const now = a?.circulating_supply;
      const target = daysBefore(asOf, N);
      const then = h.series.at(target);
      const thenV = usd(then)?.circulating_supply;
      if (!a || !Number.isFinite(now)) missing("circulating_supply", EP.quotesLatest);
      if (!Number.isFinite(thenV)) missing(`circulating_supply ${N}d ago`, EP.quotesHistorical);
      return {
        value: pct(now!, thenV!),
        formula: `(${fmt(now!)} ÷ ${fmt(thenV!)} − 1) × 100`,
        dataTimestamp: a.last_updated,
        evidence: [
          ev(latest, `data[id=${id}].circulating_supply`, now!, a.last_updated, pick(a, ["id", "symbol", "circulating_supply", "total_supply", "max_supply", "last_updated"])),
          ev(h.res, `data.${id}.quotes[${isoDay(target)}].quote.USD.circulating_supply`, thenV!, then!.timestamp, then),
        ],
      };
    }

    case "dex_volume_24h":
    case "dex_liquidity": {
      const field = p.metric === "dex_volume_24h" ? "volume_24h" : "liquidity";
      const res = await dexSpotPairs(p.network!, p.dex!);
      const pairs = Array.isArray(res.data) ? res.data : [];
      let sum = 0;
      let n = 0;
      for (const pair of pairs) {
        const v = pair.quote?.[0]?.[field];
        if (Number.isFinite(v)) {
          sum += v!;
          n++;
        }
      }
      if (n === 0) missing(`${field} on ${p.network}/${p.dex}`, EP.dexSpotPairs);
      return {
        value: sum,
        formula: `sum(${field}) over ${n} ${p.network}/${p.dex} pairs = ${fmt(sum)}`,
        dataTimestamp: pairs[0]?.quote?.[0]?.last_updated ?? res.call.cmcTimestamp,
        evidence: [
          ev(res, `data[].quote[0].${field} (sum of ${n})`, sum, pairs[0]?.quote?.[0]?.last_updated ?? "", pairs.slice(0, 2).map((x) => pick(x, ["name", "base_asset_symbol", "quote_asset_symbol", "dex_slug", "network_slug", "quote"]))),
        ],
      };
    }

    case "trending": {
      const sym = p.asset!;
      const id = await assetId(sym);
      const t = await trending();
      const list = Array.isArray(t.data) ? t.data : [];
      const pos = list.findIndex((c) => c.id === id);
      return {
        value: pos >= 0 ? 1 : 0,
        formula: pos >= 0 ? `${sym} is #${pos + 1} of ${list.length} trending` : `${sym} not in top ${list.length} trending`,
        dataTimestamp: t.call.cmcTimestamp,
        evidence: [
          ev(t, "data[].id", pos >= 0, t.call.cmcTimestamp, list.slice(0, 10).map((c) => pick(c, ["id", "symbol", "name", "cmc_rank"]))),
        ],
      };
    }
  }
}

function pick<T extends object>(obj: T | undefined, keys: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!obj) return out;
  for (const k of keys) if (k in obj) out[k] = (obj as Record<string, unknown>)[k];
  return out;
}

// ---------------------------------------------------------------------------
// Historical series (replay)
// ---------------------------------------------------------------------------

/** Values at each of `days` (UTC midnights), computed only from historical endpoints. */
export async function computeSeries(p: Premise, days: Date[], asOf: Date): Promise<SeriesResult> {
  const def = CATALOG[p.metric];
  if (!def.replay) throw new CmcError("bad_request", `${def.label} has no historical endpoint`, def.endpoints[0]);
  const N = p.window_days ?? def.params.windowDays?.default ?? 0;
  const firstLast = (res: CmcResponse<unknown>, field: string, s: DailySeries<unknown>, ts: string) =>
    ev(res, field, `${s.size} daily points`, ts, { first: s.first(), last: s.last() });

  switch (p.metric) {
    case "price_change_vs_btc": {
      const id = await assetId(p.asset!);
      const [ha, hb] = await Promise.all([assetHistory(id, asOf), assetHistory(BTC_ID, asOf)]);
      const ratio = (d: Date) => {
        const a = usd(ha.series.at(d));
        const b = usd(hb.series.at(d));
        return a && b && b.price ? a.price / b.price : NaN;
      };
      return {
        values: days.map((d) => pct(ratio(d), ratio(daysBefore(d, N)))),
        evidence: [
          firstLast(ha.res, `data.${id}.quotes[].quote.USD.price`, ha.series, usd(ha.series.last())?.timestamp ?? ""),
          firstLast(hb.res, "data.1.quotes[].quote.USD.price", hb.series, usd(hb.series.last())?.timestamp ?? ""),
        ],
      };
    }
    case "liquidity_ratio":
    case "supply_dilution": {
      const id = await assetId(p.asset!);
      const h = await assetHistory(id, asOf);
      const values = days.map((d) => {
        const q = usd(h.series.at(d));
        if (!q) return null;
        if (p.metric === "liquidity_ratio") return q.market_cap > 0 ? (q.volume_24h / q.market_cap) * 100 : null;
        const then = usd(h.series.at(daysBefore(d, N)));
        return then?.circulating_supply && q.circulating_supply ? pct(q.circulating_supply, then.circulating_supply) : null;
      });
      const field = p.metric === "liquidity_ratio" ? "quote.USD.volume_24h, quote.USD.market_cap" : "quote.USD.circulating_supply";
      return { values, evidence: [firstLast(h.res, `data.${id}.quotes[].${field}`, h.series, h.series.last()?.timestamp ?? "")] };
    }
    case "btc_dominance":
    case "total_market_cap_change": {
      const h = await globalHistory(asOf);
      const values = days.map((d) => {
        const pt = h.series.at(d);
        if (!pt) return null;
        if (p.metric === "btc_dominance") return pt.btc_dominance;
        const then = h.series.at(daysBefore(d, N));
        return then ? pct(pt.quote.USD.total_market_cap, then.quote.USD.total_market_cap) : null;
      });
      const field = p.metric === "btc_dominance" ? "data.quotes[].btc_dominance" : "data.quotes[].quote.USD.total_market_cap";
      return { values, evidence: [firstLast(h.res, field, h.series, h.series.last()?.timestamp ?? "")] };
    }
    case "fear_greed": {
      const h = await fearGreedHistory();
      return {
        values: days.map((d) => {
          const v = Number(h.series.at(d, 1)?.value);
          return Number.isFinite(v) ? v : null;
        }),
        evidence: [firstLast(h.res, "data[].value", h.series, String(h.series.last()?.timestamp ?? ""))],
      };
    }
    case "cmc100_change": {
      const h = await cmc100History(asOf);
      return {
        values: days.map((d) => {
          const now = h.series.at(d);
          const then = h.series.at(daysBefore(d, N));
          return now && then ? pct(now.value, then.value) : null;
        }),
        evidence: [firstLast(h.res, "data[].value", h.series, h.series.last()?.update_time ?? "")],
      };
    }
    default:
      throw new CmcError("bad_request", `${def.label} has no historical endpoint`, def.endpoints[0]);
  }
}

/** Daily USD price of an asset for the replay chart. */
export async function priceSeries(symbol: string, days: Date[], asOf: Date) {
  const id = await assetId(symbol);
  const h = await assetHistory(id, asOf);
  return {
    id,
    values: days.map((d) => usd(h.series.at(d, 1))?.price ?? null),
    evidence: ev(h.res, `data.${id}.quotes[].quote.USD.price`, `${h.series.size} daily points`, h.series.last()?.timestamp ?? "", {
      first: h.series.first(),
      last: h.series.last(),
    }),
  };
}
