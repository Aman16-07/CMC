/**
 * Live tier probe: calls every CMC endpoint in the catalog once with the configured key,
 * prints HTTP status / CMC error code / credits, and writes key-redacted request+response
 * samples to docs/evidence/. Run: npm run probe
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { CMC_BASE_URL } from "../src/lib/cmc/client";

const key = process.env.CMC_API_KEY;
if (!key) {
  console.error("CMC_API_KEY not set (expected in .env.local)");
  process.exit(1);
}

const DAY = 86_400_000;
const today = new Date();
const d = (n: number) => new Date(today.getTime() - n * DAY).toISOString().slice(0, 10);

const PROBES: Array<{ name: string; endpoint: string; params: Record<string, string> }> = [
  { name: "key-info", endpoint: "/v1/key/info", params: {} },
  { name: "map", endpoint: "/v1/cryptocurrency/map", params: { symbol: "SOL" } },
  { name: "quotes-latest-v3", endpoint: "/v3/cryptocurrency/quotes/latest", params: { id: "5426,1", convert: "USD" } },
  { name: "quotes-historical-v3", endpoint: "/v3/cryptocurrency/quotes/historical", params: { id: "5426", time_start: d(5), time_end: d(0), interval: "daily", convert: "USD" } },
  { name: "quotes-latest-v2", endpoint: "/v2/cryptocurrency/quotes/latest", params: { id: "5426", convert: "USD" } },
  { name: "quotes-historical-v2", endpoint: "/v2/cryptocurrency/quotes/historical", params: { id: "5426", count: "3", interval: "daily", convert: "USD" } },
  { name: "ohlcv-historical-v5", endpoint: "/v5/cryptocurrency/ohlcv/historical", params: { id: "5426", interval: "1d", count: "3" } },
  { name: "categories", endpoint: "/v1/cryptocurrency/categories", params: { start: "1", limit: "5000" } },
  { name: "category", endpoint: "/v1/cryptocurrency/category", params: { id: "PLACEHOLDER", start: "1", limit: "100", convert: "USD" } },
  { name: "global-latest", endpoint: "/v1/global-metrics/quotes/latest", params: { convert: "USD" } },
  { name: "global-historical", endpoint: "/v1/global-metrics/quotes/historical", params: { time_start: d(5), time_end: d(0), interval: "daily", convert: "USD" } },
  { name: "fear-greed-latest", endpoint: "/v3/fear-and-greed/latest", params: {} },
  { name: "fear-greed-historical", endpoint: "/v3/fear-and-greed/historical", params: { start: "1", limit: "5" } },
  { name: "cmc100-latest", endpoint: "/v3/index/cmc100-latest", params: {} },
  { name: "cmc100-historical", endpoint: "/v3/index/cmc100-historical", params: { time_start: d(5), time_end: d(0), interval: "daily" } },
  { name: "market-pairs", endpoint: "/v2/cryptocurrency/market-pairs/latest", params: { id: "5426", limit: "100", category: "spot", convert: "USD" } },
  { name: "trending", endpoint: "/v1/cryptocurrency/trending/latest", params: { start: "1", limit: "100", time_period: "24h", convert: "USD" } },
  { name: "dex-spot-pairs", endpoint: "/v4/dex/spot-pairs/latest", params: { network_slug: "solana", dex_slug: "raydium", sort: "volume_24h", sort_dir: "desc", limit: "100", convert_id: "2781" } },
  { name: "dex-platforms", endpoint: "/v1/dex/platform/list", params: {} },
];

/** Keep evidence files small: long arrays are cut to the first 3 items. */
function trim(v: unknown, depth = 0): unknown {
  if (Array.isArray(v)) {
    const head = v.slice(0, 3).map((x) => trim(x, depth + 1));
    return v.length > 3 ? [...head, `… ${v.length - 3} more items omitted`] : head;
  }
  if (v && typeof v === "object") {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, trim(x, depth + 1)]));
  }
  return v;
}

function redact(text: string): string {
  return text.split(key!).join("<redacted>");
}

async function main() {
  const outDir = path.resolve("docs/evidence");
  mkdirSync(outDir, { recursive: true });
  const rows: string[] = [];
  let categoryId = "";

  for (const probe of PROBES) {
    if (probe.name === "category") {
      if (!categoryId) {
        rows.push(`SKIP  ${probe.endpoint} (no category id)`);
        continue;
      }
      probe.params.id = categoryId;
    }
    const url = new URL(probe.endpoint, CMC_BASE_URL);
    for (const [k, v] of Object.entries(probe.params)) url.searchParams.set(k, v);
    const started = Date.now();
    const res = await fetch(url, { headers: { "X-CMC_PRO_API_KEY": key!, Accept: "application/json" } });
    const body = (await res.json().catch(() => null)) as { status?: Record<string, unknown>; data?: unknown } | null;
    const ms = Date.now() - started;
    const st = body?.status ?? {};
    rows.push(
      `${String(res.status).padEnd(5)} ${probe.endpoint.padEnd(42)} code=${String(st.error_code).padEnd(5)} (${typeof st.error_code}) credits=${st.credit_count ?? "-"} ${ms}ms ${st.error_message ? `msg="${st.error_message}"` : ""}`,
    );
    if (probe.name === "categories" && Array.isArray(body?.data)) {
      const gold = (body!.data as Array<{ id: string; name: string }>).find((c) => /gold/i.test(c.name));
      categoryId = gold?.id ?? (body!.data as Array<{ id: string }>)[0]?.id ?? "";
    }
    const evidence = {
      request: {
        method: "GET",
        url: url.toString(),
        headers: { "X-CMC_PRO_API_KEY": "<redacted>", Accept: "application/json" },
      },
      httpStatus: res.status,
      recordedAt: new Date().toISOString(),
      response: trim(body),
    };
    writeFileSync(path.join(outDir, `${probe.name}.json`), redact(JSON.stringify(evidence, null, 2)) + "\n");
    await new Promise((r) => setTimeout(r, 400));
  }
  console.log(rows.join("\n"));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
