# Premise

**Crypto holders track price, but they rarely check whether the reasons they bought still hold.
Premise does: you write your thesis in plain English, and an AI agent turns each reason into a
check against live CoinMarketCap data. It replays the thesis over 90 days and messages you when a
reason breaks.**

![Premise landing page](docs/screenshots/landing.png)

| | |
|---|---|
| **Live demo** | https://premise-rho.vercel.app (presets run live, no login, no wallet) |
| **Demo video** | _2-3 min walkthrough, link to be added_ |
| **Track** | **AI Agents and Automation** |
| **Hackathon** | Build with CMC: API Hackathon Round 2 (DoraHacks) |

---

## What it does

1. **Thesis → premises.** "I hold SOL because alts are gaining on BTC, Solana DEX volume is growing,
   and the market isn't in extreme greed." Claude maps each reason to **one metric from a fixed
   catalog** plus a comparator and a threshold, e.g. `BTC dominance < 57%`. You confirm or edit the
   premises before anything is evaluated. The LLM never sees market data and never judges it.
2. **Deterministic evaluation.** TypeScript code calls the CMC endpoints for each premise and marks
   it **INTACT**, **STRAINED** (satisfied, but within 10% of the threshold) or **BROKEN**. Any
   broken premise breaks the thesis.
3. **Evidence on every card.** Each number shows the endpoint path, query params, JSON field, value,
   data timestamp, response timestamp, cache/sample flags and an expandable raw-response snippet.
4. **Replay.** The same rules are re-run at each of the last 90 days on CMC historical endpoints,
   drawn as a price line plus one status strip per premise, with the first day each premise broke
   marked.
5. **Tripwires.** Saved theses are snapshotted every 6 hours. When a premise changes state you get a
   Telegram message such as:
   `SOL thesis: premise 'Alts are gaining on BTC' BROKEN — BTC dominance 58.47% > 57.00% (source: /v1/global-metrics/quotes/latest, 2026-11-28 13:55 UTC)`
6. **Explain why.** A 2-3 sentence summary written **only** from the evaluated numbers. Every figure
   in the model's text is checked against the input. If it introduces a new number, the text is
   thrown away and a deterministic summary is used instead.

| Verdict + explanation | Evidence behind one premise | 90-day replay |
|---|---|---|
| ![verdict](docs/screenshots/verdict-header.png) | ![evidence](docs/screenshots/premise-card-evidence.png) | ![replay](docs/screenshots/replay.png) |

## Why an agent, not an API call

A single API call answers "what is BTC dominance?". Premise answers "**is my reason for holding
SOL still true, how long has it been true, and tell me the moment it stops**". That requires a
chain no single endpoint covers:

```
plain-English thesis
  → LLM picks catalog metrics, params, thresholds (zod-validated, catalog-checked, user-confirmed)
  → multi-endpoint evaluation (up to 9 distinct CMC requests for one thesis)
  → 90-day replay from 4 historical endpoints, cached and shared across premises
  → scheduled monitoring with state diffing
  → alert + number-checked explanation
```

The LLM does the one thing it's good at (understanding intent). Everything that has to be
correct, like fetching, arithmetic, thresholds and state changes, is deterministic, tested code.

## CMC API endpoints used

Verified against the [CMC API docs](https://coinmarketcap.com/api/documentation/) and with live
calls on the **Startup** plan (`npm run probe`, results in [`docs/evidence/`](docs/evidence/)).

| Endpoint | Powers | Fields read |
|---|---|---|
| `GET /v1/cryptocurrency/map` | Ticker → CMC id (best-ranked active match) | `data[].id`, `rank`, `symbol`, `is_active` |
| `GET /v3/cryptocurrency/quotes/latest` | Price vs BTC (now), liquidity, supply (now), asset vs category | `data[].quote[symbol=USD].price`, `volume_24h`, `market_cap`, `percent_change_{24h,7d,30d,60d,90d}`, `last_updated`; `data[].circulating_supply` |
| `GET /v3/cryptocurrency/quotes/historical` | Price vs BTC (N days ago), supply dilution, liquidity replay, **replay price line** | `data.{id}.quotes[].timestamp`, `quote.USD.price`, `volume_24h`, `market_cap`, `circulating_supply` |
| `GET /v1/global-metrics/quotes/latest` | BTC dominance, total market cap | `data.btc_dominance`, `data.quote.USD.total_market_cap`, `last_updated` |
| `GET /v1/global-metrics/quotes/historical` | Dominance / market-cap change, replay | `data.quotes[].btc_dominance`, `quote.USD.total_market_cap`, `timestamp` |
| `GET /v3/fear-and-greed/latest` | Fear & Greed premise | `data.value`, `value_classification`, `update_time` |
| `GET /v3/fear-and-greed/historical` | Fear & Greed replay | `data[].value`, `data[].timestamp` (unix seconds) |
| `GET /v3/index/cmc100-latest` | CMC100 trend (now) | `data.value`, `last_update` |
| `GET /v3/index/cmc100-historical` | CMC100 trend (N days ago), replay | `data[].value`, `update_time` |
| `GET /v1/cryptocurrency/categories` | Category name → id | `data[].id`, `name`, `title` |
| `GET /v1/cryptocurrency/category` | Asset vs its category | `data.coins[].quote.USD.percent_change_*`, `market_cap`, `last_updated` |
| `GET /v1/cryptocurrency/trending/latest` | Trending presence | `data[].id` |
| `GET /v4/dex/spot-pairs/latest` | DEX volume / liquidity on a network + DEX | `data[].quote[0].volume_24h`, `liquidity`, `last_updated` |
| `GET /v1/key/info` | Probe: plan limits (0 credits) | `data.plan.credit_limit_monthly`, `rate_limit_minute` |

**Dropped:** `GET /v2/cryptocurrency/market-pairs/latest` (exchange concentration) returns
**HTTP 403 / error 1006** on the Startup plan, so it was removed from the catalog. See
[API_FEEDBACK.md](API_FEEDBACK.md#1-tier-locked-v2cryptocurrencymarket-pairslatest-dropped-from-the-catalog).

### The metric catalog

Premises may only use these 11 metrics (`src/lib/catalog.ts`). Each entry is typed with its
endpoints, JSON path, unit, computation, STRAINED floor and whether it can be replayed.

| Metric | Unit | Replay |
|---|---|---|
| Price change vs BTC over N days | % | ✓ |
| Asset vs its CMC category (1/7/30/60/90d) | pp | live only (no category history) |
| BTC dominance | % | ✓ |
| Total market cap change over N days | % | ✓ |
| Fear & Greed index | 0-100 | ✓ |
| CMC100 change over N days | % | ✓ |
| Liquidity (24h volume / market cap) | % | ✓ |
| Supply dilution (circulating supply change over N days) | % | ✓ |
| DEX volume, top 100 pairs of a network/DEX | USD | live only |
| DEX liquidity, top 100 pairs of a network/DEX | USD | live only |
| Trending presence | yes/no | live only |

**STRAINED rule:** a satisfied premise is STRAINED when `|value − threshold| ≤ max(10% × |threshold|, metric floor)`.
The floor (e.g. 1 percentage point for "% change" metrics) stops thresholds of `0` from never
straining. Tests: `src/lib/__tests__/evaluator.test.ts`.

## Proof of real API calls

Every CMC request goes through one server-side function. The key only ever appears in a header
(`src/lib/cmc/client.ts`):

```ts
async function fetchLive(endpoint: string, params: Record<string, string>): Promise<CmcResponse> {
  const key = process.env.CMC_API_KEY;
  if (!key) throw new CmcError("missing_key", "CMC_API_KEY is not configured", endpoint);
  const url = new URL(endpoint, CMC_BASE_URL);            // https://pro-api.coinmarketcap.com
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  // ...
  const res = await fetch(url, {
    headers: { "X-CMC_PRO_API_KEY": key, Accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });
  // error_code is a number on v1/v2 and a string on v3; 429 minute-limit retried once; 401/402/403/429 typed
}
```

A real response, recorded by `npm run probe` and saved (key redacted) as
[`docs/evidence/global-latest.json`](docs/evidence/global-latest.json), trimmed here:

```json
{
  "request": {
    "method": "GET",
    "url": "https://pro-api.coinmarketcap.com/v1/global-metrics/quotes/latest?convert=USD",
    "headers": { "X-CMC_PRO_API_KEY": "<redacted>", "Accept": "application/json" }
  },
  "httpStatus": 200,
  "recordedAt": "2026-11-28T13:45:52.598Z",
  "response": {
    "status": { "timestamp": "2026-11-28T13:45:52.431Z", "error_code": 0, "error_message": null, "elapsed": 12, "credit_count": 1 },
    "data": {
      "btc_dominance": 58.432314760852,
      "eth_dominance": 9.860117813875,
      "last_updated": "2026-11-28T13:44:59.999Z",
      "quote": { "USD": { "total_market_cap": 2030804321470.733, "total_volume_24h": 63061375703.13 } }
    }
  }
}
```

[`docs/evidence/`](docs/evidence/) holds one such file for every endpoint above, including the
403 from `market-pairs/latest`. In the app, every verdict card links its numbers to the exact
request that produced them.

## Architecture

```mermaid
flowchart LR
  U[User / judge] -->|thesis text| UI[Next.js UI<br/>landing, editor, verdict, replay]
  UI -->|POST /api/parse| P[Thesis parser<br/>Claude + zod]
  P -->|premises from the catalog only| UI
  UI -->|POST /api/evaluate, /api/replay| E[Deterministic evaluator<br/>catalog + metrics + STRAINED logic]
  E --> C[CMC client<br/>server-only key, 60-300s cache,<br/>dedupe, 429 retry, typed errors]
  C -->|X-CMC_PRO_API_KEY| CMC[(CoinMarketCap Pro API<br/>v1 / v3 / v4 DEX)]
  C -.no key.-> S[(Recorded sample responses<br/>labeled SAMPLE DATA)]
  E --> X[Explain-why<br/>Claude, number-checked]
  UI -->|Save & monitor| DB[(Postgres / Neon<br/>theses + snapshots)]
  GH[GitHub Actions every 6h] -->|Bearer CRON_SECRET| CR[/api/cron/snapshot/]
  VC[Vercel Cron daily] --> CR
  CR --> E
  CR --> DB
  CR -->|premise changed state| TG[Telegram bot]
  TG -->|/start thesisId| WH[/api/telegram/webhook/] --> DB
```

| Path | What lives there |
|---|---|
| `src/lib/cmc/` | CMC client (cache, retries, errors, sample mode) and typed endpoint wrappers |
| `src/lib/catalog.ts` | The metric catalog |
| `src/lib/evaluator.ts` | Pure INTACT / STRAINED / BROKEN logic and aggregation |
| `src/lib/metrics.ts` | Per-metric computation + evidence, latest and historical |
| `src/lib/evaluate.ts` | Thesis evaluation and 90-day replay |
| `src/lib/llm/` | Thesis parser and explain-why |
| `src/lib/tripwire.ts`, `store.ts`, `telegram.ts` | Snapshots, diffing, alerts, persistence |
| `src/app/api/*` | Route handlers (all CMC and LLM calls are server-side) |
| `scripts/` | `probe-endpoints.ts`, `eval-presets.ts`, `record-fixtures.ts`, `telegram-setup.ts`, `check-secrets.mjs` |

## Setup

```bash
git clone https://github.com/Aman16-07/CMC.git premise && cd premise
npm install                 # also installs the pre-commit secret scan (.githooks)
cp .env.example .env.local  # fill in what you have (see below)
npm run dev                 # http://localhost:3000
```

| Variable | Needed for |
|---|---|
| `CMC_API_KEY` | Live data. Without it the app serves **recorded real responses labeled SAMPLE DATA** (presets only). |
| `ANTHROPIC_API_KEY` | Parsing custom theses and the AI "why" summary. Presets and a computed summary work without it. |
| `DATABASE_URL` | Saved theses and snapshots on Vercel (Neon/Supabase Postgres). Locally, a `.data/store.json` file is used. |
| `TELEGRAM_BOT_TOKEN` | Tripwire alerts (create a bot with @BotFather, then `PREMISE_APP_URL=<url> npm run telegram-setup`). |
| `CRON_SECRET` | Protects `/api/cron/snapshot` (also used as the Telegram webhook secret). |

Useful scripts:

```bash
npm test                 # vitest: evaluator, STRAINED logic, metrics, replay, parser, explain, tripwires
npm run lint && npm run typecheck
npm run probe            # call every CMC endpoint once, write key-redacted evidence to docs/evidence/
npm run eval-presets -- --replay   # evaluate + replay the presets against live CMC in the terminal
npm run record-fixtures  # refresh the labeled sample data
npm run check-secrets    # scan all tracked files for keys
```

### Deploy (Vercel)

```bash
npx vercel link
printf '%s' "$CMC_API_KEY" | npx vercel env add CMC_API_KEY production   # repeat for the other variables
npx vercel deploy --prod
```

`vercel.json` schedules a **daily** Vercel Cron (the Hobby plan only allows one run a day).
The **6-hour** cadence comes from `.github/workflows/tripwire.yml`; add repository secrets
`PREMISE_URL` and `CRON_SECRET`. On Vercel Pro you can switch the cron to `0 */6 * * *` instead.

## MCP server (bonus)

`mcp/server.mts` is a stdio MCP server, so any MCP-capable assistant can use Premise:

| Tool | Input | Returns |
|---|---|---|
| `check_thesis` | `text` (plain-English thesis) or `preset` (`sol`, `eth-btc`, `paxg`) | Verdict, every premise's value / threshold / status, and the CMC endpoint + field + timestamp behind each number (text + JSON) |
| `replay_thesis` | `text` or `preset`, `days` (7-90) | Per premise: first day it broke, days intact/strained/broken, every state change; thesis verdict by day |

```bash
npm run mcp:smoke   # spawns the server and calls both tools
```

Claude Code / Claude Desktop config:

```json
{
  "mcpServers": {
    "premise": {
      "command": "npx",
      "args": ["tsx", "--env-file-if-exists=.env.local", "mcp/server.mts"],
      "cwd": "/path/to/premise"
    }
  }
}
```

`text` needs `ANTHROPIC_API_KEY` (for parsing). Presets need only `CMC_API_KEY`, or nothing at all
with labeled sample data.

## Security

- The CMC and Anthropic keys exist only in server-side environment variables. All CMC calls are
  made from route handlers, and evidence and logs never include the key.
- `.githooks/pre-commit` → `scripts/check-secrets.mjs` blocks commits containing API-key-shaped
  strings (CMC, Anthropic, Telegram, Postgres URLs) or any `.env` file except `.env.example`.
- Public endpoints are rate-limited per IP, and the cron endpoint requires `CRON_SECRET`.

## What the CMC API enabled / where it got in the way

The short version: historical endpoints on the Startup plan made Replay possible. The friction
came from v2/v3 shape differences, `error_code` typing, timestamp formats, a tier-locked
endpoint with no tier listed in the docs, and a silent supply revision. Every item, with the exact
endpoint and an example, is in **[API_FEEDBACK.md](API_FEEDBACK.md)**.

## License

[MIT](LICENSE). Not financial advice.
