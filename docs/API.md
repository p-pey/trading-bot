# Go read API, version 1

The Go service binds to loopback; default base URL is `http://127.0.0.1:3002`. Next.js calls it server-side. It is not a public authenticated API and does not enable CORS. All endpoints are read-only. Responses use JSON, Unix-millisecond timestamps, and `Cache-Control: no-store`.

## GET /healthz

Returns `200` with `{ "ok": true, "service": "observatory-go", "demo": false }` when storage is reachable, otherwise `503`. This is process/storage health, not a guarantee of upstream provider coverage; collector status is in the health view.

## GET /v1/snapshot?view=markets

`view` is required. Allowed views are `layout`, `markets`, `coin`, `health`, `performance`, and `rtm`. `at` optionally sets a positive Unix-millisecond read cutoff no later than server time. Decision records are keyed by scheduled cutoff and only appear once their `issued` timestamp is at or before the requested time. Legacy gap records without `issued` use the recorded cutoff. The `coin` view additionally requires `id`, an uppercase alphanumeric symbol of at most 32 characters. Unknown views and invalid identifiers return `400`; unsupported methods return `405`; storage failures return `503` without database details.

```json
{
  "version": 1,
  "at": 1800000000000,
  "demo": false,
  "rows": [
    { "kind": "quote", "id": "BTC", "at": 1800000000000, "value": { "bid": 100, "ask": 101 } }
  ],
  "outcomes": { "BTC:1799985600000": null }
}
```

The envelope is typed in `frontend/src/api/contracts.ts`. Observation values preserve the existing domain shapes in the shared TypeScript types and Go structs. Missing records are absent; unavailable measurements are `null`. `outcomes` is keyed by `symbol:cutoff` and contains the observed four-hour percentage move or `null` when the required fresh quotes are unavailable.

| View | Data |
| --- | --- |
| `layout` | Latest universe and heartbeat |
| `markets` | Latest quotes, hourly bars, profiles, signals, BTC expansion/rallies, mood, run context |
| `coin&id=BTC` | Coin detail data, BTC quote, seven-day signal/story history, measured outcomes, eligible price forecast |
| `health` | Collector states, heartbeat, seven-day decision gaps |
| `performance` | Seven-day directional decisions and outcomes, plus BTC expansion outcome summaries by strategy version |
| `rtm` | Universe, selected coin quote, Kraken daily/weekly prices, up to 720 Kraken hourly candles, optional paged Coinbase daily history, market-cap history, latest decision gap, eligible price forecast (optional `id`; defaults to XRP, another altcoin, then BTC) |

For the `rtm` view, `rtm-hourly` contains up to 720 closed one-hour Kraken candles (about 30 days); candle `t` is the UTC bucket start and each candle now includes open, high, low, close, and volume. `rtm-history` is a replaceable per-coin snapshot with `source`, `product`, `status`, `updatedAt`, `daily`, and backfill progress fields. Its `daily` rows use UTC candle-close timestamps and are fetched only for a Coinbase USD product whose base ticker exactly matches the tracked Kraken asset. Coinbase's public candle endpoint needs no key, returns at most 300 candles per request, and may omit intervals with no trades. The collector pages older daily data gradually up to a 12-year lookback; it does not fill missing intervals. A missing Coinbase product is recorded as unsupported. If no Coinbase history was previously collected, the RTM page uses only Kraken candles actually collected for that asset; if none are available, it reports no price history. A cached Coinbase series remains visible but is marked as no longer refreshing. The page labels Kraken versus Coinbase sources and reports actual coverage/freshness; its existing RTM zones continue to use Kraken daily/weekly candles.

A single SQLite read transaction supplies each snapshot. Views bound the data returned; clients cannot submit SQL, arbitrary queries, writes, or collection requests. Next.js uses a request-local read model over these committed rows. The API does not expose a general-purpose database protocol.

A `price-forecast` row is derived for the selected coin from the latest visible, unexpired hourly decision. Its `at` matches `issuedAt`, and `targetAt` is four hours after issuance. All timestamps are Unix milliseconds. `reference` is the signal’s USD midprice. `estimate`, `low`, and `high` are USD values. `technicalPoints` and `newsPoints` are the stored technical contribution and combined event and sentiment contributions. `headlines` counts matched headlines, while `samples` counts the observed four-hour moves used for the range. The row is absent when the signal or required inputs are unavailable or a newer decision gap is visible.

Each `btc-expansion-performance` row summarizes one visible strategy `version` from the last seven days. Its `id` is the version and `at` is the snapshot time. `scans` counts published scans and `confirmingScans` counts scans with one or more confirmations. `confirmed` counts coin signals and equals the sum of `measured`, `pending`, and `unavailable`. Before issuance plus four hours a confirmation is pending. After that it is unavailable if an endpoint lacks valid coin and BTC quotes from the same poll less than three minutes old. `hitRate` is the percentage of measured signals with a positive BTC-relative midpoint return, and `median` is the median of those returns in percent. Both are `null` when `measured` is zero.

## WebSocket /quotes

The separate quote listener defaults to port `3001`. Frames retain the frontend contract:

```json
{ "at": 1800000000000, "status": "live", "quotes": { "BTC": { "at": 1800000000000, "value": { "bid": 100, "ask": 101 } } } }
```

Status is `connecting`, `live`, or `offline`. Quote timestamps are observation times, not frame times. Disconnects clear the active quote cache; older updates cannot replace newer quotes. Slow clients have bounded write time. Browser origins must match the configured localhost/127.0.0.1 web port. Client data messages close the connection with policy code `1008`. The browser retains its direct Kraken fallback and saved-quote freshness rules.

## Next.js local RTM explanation

`POST /api/rtm/explain` is a same-origin Next.js route, separate from the Go API. Its JSON body contains only the selected coin, side, optional three index targets and optional coin base. The server re-reads the current local snapshot, constructs the structured RTM evidence and sends it to `LM_STUDIO_BASE_URL` (default `http://127.0.0.1:1234/v1`). The configured host must be loopback (`localhost`, `127.0.0.1` or `::1`); remote model hosts are rejected. `LM_STUDIO_MODEL` is optional and otherwise the route selects the first loaded model from `/v1/models`.

A successful response is `{ "explanation": "...", "model": "...", "localOnly": true }`. The route has no cloud fallback, no write capability and no connection to account or order APIs. LM Studio generates prose only; deterministic RTM evidence remains visible when it is offline. A generated explanation is untrusted model output and must not be treated as a trading instruction.
