# CMC API feedback

Notes collected **while building Premise**, in the order we hit them. Each item names the exact
endpoint, what we sent, what came back, and what we did about it. Raw, key-redacted responses for
the calls referenced here are in [`docs/evidence/`](docs/evidence/).

Plan used: **Startup** (`/v1/key/info` → `credit_limit_monthly: 450000`, `rate_limit_minute: 600`).
Probe script: `npm run probe` (`scripts/probe-endpoints.ts`).

---

## What the API enabled

- **One envelope everywhere** (`status` + `data`) made a single generic client possible: one place
  for caching, error mapping and evidence capture for 13 endpoints across market, global, index,
  sentiment and DEX data.
- **Historical endpoints on the Startup plan** (`/v3/cryptocurrency/quotes/historical`,
  `/v1/global-metrics/quotes/historical`, `/v3/fear-and-greed/historical`,
  `/v3/index/cmc100-historical`) are what make **Replay** possible: every replayable premise is
  re-evaluated for 90 days from 4 history calls that are shared and cached across premises.
- **CMC-proprietary series** (Fear & Greed, CMC100) map directly onto how people phrase reasons
  ("the market isn't in extreme greed", "large caps are trending up").
- **`/v1/key/info`** costs 0 credits, which makes it a cheap health check.

## Where it got in the way

### 1. Tier-locked: `/v2/cryptocurrency/market-pairs/latest` (dropped from the catalog)

```
GET /v2/cryptocurrency/market-pairs/latest?id=5426&limit=100&category=spot&convert=USD
→ HTTP 403  {"status":{"error_code":1006,"error_message":"Your API Key subscription plan doesn't support this endpoint."}}
```

- Our planned **exchange concentration** metric (top exchange's share of spot volume) needed it, so
  it was **removed from the metric catalog** (`src/lib/catalog.ts`).
- **Docs gap:** the reference page for this endpoint lists **no plan tiers**, while
  `/v3/cryptocurrency/quotes/latest` lists "Basic, Startup, Builder, Growth, Professional,
  Enterprise". `/v1/cryptocurrency/trending/latest` also lists none, and it turned out to be
  **available** on Startup. Without a tier list, the only way to find out is a live 403.
- Evidence: `docs/evidence/market-pairs.json`.

### 2. v2 → v3 quotes: two different shapes inside the same v3 family

The spec we started from (and most tutorials) use `/v2/cryptocurrency/quotes/*`. The docs now list
those under **Deprecated** and point to v3. The two v3 endpoints don't share a shape:

| Endpoint | `data` | `quote` | `status.error_code` |
|---|---|---|---|
| `/v3/cryptocurrency/quotes/latest?id=5426,1` | **array** of coins | **array**, one item per currency, with a `symbol` field | **string** `"0"` |
| `/v3/cryptocurrency/quotes/historical?id=5426` | **object keyed by id** (`{"5426": {...}}`, even for one id) | **object keyed by currency** (`quote.USD`) | **number** `0` |

So code that reads `quote.USD.price` works for historical but not for latest (where it's
`quote.find(q => q.symbol === "USD").price`). We normalise both (`pickQuote`, `historicalAssets` in
`src/lib/cmc/endpoints.ts`). Evidence: `quotes-latest-v3.json`, `quotes-historical-v3.json`.

### 3. `error_code` type varies by endpoint

Observed in one probe run on success responses:

| Type | Endpoints |
|---|---|
| number `0` | `/v1/cryptocurrency/map`, `/v3/cryptocurrency/quotes/historical`, `/v2/*`, `/v1/cryptocurrency/categories`, `/v1/cryptocurrency/category`, `/v1/global-metrics/*`, `/v1/cryptocurrency/trending/latest` |
| string `"0"` | `/v3/cryptocurrency/quotes/latest`, `/v5/cryptocurrency/ohlcv/historical`, `/v3/fear-and-greed/*`, `/v3/index/*`, `/v4/dex/spot-pairs/latest`, `/v1/dex/platform/list` |

Error responses differ the same way: the keyless 429 returned `"error_code":1022` on
`/v1/global-metrics/quotes/historical` but `"error_code":"1022"` on `/v3/fear-and-greed/latest`.
A naive `if (status.error_code !== 0)` treats every v3 success as an error. We compare
`String(error_code) !== "0"`.

### 4. `/v3/index/cmc100-historical` rejects date-only timestamps that sibling endpoints accept

```
GET /v3/index/cmc100-historical?time_start=2026-11-23&time_end=2026-11-28&interval=daily
→ HTTP 400  "'time_end' must be a valid ISO 8601 timestamp or unix time value"
```

`2026-11-28` **is** valid ISO 8601, and the same date-only values work on
`/v3/cryptocurrency/quotes/historical` and `/v1/global-metrics/quotes/historical`. We now send full
timestamps (`2026-11-28T00:00:00.000Z`) to every historical endpoint.

### 5. Fear & Greed: two timestamp formats

- `/v3/fear-and-greed/latest` → `"update_time": "2026-11-28T13:38:10.030Z"` (ISO)
- `/v3/fear-and-greed/historical` → `"timestamp": "1795737600"` (unix **seconds**, as a **string**)

Every other historical endpoint we use returns ISO strings. Our `parseTs` handles both.

### 6. DEX: no chain-level volume, required params documented as optional

- `/v4/dex/spot-pairs/latest?network_slug=solana&limit=2` →
  `HTTP 400 "Please provide either a dex id or dex slug."` The reference lists `dex_id` /
  `dex_slug` as optional. "Solana DEX volume" therefore needs one DEX at a time (we use Raydium's
  top 100 pairs by `volume_24h`).
- There is **no historical endpoint for network- or DEX-level volume**, and
  `/v4/dex/pairs/ohlcv/historical` is now deprecated (pool-level `/v1/k-line/*` replaces it). DEX
  premises are evaluated live and in tripwire snapshots, but **can't be replayed**.
- Response quirks: requested `network_slug=solana`, response says `"network_slug": "Solana"`;
  `base_asset_id` is `null` while `base_asset_ucid` is the string `"3408"`; `dex_id` is a string.

### 7. Category timestamps are stale

`/v1/cryptocurrency/category?id=625d09d246203827ab52dd53` (Tokenized Gold) returns
`"last_updated": "2025-07-02T14:20:02.375Z"` on the category object, while the coin quotes inside it
are current (`2026-11-28T13:45:04.000Z`). `/v1/cryptocurrency/categories` shows the same stale value.
Showing the category timestamp as "data as of" would mislead users, so we use the freshest coin
quote timestamp. There is also **no category history endpoint**, so asset-vs-category premises
can't be replayed.

### 8. Silent step change in historical `circulating_supply`

`/v3/cryptocurrency/quotes/historical?id=1027` (ETH), daily:

```
2026-08-31  circulating_supply 120,681,160.97
2026-09-06  circulating_supply 122,020,932.85   (+1.34M, +1.11% in 6 days)
```

ETH issuance can't do that in 6 days. It looks like a methodology or backfill revision, but nothing
in the response flags it. Our "supply dilution < 0.5% / 30d" premise reads it as dilution and shows
BROKEN for the 30 days that straddle the jump in Replay. A `supply_methodology_changed` flag or a
changelog entry would let consumers tell revisions apart from real issuance.

### 9. Keyless API: undocumented error code, very small anonymous quota

The keyless `/public-api` prefix is great for trying things out, but after ~4 calls from one IP:

```
HTTP 429 {"status":{"error_code":1022,"error_message":"You've reached the limit for anonymous access. ..."}}
```

`1022` isn't in the error-code table in "Rate limits and troubleshooting" (it stops at 1011). Some
endpoints (`/v3/cryptocurrency/quotes/historical`) work keyless even though the docs don't mark
them as keyless, and others that are marked keyless return 429 almost immediately. Premise's
no-key mode uses **recorded, clearly labeled sample responses** instead of the keyless API.

### 10. `/v1/key/info` has no plan name

`data.plan` has `credit_limit_monthly` and `rate_limit_minute` but no plan name, so an app can't
show "Startup plan" or decide which endpoints to offer without hard-coding limits → plan mapping.
