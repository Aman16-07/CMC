# Evidence: real CoinMarketCap API calls

Recorded by `npm run probe` (`scripts/probe-endpoints.ts`) on the **Startup** plan, 2026-11-28 13:45 UTC.
Each file has the request (URL + headers, with `X-CMC_PRO_API_KEY` redacted), the HTTP status, and the response body. Arrays longer than 3 items are cut to the first 3 to keep the files small; nothing else is changed.

| File | Endpoint | HTTP | `error_code` | credits |
|---|---|---|---|---|
| [`categories.json`](categories.json) | `/v1/cryptocurrency/categories` | 200 | 0 | 1 |
| [`category.json`](category.json) | `/v1/cryptocurrency/category` | 200 | 0 | 1 |
| [`cmc100-historical.json`](cmc100-historical.json) | `/v3/index/cmc100-historical` | 400 | 400 | 0 |
| [`cmc100-latest.json`](cmc100-latest.json) | `/v3/index/cmc100-latest` | 200 | 0 | 1 |
| [`dex-platforms.json`](dex-platforms.json) | `/v1/dex/platform/list` | 200 | 0 | 1 |
| [`dex-spot-pairs.json`](dex-spot-pairs.json) | `/v4/dex/spot-pairs/latest` | 200 | 0 | 1 |
| [`fear-greed-historical.json`](fear-greed-historical.json) | `/v3/fear-and-greed/historical` | 200 | 0 | 1 |
| [`fear-greed-latest.json`](fear-greed-latest.json) | `/v3/fear-and-greed/latest` | 200 | 0 | 1 |
| [`global-historical.json`](global-historical.json) | `/v1/global-metrics/quotes/historical` | 200 | 0 | 1 |
| [`global-latest.json`](global-latest.json) | `/v1/global-metrics/quotes/latest` | 200 | 0 | 1 |
| [`key-info.json`](key-info.json) | `/v1/key/info` | 200 | 0 | 0 |
| [`map.json`](map.json) | `/v1/cryptocurrency/map` | 200 | 0 | 0 |
| [`market-pairs.json`](market-pairs.json) | `/v2/cryptocurrency/market-pairs/latest` | 403 | 1006 | 0 |
| [`ohlcv-historical-v5.json`](ohlcv-historical-v5.json) | `/v5/cryptocurrency/ohlcv/historical` | 200 | 0 | 1 |
| [`quotes-historical-v2.json`](quotes-historical-v2.json) | `/v2/cryptocurrency/quotes/historical` | 200 | 0 | 1 |
| [`quotes-historical-v3.json`](quotes-historical-v3.json) | `/v3/cryptocurrency/quotes/historical` | 200 | 0 | 1 |
| [`quotes-latest-v2.json`](quotes-latest-v2.json) | `/v2/cryptocurrency/quotes/latest` | 200 | 0 | 1 |
| [`quotes-latest-v3.json`](quotes-latest-v3.json) | `/v3/cryptocurrency/quotes/latest` | 200 | 0 | 1 |
| [`trending.json`](trending.json) | `/v1/cryptocurrency/trending/latest` | 200 | 0 | 1 |

Notes: `market-pairs.json` is the HTTP 403 (error 1006) that got exchange concentration dropped from the catalog. `cmc100-historical.json` is the HTTP 400 for a date-only `time_end`, which Premise now avoids by sending full timestamps. See [API_FEEDBACK.md](../../API_FEEDBACK.md).

The app also records evidence at runtime: every verdict card shows the endpoint, params, JSON field, value and timestamps for each number, and `src/fixtures/cmc-sample.json` holds full recorded responses used (and labeled) as sample data when no key is configured.
