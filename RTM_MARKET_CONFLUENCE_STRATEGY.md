# RTM market confluence strategy

## The decision

Find the supply or demand base a coin could reach if the broad market moves into a cluster of important bases. Compare TOTAL, TOTAL2, and TOTAL3 at the same time. Then ask whether the coin tends to reach its own corresponding base during similar market paths and whether the market has begun to react.

This is conditional analysis. An index touching a base is an observation. A close back away from the base is evidence of a reaction. A close through its far edge invalidates that level for the scenario.

## Index definitions and data

TradingView’s TOTAL tracks the top 125 cryptocurrencies by capitalization. TOTAL2 excludes BTC. TOTAL3 excludes BTC and ETH. They are nested measurements. The differences TOTAL − TOTAL2 and TOTAL2 − TOTAL3 represent the BTC and ETH components within that universe. Treat the agreement as a three-part description of one market event.

The dashboard defaults to CoinBoss daily snapshots and a current observation. Its asset universe differs from TradingView’s, so the values are labeled **CoinBoss proxy**. The app subtracts BTC and ETH from the same observation to derive the other two totals. It shows BTC and ETH dominance and the proxy excluding major stablecoins when available.

To analyze exact TradingView levels, export 1D USD data for `CRYPTOCAP:TOTAL`, `CRYPTOCAP:TOTAL2`, and `CRYPTOCAP:TOTAL3`. Set `RTM_INDEX_DIR` to the directory containing `TOTAL.csv`, `TOTAL2.csv`, and `TOTAL3.csv`. The worker matches closed UTC dates common to all three exports. It uses that series for both levels and history until the exports are refreshed.

If the dashboard shows a stale CoinBoss snapshot, check the RTM market caps collector in Feed health. You can start the dashboard with TradingView exports by running `RTM_INDEX_DIR=/path/to/exports npm run dev` from the repository root.

Kraken supplies closed daily OHLC candles for each coin, and the TradingView import keeps the daily high and low when the export includes them. An OHLC range can establish that the price traded through a zone. CoinBoss provides daily sampled values, so a touch requires a sampled value in the zone. Missing UTC dates are kept as gaps.

The coin panel also detects weekly bases from Kraken’s longer OHLC history. The automatic coin scenario uses a daily base when available and a weekly base otherwise. Historical replay always compares the coin’s daily candles with the matched index dates.

## Five-timeframe price history

The RTM page presents yearly, monthly, weekly, daily and hourly closes in one selector and a comparison table. When Coinbase lists a USD product whose base ticker exactly matches the tracked Kraken asset, the collector uses Coinbase’s public candles endpoint for daily history. It pages at most 300 days per request and gradually backfills up to a 12-year lookback; the product catalog is cached and requests are paced below the documented public limit. Coinbase requires no API key for this market-data endpoint, but its documentation warns that historical data can be incomplete and intervals with no trades are omitted. The collector leaves those gaps visible. Unsupported products and missing history are labeled rather than synthesized. If a product is unsupported before any backfill, the page uses only Kraken candles actually collected, or displays no price history if none exist; a cached Coinbase series remains visible with a no-longer-refreshing label if a product is later delisted. See [Coinbase candles](https://docs.cdp.coinbase.com/exchange/reference/exchangerestapi_getproductcandles) and [Coinbase REST rate limits](https://docs.cdp.coinbase.com/exchange/rest-api/rate-limits).

Monthly, yearly and (when Coinbase history is available) weekly OHLC are aggregated from the observed daily candles using UTC calendar boundaries. Current partial weeks, months and years are distinguished from older partial observed coverage; skipped calendar periods are counted rather than filled. If Coinbase has no matching product, the page falls back only to Kraken daily and weekly series actually collected; if none are available, it reports no price history. Kraken’s OHLC endpoint itself returns only the latest 720 committed candles regardless of `since`, so the exact available span depends on interval: roughly 30 days hourly, two years daily or thirteen years weekly. See [Kraken OHLC limits](https://docs.kraken.com/api/docs/rest-api/get-ohlc-data).

The hourly chart exposes the 720 closed Kraken candles already collected for scoring. The displayed current quote also remains a Kraken quote. Consequently, the long daily/monthly/yearly series may be from Coinbase while the hourly series and current quote are from Kraken; each view shows its source and last observation. The existing deterministic RTM zone detector continues to use Kraken daily/weekly prices. The TOTAL/TOTAL2/TOTAL3 chart compares percentage returns only on common closed dates, which avoids treating a coin’s USD price as directly comparable to a market-cap level.

The multi-timeframe read is descriptive (previous-close return, recent range and a trailing mean), not a forecast. It uses no new AI or deep-learning model and makes no predictive-performance claim.

## Finding an RTM base

The initial rules translate four Read The Market formations into repeatable measurements.

| Formation | Interpretation |
| --- | --- |
| Rally, base, rally | Demand continuation |
| Drop, base, rally | Demand reversal |
| Drop, base, drop | Supply continuation |
| Rally, base, drop | Supply reversal |

1. Use two consecutive compact days for the base. Compare their range and body progression with the median true range of the preceding daily observations. For sampled indices, use the median absolute daily change.
2. Require the price to leave the base within the following two closed days, with a move beyond its near edge of at least 1.6 times typical daily range.
3. Grade the confirmed base using the strength of the departure, the width of the base and the number of revisits. A fresh, narrow base with a sharp departure ranks higher.
4. Remove a demand base after a close below its low, or a supply base after a close above its high. Merge overlapping active zones of the same kind by keeping the stronger one.
5. Show the closest valid base and the strongest active base separately. A base can be important even when it is farther from the current market.

These thresholds define this implementation of RTM and can be evaluated against labeled historical examples.

## Three-index scenario and coin target

Choose downside to demand or upside to supply. The scanner can use the nearest detected level in each index, or the operator can enter three custom levels. Each manual level gets a 1% band around its center. The coin can use its nearest detected base or a manual level.

For the user’s downside example, enter TOTAL **$1.5T**, TOTAL2 **$800B**, TOTAL3 **$500B**, and XRP **$0.68**. These centers imply approximately $700B of BTC and $300B of ETH within the chosen index universe. A $0.90 to $0.68 XRP move is about **−24.4%**. A move from $115 to $110 is about **−4.35%**. Two coins can have very different paths under the same market-cap conditions.

The live panel shows whether each index is approaching, inside or beyond its zone. It highlights three arrivals clustered within two days. A later closed daily snapshot that moves all three back toward the approach side identifies a reaction. The coin panel measures the coin’s own distance to its base and whether it has reached that zone.

## Historical replay

Normalize each current target to its percentage distance from the reference index level. Apply the same relative distances to the starting prices of non-overlapping historical paths. A path has seven days to reach all three zones. The index arrival times must be within two days of one another. A close beyond a zone before its first observed touch invalidates the path.

Measure the coin’s move during the interval from the first to the last index arrival. Where a coin target was specified, count how many aligned coin paths traded through the equivalent relative zone. Show the matched path count beside the result. With at least five coin analogues, report the median extreme and the range from the 20th to 80th percentile, translated to the current coin price. This range describes the historical analogues.

## Daily coin first-retest model

The offline PyTorch trainer fits a causal temporal convolutional network on 32 closed daily candles and the properties of each candidate base. It estimates a touch within seven days and a one-range reaction within three days of a touch before a breach. Daily candles that leave the event order ambiguous count as touches and are excluded from reaction labels.

Generate and inspect the report first. Use the 1440-minute candle file from the Kraken archive. Add `--with-profile --trade-csv /path/to/XRPUSD.csv` for the trade-backed variant, using matching Kraken trades. Go accepts a 30-day profile only when daily trade totals and price extrema reconcile with the candles. [Kraken OHLCVT archive](https://support.kraken.com/au/articles/360047124832-downloadable-historical-ohlcvt-open-high-low-close-volume-trades-data) · [Kraken trade archive](https://support.kraken.com/articles/360047543791-downloadable-historical-market-data-time-and-sales-)

```sh
npm run rtm:training -- --retests --coin XRP --pair XXRPZUSD \
  --kraken-csv /path/to/XRPUSD_1440.csv --output data/rtm-xrp-examples.json
python scripts/rtm-train.py data/rtm-xrp-examples.json --output data/rtm-xrp-model.json
```

The exporter requires 250 dates with non-overlapping outcome windows. Each chronological split needs at least eight distinct dates for each touch and reaction outcome. The trainer requires PyTorch in the Python environment. It uses separate splits for fitting, early stopping, calibration and final testing. Artifact export requires better held-out Brier scores than the base-rate and linear models, plus acceptable calibration. Reordering candidates also requires improved held-out selection results against the heuristic.

Set `RTM_RETEST_MODEL` to the artifact's absolute path before starting Next.js. The server checks its version and dimensions, requires the same Kraken pair and feature coverage, and uses closed candles after the test period. The dashboard shows an unavailable state until those conditions are met.

## Trained market-confluence model

The rules remain the source of RTM zones and invalidation. A causal temporal convolutional network estimates two outcomes for an automatically detected three-index scenario: whether all three zones are reached within seven days (with arrivals no more than two days apart), and whether the coin’s own base is touched conditional on aligned index arrivals. The displayed joint probability is the product of those two calibrated estimates. The coin target estimate is withheld when no eligible coin base exists.

Features are frozen at the decision cutoff: a 60-day sequence containing volatility-normalized 1-day, 7-day and 30-day returns for BTC, ETH, the remainder of the market, TOTAL, and the selected coin; BTC/ETH shares; and a missing-coin mask. Static features describe each index/coin zone’s distance, width, age, strength, touches, pattern and scenario side. Any coin observations after the cutoff are ignored. Coin exports and index exports must use matching closed UTC dates.

The offline trainer uses a compact causal TCN (dilations 1, 2, 4 and 8) and compares it with both a training base-rate predictor and a regularized linear model. Dates—not the two demand/supply scenarios—are the independent groups. Chronological train, validation, calibration and test periods are separated; seven-day label windows are purged at boundaries. Artifact export is deliberately strict: at least 250 eligible non-overlapping dates, both outcomes in each split, at least eight distinct outcome dates per class and split, lower held-out Brier scores than both baselines for alignment, conditional coin touch and their joint outcome, calibration error no greater than 0.15, and stability checks across held-out periods. A model that fails any gate is not promoted. Historical replay remains visible even when no neural model passes.

### Train locally

Use exact daily TradingView exports named `TOTAL.csv`, `TOTAL2.csv` and `TOTAL3.csv`, plus the matching Kraken daily candles from the scanner cache or a Kraken 1440-minute OHLCVT archive. Supply the Kraken pair so the artifact cannot be applied to a different market. A TradingView coin CSV can be used for research reports but is blocked for model export because inference uses Kraken candles. The exporter opens the scanner database read-only; training and inference run on the local machine. Generated examples and weights stay under the ignored `data/` directory.

```sh
# Install PyTorch in the Python environment used for this local training run.
python3 -m pip install torch

npm run rtm:training -- --coin XRP --pair XXRPZUSD \
  --indices /path/to/tradingview-exports \
  --kraken-csv /path/to/XRPUSD_1440.csv \
  --output data/rtm-xrp-confluence-examples.json

npm run rtm:train-confluence -- data/rtm-xrp-confluence-examples.json \
  --output data/rtm-xrp-confluence-model.json
```

Review the JSON report before training. It reports the exact date coverage, eligible zones, alignment labels, coin-target labels, and split blockers. `--output` refuses to overwrite existing files and produces no dataset if the source or sample checks fail. The trainer likewise produces no model artifact when out-of-sample checks fail. Set `RTM_CONFLUENCE_MODEL` to the absolute path of a promoted artifact before starting Next.js. Inference only uses subsequent closed dates, the same coin/pair and exact TradingView series; manually entered zones do not receive model probabilities.

The repository contains no local scanner database or historical CSV exports, and no trained weights are checked in. Therefore, it cannot truthfully report a trained result until the operator supplies local historical data and runs these commands.

## Cross-chart explanation and local LM Studio

The RTM page overlays TOTAL, TOTAL2, TOTAL3 and the selected coin on common closed UTC dates, indexed to 100 at the start of the selected 30/90/180-day window. A companion table compares 1-day, 1-week, 1-month and 3-month percentage moves. This deliberately compares returns rather than raw values: a coin price and aggregate market capitalization are different units. The page also provides a deterministic, rule-based explanation of the current zones and historical replay.

For optional local-language analysis, start LM Studio’s OpenAI-compatible server and load a model, then configure:

```sh
LM_STUDIO_BASE_URL=http://127.0.0.1:1234/v1
# Optional; without it, the first model returned by /v1/models is used.
LM_STUDIO_MODEL=your-loaded-model-id
```

The `Explain with LM Studio` action recomputes the current RTM evidence on the Next.js server and sends a compact, structured snapshot only to a loopback URL. The route rejects non-local hosts; it has no cloud fallback and does not send the historical CSV or database. LM Studio provides prose only: it cannot modify model probabilities, create alerts, write data, or place trades. The deterministic reading remains available if LM Studio is stopped. Treat local-model prose as potentially mistaken and verify the structured figures.

## WebAssembly

The RTM analysis uses a WebAssembly kernel for price-band intersection during both base detection and scenario replay. TypeScript applies the timing and invalidation rules and builds the explanation. The WAT source is in `frontend/src/rtm-zone.wat`. The TypeScript implementation also runs when WebAssembly is unavailable.

Daily coin model training runs offline in Python. Its artifact runs through TypeScript inference on the Next.js server.

## References

- [TradingView market capitalization and dominance definitions](https://www.tradingview.com/support/solutions/43000550480-where-do-i-find-crypto-market-capitalization-and-dominance/)
- [TradingView chart exports](https://www.tradingview.com/support/solutions/43000537255-how-to-export-chart-data/)
- [CoinBoss market-cap series and coverage](https://www.coinboss.com/api-docs/reference/indicators-marketcap)
- [Kraken OHLC API](https://docs.kraken.com/api-reference/market-data/get-ohlc-data)
- [Read The Market’s rally-base-drop and drop-base-rally discussion](https://www.youtube.com/watch?v=MEFDqZAYwq0)
