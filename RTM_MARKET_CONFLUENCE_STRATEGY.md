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

## Market-confluence learning design

Use a temporal model to rank supported scenarios once enough aligned history has been recorded. The structural rules remain the way the dashboard identifies and explains bases.

- **Inputs.** A 60-day sequence of returns and distances to active bases, normalised by trailing volatility. Encode BTC, ETH and the remaining market as separate components derived from the nested indices. Include the coin’s relative return, daily range, base age, retests and side. Preserve data availability with a mask and keep every feature timestamped at the decision cutoff.
- **Model.** A small causal temporal convolutional network with dilation 1, 2 and 4, followed by separate output heads. Predict whether the three zones align within seven days, whether the coin reaches its base conditional on that alignment, and coin downside or upside quantiles during the alignment window. Train the conditional head only on examples with confirmed index alignment. Train a separate reaction head only after zone arrival is observed.
- **Evaluation.** Split chronologically and group coins by market date. Purge overlapping seven-day label windows between splits. Start with at least 250 independent market windows and positive examples spanning more than one regime. Compare against the deterministic replay, a base-rate classifier and a linear volatility baseline. Evaluate probability calibration and Brier score, precision at a fixed alert rate, quantile coverage, and coverage when the model abstains. Record the source, feature version and date ranges with every model artifact.
- **Promotion.** Enable a neural probability only after it improves on the baselines across held-out periods and meets calibration and coverage gates. Use a held-out calibration split. Return unavailable when the exact series, asset history, regime or calibrated evidence is missing. Multiple coins from the same market date do not multiply the effective market sample.

The dashboard currently runs the market-confluence base detector and replay. Its neural estimates are a future extension of the replay.

Run the offline data preparation command from the repository root. It opens the local scanner database read-only and defaults to XRP. Pass the export folder to compare the exact TradingView indices with the cached Kraken candles.

```sh
npm run rtm:training -- --coin XRP --indices /path/to/exports
```

The report gives the longest run of consecutive common dates and the number of complete windows. One window needs 68 daily closes, including the cutoff close, 60 prior days, and seven outcome days. The report then counts windows with eligible RTM bases and labeled outcomes. Both sides of the same cutoff stay together. The chronological train, validation, and test groups share no outcome days. A window with missing coin history can still label market alignment. If the cached coin candles cover too short a period, pass a daily USD export for the matching Kraken pair with `--coin-csv /path/to/XRPUSD.csv`. Add `--output data/rtm-training-xrp.json` to save the examples when the source and sample checks pass. Run `npm run rtm:training -- --help` for all options.

## WebAssembly

The RTM analysis uses a WebAssembly kernel for price-band intersection during both base detection and scenario replay. TypeScript applies the timing and invalidation rules and builds the explanation. The WAT source is in `frontend/src/rtm-zone.wat`. The TypeScript implementation also runs when WebAssembly is unavailable.

Daily coin model training runs offline in Python. Its artifact runs through TypeScript inference on the Next.js server.

## References

- [TradingView market capitalization and dominance definitions](https://www.tradingview.com/support/solutions/43000550480-where-do-i-find-crypto-market-capitalization-and-dominance/)
- [TradingView chart exports](https://www.tradingview.com/support/solutions/43000537255-how-to-export-chart-data/)
- [CoinBoss market-cap series and coverage](https://www.coinboss.com/api-docs/reference/indicators-marketcap)
- [Kraken OHLC API](https://docs.kraken.com/api-reference/market-data/get-ohlc-data)
- [Read The Market’s rally-base-drop and drop-base-rally discussion](https://www.youtube.com/watch?v=MEFDqZAYwq0)
