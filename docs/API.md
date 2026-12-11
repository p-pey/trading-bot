# Go read API, version 1

The Go service binds to loopback; default base URL is `http://127.0.0.1:3002`. Next.js calls it server-side. It is not a public authenticated API and does not enable CORS. All endpoints are read-only. Responses use JSON, Unix-millisecond timestamps, and `Cache-Control: no-store`.

## GET /healthz

Returns `200` with `{ "ok": true, "service": "observatory-go", "demo": false }` when storage is reachable, otherwise `503`. This is process/storage health, not a guarantee of upstream provider coverage; collector status is in the health view.

## GET /v1/snapshot?view=markets

`view` is required. Allowed views are `layout`, `markets`, `coin`, `health`, `performance`, and `rtm`. `at` optionally sets a positive Unix-millisecond read cutoff no later than server time, so observations arriving during page rendering cannot displace the prior valid value. The `coin` view additionally requires `id`, an uppercase alphanumeric symbol of at most 32 characters. Unknown views and invalid identifiers return `400`; unsupported methods return `405`; storage failures return `503` without database details.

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
| `coin&id=BTC` | Coin detail data, BTC quote, seven-day signal/story history, measured outcomes |
| `health` | Collector states, heartbeat, seven-day decision gaps |
| `performance` | Seven-day decisions and their measured outcomes |
| `rtm` | Universe, selected coin quote and daily/weekly prices, market-cap history (optional `id`; defaults to XRP, another altcoin, then BTC) |

A single SQLite read transaction supplies each snapshot. Views bound the data returned; clients cannot submit SQL, arbitrary queries, writes, or collection requests. Next.js uses a request-local read model over these committed rows. The API does not expose a general-purpose database protocol.

## WebSocket /quotes

The separate quote listener defaults to port `3001`. Frames retain the frontend contract:

```json
{ "at": 1800000000000, "status": "live", "quotes": { "BTC": { "at": 1800000000000, "value": { "bid": 100, "ask": 101 } } } }
```

Status is `connecting`, `live`, or `offline`. Quote timestamps are observation times, not frame times. Disconnects clear the active quote cache; older updates cannot replace newer quotes. Slow clients have bounded write time. Browser origins must match the configured localhost/127.0.0.1 web port. Client data messages close the connection with policy code `1008`. The browser retains its direct Kraken fallback and saved-quote freshness rules.
