# BTC expansion strategy

## What the scanner is looking for

When Bitcoin starts a strong move higher, look for tracked coins that have a history of gaining more than BTC in similar moves and are already strengthening against it. A coin can rise in USD and still lose ground to Bitcoin. The decision therefore measures returns in BTC as well as USD.

The scanner tracks Kraken USD spot markets and uses Bitcoin as the benchmark. A BTC-denominated price divides the coin’s USD price by BTC’s USD price. A positive change in that ratio means the coin gained ground against BTC.

## Historical screen

Use the latest 30 days of closed Kraken hourly candles. Divide history into non-overlapping four-hour UTC windows ending at 00:00, 04:00, 08:00, 12:00, 16:00 and 20:00. Exclude windows that overlap the current four-hour move.

- A BTC rally window gains at least 1% in USD. A BTC selloff window loses at least 1%.
- A comparison needs at least eight rally windows and valid hourly candles for at least 80% of Bitcoin’s rally windows. Align the coin and BTC to the same closing hours.
- In each rally window, subtract BTC’s percentage return from the coin’s USD percentage return. The median of those differences is the **median rally edge**, in percentage points.
- Count how often the coin strictly beat BTC. Track median selloff edge separately when at least eight matching selloff windows and 80% coverage are available.
- Compare the coin’s BTC-denominated closing price to the same ratio one day and one week earlier. Both changes must be positive for a setup.

The Markets page ranks matching coins by median rally edge. The expanded table includes other screened markets and makes it possible to compare rally performance, recent BTC strength, selloff performance and turnover together.

## From setup to signal

To qualify for a **Setup**, a coin must have a positive median rally edge, beat BTC in more than half of the matched rallies and have positive 24-hour and 7-day BTC-relative returns. It also needs at least $1 million in rolling 24-hour USD turnover from the latest universe snapshot and a valid bid and ask observed within three minutes before the cutoff, with a spread of no more than 0.5%.

The scanner publishes a **Confirmed signal** when these additional conditions are met.

1. BTC gained at least 1% over the latest four closed hours, and its latest hourly close exceeds all 24 preceding hourly closes.
2. The coin’s BTC-denominated price rose over those same four closed hours.
3. The latest coin and BTC quotes available at the cutoff come from the same poll less than three minutes earlier. The BTC spread is at most 0.5%, and the coin/BTC midpoint ratio still exceeds the ratio at the start of the four-hour move. This check is part of strategy version 1.1.

If BTC rises 2% and the coin rises 3% over the same four hours, the coin gained 1 percentage point more than BTC. Its price measured in BTC rose about 0.98%. If the coin gives back that entire relative gain before cutoff, it stays a Setup.

**Watch** means the market misses a setup condition or liquidity requirement. **Unavailable** means required candles or quotes are missing or stale. A market can remain a Setup after BTC breaks out while the coin catches up. The dashboard displays the reason for each state.

## What happens when the project runs

`npm start` and `npm run dev` start quote collection, the live WebSocket and the hourly analysis. The BTC rally screen fills as the candle collector receives aligned history. The scanner evaluates the strategy five minutes after each UTC hour and publishes a dated, versioned result. Decisions use observations collected by the cutoff. The result expires at the next hourly cutoff. A missed scan records a gap, and the next completed scan evaluates fresh inputs.

If the expansion panel shows an expired or missed scan, open Feed health to see the last candle and quote requests. The scanner retries failed hourly candle requests throughout the hour. Candles collected after the cutoff can refresh the historical rally screen. Published decisions keep their original evidence.

The existing **Directional score** addresses the coin’s USD outlook. **Expansion signal** addresses outperformance against BTC and appears on the BTC rally screen and coin page. The strategy issues research signals without placing orders.

## How to measure results

The Outcomes page summarizes published scans by strategy version for the last seven days. It shows the number of scans, scans with confirmations, confirmed coins, measured outcomes, pending outcomes, and outcomes with missing quote pairs. Several coins can confirm in the same scan, and adjacent scans can share much of their four-hour outcome window.

For each historical Confirmed signal, Go compares the coin/BTC midpoint at issuance with its midpoint four hours later. Each endpoint uses the latest quotes at or before that endpoint, with both quotes from the same poll and less than three minutes old. A strictly positive BTC-relative change is a hit. The hit rate and median use measured outcomes only. Completed scans stay in the published history after expiry. Missed scans are recorded in Feed health.

## Plan for evaluating changes

1. Use version 1.1 and track both confirmation frequency and quote coverage. The cutoff check addresses reversals between candle close and signal issuance.
2. Once there are enough distinct BTC breakouts across multiple market conditions, compare version 1.1 with the closed-candle rule on the same recorded inputs. Track subsequent BTC-relative returns, downside and the percentage of candidates each rule confirms.
3. Reserve a later period for validation. Group the coins by BTC event and keep overlapping four-hour outcome windows on the same side of each split. Use that comparison before changing the BTC trigger, turnover floor, historical sample floor or lookback.

The historical inputs come from [Kraken’s spot OHLC endpoint](https://docs.kraken.com/api-reference/market-data/get-ohlc-data). Live prices come from the [Kraken public ticker WebSocket](https://docs.kraken.com/exchange/api-reference/spot-websocket-v2/ticker).
