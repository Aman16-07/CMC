import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearCmcCache } from "../cmc/client";
import { evaluateThesis, replayThesis } from "../evaluate";
import { DailySeries, daysBefore, parseTs } from "../metrics";
import { Thesis, validatePremise } from "../premise";

const AS_OF = new Date("2026-11-28T12:00:00Z");
const DAY = 86_400_000;

function iso(d: Date) {
  return d.toISOString();
}

/** Build daily history points from a value function of "days ago". */
function dailyQuotes(fn: (daysAgo: number) => { price: number; volume_24h?: number; market_cap?: number; circulating_supply?: number }) {
  const out = [];
  for (let ago = 182; ago >= 0; ago--) {
    const ts = iso(daysBefore(AS_OF, ago));
    const v = fn(ago);
    out.push({
      timestamp: ts,
      quote: { USD: { volume_24h: 1, market_cap: 100, circulating_supply: 1000, ...v, timestamp: ts } },
    });
  }
  return out;
}

type Route = (url: URL) => { status?: number; body: unknown } | undefined;

function okEnvelope(data: unknown, codeAsString = false) {
  return {
    status: { timestamp: iso(AS_OF), error_code: codeAsString ? "0" : 0, error_message: codeAsString ? "" : null, credit_count: 1 },
    data,
  };
}

function installFetch(routes: Route[]) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: URL | string, init?: RequestInit) => {
      const url = new URL(String(input));
      calls.push(url.pathname + url.search);
      // the key is sent only as a header, never in the URL
      expect(url.search).not.toContain("test-key");
      expect((init?.headers as Record<string, string>)["X-CMC_PRO_API_KEY"]).toBe("test-key");
      for (const r of routes) {
        const hit = r(url);
        if (hit) return new Response(JSON.stringify(hit.body), { status: hit.status ?? 200 });
      }
      return new Response(JSON.stringify({ status: { error_code: 400, error_message: `unrouted ${url.pathname}` } }), { status: 400 });
    }),
  );
  return calls;
}

const mapRoute: Route = (u) =>
  u.pathname === "/v1/cryptocurrency/map"
    ? {
        body: okEnvelope([
          { id: 99999, rank: 3000, name: "Fake Sol", symbol: "SOL", slug: "fake-sol", is_active: 1 },
          { id: 5426, rank: 7, name: "Solana", symbol: "SOL", slug: "solana", is_active: 1 },
        ]),
      }
    : undefined;

const latestRoute: Route = (u) =>
  u.pathname === "/v3/cryptocurrency/quotes/latest"
    ? {
        body: okEnvelope(
          [
            { id: 5426, symbol: "SOL", name: "Solana", slug: "solana", circulating_supply: 1010, total_supply: 1100, last_updated: iso(AS_OF), quote: [{ symbol: "USD", price: 100, volume_24h: 5, market_cap: 100, percent_change_7d: 4, last_updated: iso(AS_OF) }] },
            { id: 1, symbol: "BTC", name: "Bitcoin", slug: "bitcoin", circulating_supply: 1, total_supply: 1, last_updated: iso(AS_OF), quote: [{ symbol: "USD", price: 50000, volume_24h: 1, market_cap: 1, last_updated: iso(AS_OF) }] },
          ].filter((x) => (u.searchParams.get("id") ?? "").split(",").includes(String(x.id))),
          true,
        ),
      }
    : undefined;

const historyRoute: Route = (u) => {
  if (u.pathname !== "/v3/cryptocurrency/quotes/historical") return undefined;
  const id = u.searchParams.get("id");
  const quotes =
    id === "1"
      ? dailyQuotes(() => ({ price: 50000 }))
      : dailyQuotes((ago) => ({ price: ago >= 30 ? 80 : 100, circulating_supply: ago >= 30 ? 1000 : 1010 }));
  return { body: okEnvelope({ [id!]: { id: Number(id), name: "x", symbol: "x", quotes } }) };
};

const globalLatestRoute: Route = (u) =>
  u.pathname === "/v1/global-metrics/quotes/latest"
    ? { body: okEnvelope({ btc_dominance: 58.2, eth_dominance: 10, last_updated: iso(AS_OF), quote: { USD: { total_market_cap: 2e12, total_volume_24h: 1e11, last_updated: iso(AS_OF) } } }) }
    : undefined;

const globalHistRoute: Route = (u) => {
  if (u.pathname !== "/v1/global-metrics/quotes/historical") return undefined;
  const quotes = [];
  for (let ago = 182; ago >= 0; ago--) {
    const ts = iso(daysBefore(AS_OF, ago));
    // dominance climbs from 52 to 58.2 over the window; crosses 57 about 23 days ago
    quotes.push({ timestamp: ts, btc_dominance: 58.2 - ago * (6.2 / 182), eth_dominance: 10, quote: { USD: { total_market_cap: 2e12, total_volume_24h: 1, timestamp: ts } } });
  }
  return { body: okEnvelope({ quotes }) };
};

const fearGreedRoute: Route = (u) =>
  u.pathname === "/v3/fear-and-greed/latest"
    ? { body: okEnvelope({ value: 72, value_classification: "Greed", update_time: iso(AS_OF) }, true) }
    : undefined;

const forbidden: Route = (u) =>
  u.pathname === "/v2/cryptocurrency/market-pairs/latest"
    ? { status: 403, body: { status: { error_code: 1006, error_message: "Your API Key subscription plan doesn't support this endpoint." } } }
    : undefined;

const ALL = [mapRoute, latestRoute, historyRoute, globalLatestRoute, globalHistRoute, fearGreedRoute, forbidden];

beforeEach(() => {
  process.env.CMC_API_KEY = "test-key";
  clearCmcCache();
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.CMC_API_KEY;
});

const solThesis: Thesis = {
  asset: "SOL",
  text: "I hold SOL because alts are gaining on BTC, SOL is beating BTC, and the market isn't in extreme greed.",
  premises: [
    { id: "p1", label: "alts gaining on BTC", metric: "btc_dominance", comparator: "<", threshold: 57 },
    { id: "p2", label: "SOL beating BTC", metric: "price_change_vs_btc", asset: "SOL", window_days: 30, comparator: ">", threshold: 0 },
    { id: "p3", label: "not extreme greed", metric: "fear_greed", comparator: "<", threshold: 75 },
    { id: "p4", label: "not one-exchange", metric: "exchange_concentration", comparator: "<", threshold: 40 },
  ],
};

describe("evaluateThesis (mocked CMC)", () => {
  it("computes values deterministically with evidence", async () => {
    const calls = installFetch(ALL);
    const r = await evaluateThesis(solThesis, AS_OF);
    const [dom, vsBtc, fg, conc] = r.premises;

    expect(dom.value).toBeCloseTo(58.2);
    expect(dom.status).toBe("BROKEN");
    expect(dom.evidence[0]).toMatchObject({ endpoint: "/v1/global-metrics/quotes/latest", field: "data.btc_dominance", value: 58.2 });

    // SOL/BTC ratio 100/50000 now vs 80/50000 30d ago -> +25%
    expect(vsBtc.value).toBeCloseTo(25);
    expect(vsBtc.status).toBe("INTACT");
    expect(vsBtc.evidence.map((e) => e.endpoint)).toEqual([
      "/v3/cryptocurrency/quotes/latest",
      "/v3/cryptocurrency/quotes/latest",
      "/v3/cryptocurrency/quotes/historical",
      "/v3/cryptocurrency/quotes/historical",
    ]);
    // the best-ranked SOL (id 5426) was chosen over the impostor
    expect(vsBtc.evidence[0].field).toContain("id=5426");

    // 72 < 75 holds but within band 7.5 -> STRAINED
    expect(fg.value).toBe(72);
    expect(fg.status).toBe("STRAINED");

    // tier-locked endpoint -> UNAVAILABLE with a clear message, does not break the verdict
    expect(conc.status).toBe("UNAVAILABLE");
    expect(conc.error?.kind).toBe("forbidden");
    expect(conc.error?.message).toContain("1006");

    expect(r.verdict).toBe("BROKEN");
    expect(r.sample).toBe(false);
    expect(calls.every((c) => !c.includes("test-key"))).toBe(true);
  });

  it("caches identical requests", async () => {
    const calls = installFetch(ALL);
    await evaluateThesis(solThesis, AS_OF);
    const n = calls.length;
    const again = await evaluateThesis(solThesis, AS_OF);
    expect(calls.length).toBe(n + 1); // only the 403 (errors are not cached) is retried
    expect(again.premises[0].evidence[0].cached).toBe(true);
  });

  it("maps 401 and 429 to clear errors", async () => {
    installFetch([
      (u) => (u.pathname.includes("global-metrics") ? { status: 401, body: { status: { error_code: 1001, error_message: "This API Key is invalid." } } } : undefined),
      (u) => (u.pathname.includes("fear-and-greed") ? { status: 429, body: { status: { error_code: 1009, error_message: "daily limit" } } } : undefined),
    ]);
    const r = await evaluateThesis({ ...solThesis, premises: [solThesis.premises[0], solThesis.premises[2]] }, AS_OF);
    expect(r.premises[0].error).toMatchObject({ kind: "unauthorized" });
    expect(r.premises[0].error?.message).toContain("CMC_API_KEY");
    expect(r.premises[1].error).toMatchObject({ kind: "rate_limited" });
    expect(r.verdict).toBe("UNKNOWN");
  });
});

describe("replayThesis (mocked CMC)", () => {
  it("evaluates daily and marks the first broken day", async () => {
    installFetch(ALL);
    const r = await replayThesis(solThesis, 90, AS_OF);
    expect(r.days).toHaveLength(90);
    expect(r.days[89]).toBe("2026-11-28");
    expect(r.price[89]).toBe(100);

    const dom = r.premises[0];
    // value(ago) = 58.2 - ago*6.2/182 ; broken when >= 57 -> ago <= 35.2
    const expectedFirst = new Date(daysBefore(AS_OF, 35).getTime()).toISOString().slice(0, 10);
    expect(dom.firstBrokenDay).toBe(expectedFirst);
    expect(dom.statuses[89]).toBe("BROKEN");

    const vsBtc = r.premises[1];
    // price jumps from 80 to 100 at 29 days ago; 30d lookback straddles the jump for the last 30 days
    expect(vsBtc.values[89]).toBeCloseTo(25);
    expect(vsBtc.values[0]).toBeCloseTo(0);
    expect(vsBtc.statuses[0]).toBe("BROKEN"); // 0% is not > 0

    // fear & greed history endpoint not routed here -> error, but replay continues
    expect(r.premises[2].error).toBeDefined();
    // exchange concentration has no historical endpoint
    expect(r.premises[3].replayable).toBe(false);
    expect(r.premises[3].error?.kind).toBe("not_replayable");

    expect(r.verdicts[89]).toBe("BROKEN");
  });
});

describe("validatePremise", () => {
  it("fills defaults from the catalog", () => {
    const { premise } = validatePremise({ id: "a", label: "x", metric: "price_change_vs_btc", comparator: ">", threshold: 0 }, "eth");
    expect(premise?.asset).toBe("ETH");
    expect(premise?.window_days).toBe(30);
  });
  it("rejects out-of-range windows and nonsense thresholds", () => {
    expect(validatePremise({ id: "a", label: "x", metric: "cmc100_change", window_days: 365, comparator: ">", threshold: 0 }, "SOL").issues).toHaveLength(1);
    expect(validatePremise({ id: "a", label: "x", metric: "fear_greed", comparator: "<", threshold: 150 }, "SOL").issues).toHaveLength(1);
    expect(validatePremise({ id: "a", label: "x", metric: "dex_volume_24h", comparator: ">", threshold: 1 }, "SOL").issues[0].message).toContain("network");
  });
  it("drops params a metric does not use", () => {
    const { premise } = validatePremise({ id: "a", label: "x", metric: "btc_dominance", asset: "SOL", window_days: 30, comparator: "<", threshold: 57 }, "SOL");
    expect(premise?.asset).toBeNull();
    expect(premise?.window_days).toBeNull();
  });
});

describe("DailySeries / parseTs", () => {
  it("looks up the same UTC day or the closest earlier day within tolerance", () => {
    const pts = [
      { t: "2026-11-01T00:00:00Z", v: 1 },
      { t: "2026-11-03T00:00:00Z", v: 3 },
    ];
    const s = new DailySeries(pts, (p) => p.t);
    expect(s.at(new Date("2026-11-03T15:00:00Z"))?.v).toBe(3);
    expect(s.at(new Date("2026-11-02T00:00:00Z"))?.v).toBe(1);
    expect(s.at(new Date("2026-11-10T00:00:00Z"))).toBeUndefined();
    expect(s.at(new Date("2026-10-30T00:00:00Z"))).toBeUndefined();
  });
  it("parses ISO and unix-second timestamps", () => {
    expect(parseTs("1764288000")).toBe(1764288000 * 1000);
    expect(parseTs(1764288000)).toBe(1764288000 * 1000);
    expect(parseTs("2026-11-28T00:00:00.000Z")).toBe(Date.parse("2026-11-28T00:00:00.000Z"));
    expect(daysBefore(AS_OF, 1).getTime()).toBe(Date.parse("2026-11-27T00:00:00Z"));
    expect(DAY).toBe(86_400_000);
  });
});
