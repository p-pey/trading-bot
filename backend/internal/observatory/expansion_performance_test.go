package observatory

import (
	"encoding/json"
	"math"
	"strings"
	"testing"
)

func TestExpansionDecisionRequiresRelativeStrengthAtCutoff(t *testing.T) {
	hour := int64(500_000 * Hour)
	cutoff := hour + DecisionDelay
	btcBars, coinBars := make([]Bar, 25), make([]Bar, 25)
	for i := range btcBars {
		at := hour - int64(25-i)*Hour
		btcBars[i] = Bar{T: at, C: 100}
		coinBars[i] = Bar{T: at, C: 50}
	}
	btcBars[24].C, coinBars[24].C = 102, 52
	stats := RallyStats{AsOf: hour, MedianExcess: 1, Wins: 6, Trials: 8, RelativeDay: 1, RelativeWeek: 1, RelativeFourHours: 1}
	for _, c := range []struct {
		name          string
		coin, btc     Quote
		btcDelay      int64
		state, reason string
	}{
		{"still outperforming", Quote{52, 52}, Quote{102, 102}, 0, "CONFIRMED", "still outperforming"},
		{"gain reversed", Quote{50, 50}, Quote{102, 102}, 0, "SETUP", "gave back"},
		{"no relative gain", Quote{51, 51}, Quote{102, 102}, 0, "SETUP", "gave back"},
		{"different polls", Quote{52, 52}, Quote{102, 102}, -1, "UNAVAILABLE", "same poll"},
		{"stale benchmark", Quote{52, 52}, Quote{102, 102}, -3 * Minute, "UNAVAILABLE", "stale BTC quote"},
		{"future benchmark", Quote{52, 52}, Quote{102, 102}, Minute, "UNAVAILABLE", "stale BTC quote"},
		{"wide benchmark spread", Quote{52, 52}, Quote{102, 103}, 0, "WATCH", "BTC bid–ask spread"},
	} {
		t.Run(c.name, func(t *testing.T) {
			store := testStore(t)
			scanner := NewScanner(store, FixtureMarket{})
			must(t, Put(store.DB, "universe", "all", hour, []Asset{{ID: "BTC"}, {ID: "ETH", Turnover: 1e6}}))
			must(t, Put(store.DB, "bars", "BTC", hour, btcBars))
			must(t, Put(store.DB, "bars", "ETH", hour, coinBars))
			must(t, Put(store.DB, "btc-rallies", "ETH", hour, stats))
			must(t, Put(store.DB, "quote", "BTC", cutoff+c.btcDelay, c.btc))
			must(t, Put(store.DB, "quote", "ETH", cutoff, c.coin))
			must(t, scanner.Decide(cutoff, hour, cutoff+Minute))
			run, err := Latest[ExpansionRun](store.DB, "btc-expansion", "all", cutoff)
			must(t, err)
			if run == nil || run.Value.Version != "1.1" || !run.Value.Bitcoin.Confirmed {
				t.Fatalf("expected a versioned BTC breakout, got %+v", run)
			}
			signal := run.Value.Signals["ETH"]
			if signal.State != c.state || !strings.Contains(signal.Reason, c.reason) {
				t.Fatalf("got %+v, want %s with %q", signal, c.state, c.reason)
			}
		})
	}
}

func TestExpansionPerformanceSnapshotUsesIssuanceAndPairedEndpoints(t *testing.T) {
	s := testStore(t)
	cutoff := int64(500_000*Hour + DecisionDelay)
	issued := cutoff + Minute
	target := issued + 4*Hour
	putRun := func(version string, at int64, symbols ...string) {
		signals := map[string]ExpansionSignal{"WATCHED": {State: "WATCH"}}
		for _, symbol := range symbols {
			signals[symbol] = ExpansionSignal{State: "CONFIRMED"}
		}
		must(t, Put(s.DB, "btc-expansion", "all", at, ExpansionRun{Version: version, Cutoff: at, Issued: at + Minute, Signals: signals}))
	}
	putRun("old", cutoff-8*Day, "ETH")
	putRun("1.0", cutoff-Hour)
	putRun("1.1", cutoff, "ETH", "SOL", "DOGE", "XRP", "NEAR")
	putRun("1.1", target-Hour, "ETH")
	putRun("future", target, "ETH")
	putQuote := func(symbol string, at int64, mid float64) {
		must(t, Put(s.DB, "quote", symbol, at, Quote{mid, mid}))
	}
	for _, symbol := range []string{"ETH", "SOL", "DOGE", "XRP", "NEAR"} {
		putQuote(symbol, cutoff, 5)
		putQuote(symbol, issued, 10)
	}
	putQuote("BTC", cutoff, 100)
	putQuote("BTC", issued, 100)
	putQuote("BTC", target, 120)
	putQuote("ETH", target, 15)    // +25% against BTC
	putQuote("SOL", target, 11)    // up in USD, down against BTC
	putQuote("DOGE", target, 12)   // flat against BTC
	putQuote("XRP", target-1, 25)  // a different poll from the benchmark
	putQuote("NEAR", target+1, 25) // observed after the measurement time

	summary := func(at int64) map[string]expansionPerformance {
		t.Helper()
		snapshot, err := s.Snapshot("performance", "", at, false)
		must(t, err)
		groups := map[string]expansionPerformance{}
		for _, row := range snapshot.Rows {
			if row.Kind == "btc-expansion-performance" {
				var group expansionPerformance
				must(t, json.Unmarshal(row.Value, &group))
				groups[row.ID] = group
				if row.At != at || row.ID != group.Version {
					t.Fatalf("unexpected summary row: %+v", row)
				}
			}
		}
		return groups
	}
	if got := summary(target - 1)["1.1"]; got.Pending != 6 || got.Measured != 0 || got.HitRate != nil {
		t.Fatalf("outcomes before the four-hour target: %+v", got)
	}
	groups := summary(target + 1)
	if len(groups) != 2 || groups["1.0"].Scans != 1 || groups["1.0"].HitRate != nil || groups["1.0"].Median != nil {
		t.Fatalf("wrong cutoff or version grouping: %+v", groups)
	}
	got := groups["1.1"]
	if got.Scans != 2 || got.ConfirmingScans != 2 || got.Confirmed != 6 || got.Pending != 1 || got.Unavailable != 2 || got.Measured != 3 ||
		got.HitRate == nil || math.Abs(*got.HitRate-100.0/3) > 1e-9 || got.Median == nil || math.Abs(*got.Median) > 1e-9 {
		t.Fatalf("wrong BTC-relative outcome summary: %+v", got)
	}
}
