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

The scanner publishes a **Confirmed signal** only when both of these additional conditions are met.

1. BTC gained at least 1% over the latest four closed hours, and its latest hourly close exceeds all 24 preceding hourly closes.
2. The coin’s BTC-denominated price rose over those same four closed hours.

For example, if BTC rises 2% and the coin rises 3% over the same four hours, the coin gained 1 percentage point more than BTC. Its price measured in BTC rose about 0.98%. If the earlier setup conditions and BTC breakout also hold, the scanner confirms the signal.

**Watch** means the market misses a setup condition or liquidity requirement. **Unavailable** means required candles or quotes are missing or stale. A market can remain a Setup after BTC breaks out while the coin catches up. The dashboard displays the reason for each state.

## What happens when the project runs

`npm start` and `npm run dev` start quote collection, the live WebSocket and the hourly analysis. The BTC rally screen fills as the candle collector receives aligned history. The scanner evaluates the strategy five minutes after each UTC hour and publishes a dated, versioned result. Decisions use observations collected by the cutoff. The result expires at the next hourly cutoff. A missed scan records a gap, and the next completed scan evaluates fresh inputs.

The existing **Directional score** addresses the coin’s USD outlook. **Expansion signal** addresses outperformance against BTC and appears on the BTC rally screen and coin page. The strategy issues research signals without placing orders.

## How to measure results

For each historical Confirmed signal, compare the coin/BTC midpoint at issuance with its midpoint four hours later using quotes already observed by each timestamp. A positive change is a hit. For missing or stale quotes, count the outcome as unavailable. Keep expired and missed signals in the record. Report sample size, hit rate, median BTC-relative change and drawdowns before interpreting results.

The one-percent BTC trigger, $1 million turnover floor, sample floor and historical lookback are initial assumptions. Evaluate them on time-ordered samples and reserve separate dates for validation before changing thresholds. High historical upside can come with larger losses in BTC selloffs. These rules are implemented as deterministic TypeScript so the inputs, decision and outcome can be reproduced.

The historical inputs come from [Kraken’s spot OHLC endpoint](https://docs.kraken.com/api-reference/market-data/get-ohlc-data). Live prices come from the [Kraken public ticker WebSocket](https://docs.kraken.com/exchange/api-reference/spot-websocket-v2/ticker).
