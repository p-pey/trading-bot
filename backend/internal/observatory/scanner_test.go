package observatory

import (
	"context"
	"errors"
	"math"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func testStore(t *testing.T) *Store {
	t.Helper()
	s, e := OpenStore(filepath.Join(t.TempDir(), "test.sqlite"))
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { s.DB.Close() })
	return s
}
func must(t *testing.T, e error) {
	t.Helper()
	if e != nil {
		t.Fatal(e)
	}
}

type candleRefreshMarket struct {
	FixtureMarket
	staleBTC bool
	calls    map[string]int
}

func (m *candleRefreshMarket) Bars(ctx context.Context, asset Asset, limit int) ([]Bar, error) {
	m.calls[asset.ID]++
	bars, err := m.FixtureMarket.Bars(ctx, asset, limit)
	if asset.ID == "BTC" && m.staleBTC {
		bars = bars[:len(bars)-1]
	}
	return bars, err
}

type historicalPageMarket struct {
	FixtureMarket
	calls   []int64
	product string
}

func (m *historicalPageMarket) HistoricalDailyPage(_ context.Context, _ Asset, endBefore int64) (HistoricalDailyPage, error) {
	m.calls = append(m.calls, endBefore)
	start, end := CoinbaseDailyWindow(m.Now(), endBefore)
	bucket := start + Day
	return HistoricalDailyPage{
		Source:     "Coinbase Exchange",
		Product:    m.product,
		Status:     "available",
		Start:      start,
		NextBefore: start,
		Candles:    []DailyPrice{{At: bucket, Close: 100 + float64(len(m.calls)), Low: ptr(99), High: ptr(101)}},
	}, nil
}

func TestCandlesRetryStaleBenchmarkWithoutRevisingDecision(t *testing.T) {
	s := testStore(t)
	hour := int64(500_000 * Hour)
	cutoff := hour + DecisionDelay
	now := hour + Minute
	market := &candleRefreshMarket{
		FixtureMarket: FixtureMarket{Now: func() int64 { return now }},
		staleBTC:      true,
		calls:         map[string]int{},
	}
	scanner := NewScanner(s, market)
	scanner.now = market.Now
	ctx := context.Background()
	must(t, scanner.Universe(ctx))
	for i := 0; i < 2; i++ {
		if e := scanner.Candles(ctx, hour, 0); e == nil || !strings.Contains(e.Error(), "BTC candles: missing hourly candle") {
			t.Fatalf("expected stale benchmark error, got %v", e)
		}
		now += Minute
	}
	if market.calls["BTC"] != 2 || market.calls["ETH"] != 1 {
		t.Fatalf("unexpected provider calls during retries: %v", market.calls)
	}
	btc, err := Latest[[]Bar](s.DB, "bars", "BTC", now)
	must(t, err)
	if btc != nil {
		t.Fatal("stale BTC candles were stored for the current hour")
	}
	must(t, scanner.Decide(cutoff, hour, cutoff))
	now = cutoff + Minute
	market.staleBTC = false
	must(t, scanner.Candles(ctx, hour, 0))
	hourly, err := Latest[[]Bar](s.DB, "rtm-hourly", "BTC", now)
	must(t, err)
	if hourly == nil || len(hourly.Value) != 720 || hourly.Value[0].O <= 0 || hourly.Value[len(hourly.Value)-1].T != hour-Hour {
		t.Fatalf("expected 720 complete hourly bars with OHLCV, got %+v", hourly)
	}
	rally, err := Latest[*RallyStats](s.DB, "btc-rallies", "ETH", now)
	must(t, err)
	if rally == nil || rally.At != now || rally.Value == nil || rally.Value.AsOf != hour {
		t.Fatalf("expected recovered BTC-aligned rally history, got %+v", rally)
	}
	must(t, scanner.Decide(cutoff, hour, now))
	expansion, err := Latest[ExpansionRun](s.DB, "btc-expansion", "all", now)
	must(t, err)
	if expansion == nil || expansion.Value.Bitcoin != nil || expansion.Value.Issued != cutoff {
		t.Fatalf("after-cutoff candles changed the issued expansion decision: %+v", expansion)
	}
}

func TestRTMHistoryPagesAreMergedAndReplaced(t *testing.T) {
	s := testStore(t)
	now := time.Date(2026, 12, 19, 12, 0, 0, 0, time.UTC).UnixMilli()
	market := &historicalPageMarket{
		FixtureMarket: FixtureMarket{Now: func() int64 { return now }},
		product:       "BTC-USD",
	}
	scanner := NewScanner(s, market)
	scanner.now = func() int64 { return now }
	must(t, Put(s.DB, "universe", "all", now, []Asset{{ID: "BTC", Pair: "XXBTZUSD"}}))

	must(t, scanner.RTMHistory(context.Background(), math.MaxInt64))
	first, err := Latest[RTMPriceHistory](s.DB, "rtm-history", "BTC", now)
	must(t, err)
	if first == nil || len(first.Value.Daily) != 1 || first.Value.Status != "backfilling" || len(market.calls) != 1 || market.calls[0] != 0 {
		t.Fatalf("unexpected first history page: %+v; cursors=%v", first, market.calls)
	}

	now += 10 * Minute
	must(t, scanner.RTMHistory(context.Background(), math.MaxInt64))
	merged, err := Latest[RTMPriceHistory](s.DB, "rtm-history", "BTC", now)
	must(t, err)
	if merged == nil || len(merged.Value.Daily) != 2 || merged.Value.Daily[0].At >= merged.Value.Daily[1].At || len(market.calls) != 2 || market.calls[1] != first.Value.DailyNextBefore {
		t.Fatalf("backfill did not merge chronologically: %+v; cursors=%v", merged, market.calls)
	}
	var rows int
	must(t, s.DB.QueryRow("SELECT count(*) FROM observation WHERE kind='rtm-history' AND id='BTC'").Scan(&rows))
	if rows != 1 {
		t.Fatalf("stored %d full history snapshots instead of one replaceable row", rows)
	}
}

func TestDecisionIsAtomicImmutableAndUsesCutoff(t *testing.T) {
	s := testStore(t)
	now := int64(1800000000000)
	hour := now / Hour * Hour
	cutoff := hour + DecisionDelay
	market := FixtureMarket{Now: func() int64 { return cutoff - 1 }}
	scanner := NewScanner(s, market)
	scanner.now = market.Now
	ctx := context.Background()
	must(t, scanner.Universe(ctx))
	must(t, scanner.Quotes(ctx))
	must(t, scanner.Candles(ctx, hour, 0))
	must(t, scanner.News(ctx, "CoinDesk"))
	must(t, Put(s.DB, "bars", "BTC", cutoff+1, []Bar{}))
	must(t, scanner.Decide(cutoff, hour, cutoff))
	run, e := Latest[Signal](s.DB, "signal", "BTC", cutoff)
	must(t, e)
	if run == nil || run.Value.Direction != "BULLISH" {
		t.Fatalf("unexpected signal %+v", run)
	}
	must(t, scanner.Decide(cutoff, hour, cutoff+1))
	var count int
	must(t, s.DB.QueryRow("SELECT count(*) FROM observation WHERE kind='signal'").Scan(&count))
	if count != 3 {
		t.Fatalf("got %d signals", count)
	}
	must(t, Put(s.DB, "quote", "BTC", cutoff+4*Hour, Quote{330, 330}))
	v, e := Outcome(s.DB, run.Value, cutoff+4*Hour)
	must(t, e)
	if v == nil || *v <= 0 {
		t.Fatal("expected positive measured outcome")
	}
	v, e = Outcome(s.DB, run.Value, cutoff+4*Hour-1)
	must(t, e)
	if v != nil {
		t.Fatal("measured before target")
	}
	e = s.Transaction(func(q Queryer) error {
		if e := Put(q, "test", "a", 1, 1); e != nil {
			return e
		}
		return errors.New("interrupted")
	})
	if e == nil {
		t.Fatal("expected rollback")
	}
	r, e := Latest[int](s.DB, "test", "a", 2)
	must(t, e)
	if r != nil {
		t.Fatal("uncommitted value leaked")
	}
}
func TestDecisionRollsBackOnWriteFailure(t *testing.T) {
	s := testStore(t)
	cutoff := int64(1000*Hour + DecisionDelay)
	must(t, Put(s.DB, "universe", "all", cutoff, []Asset{{ID: "BTC"}, {ID: "ETH"}}))
	_, e := s.DB.Exec("CREATE TRIGGER reject_eth BEFORE INSERT ON observation WHEN NEW.kind='signal' AND NEW.id='ETH' BEGIN SELECT RAISE(ABORT,'test failure'); END")
	must(t, e)
	scanner := NewScanner(s, FixtureMarket{})
	if scanner.Decide(cutoff, cutoff/Hour*Hour, cutoff) == nil {
		t.Fatal("expected publication failure")
	}
	var count int
	must(t, s.DB.QueryRow("SELECT count(*) FROM observation WHERE kind IN ('signal','run','btc-expansion')").Scan(&count))
	if count != 0 {
		t.Fatalf("partial run published: %d", count)
	}
}
func TestMissedCutoffRecordsGapWithoutSignals(t *testing.T) {
	s := testStore(t)
	cutoff := int64(1000*Hour + DecisionDelay)
	must(t, Put(s.DB, "universe", "all", cutoff, []Asset{{ID: "BTC"}}))
	scanner := NewScanner(s, FixtureMarket{})
	must(t, scanner.Decide(cutoff, cutoff/Hour*Hour, cutoff+DecisionWindow))
	gap, e := Latest[DecisionGap](s.DB, "decision-gap", "all", cutoff)
	must(t, e)
	if gap == nil || gap.Value.Count != 1 || gap.Value.Issued != cutoff+DecisionWindow {
		t.Fatalf("unexpected gap: %+v", gap)
	}
	run, e := Latest[jsonRun](s.DB, "run", "all", cutoff)
	must(t, e)
	if run != nil {
		t.Fatal("late run published")
	}
	must(t, scanner.Decide(cutoff, cutoff/Hour*Hour, cutoff))
	run, e = Latest[jsonRun](s.DB, "run", "all", cutoff)
	must(t, e)
	if run != nil {
		t.Fatal("missed cutoff revised")
	}
}
func TestLeaseExclusionAndRestart(t *testing.T) {
	s := testStore(t)
	must(t, s.Lease("first", 100))
	if s.Lease("second", 200) == nil {
		t.Fatal("second writer accepted")
	}
	must(t, s.Release("first"))
	must(t, s.Lease("second", 300))
	must(t, s.Lease("third", 30300))
}
func TestOutcomeRejectsStaleQuotes(t *testing.T) {
	s := testStore(t)
	signal := Signal{ID: "BTC", Issued: 1000000}
	must(t, Put(s.DB, "quote", "BTC", signal.Issued-3*Minute, Quote{100, 100}))
	must(t, Put(s.DB, "quote", "BTC", signal.Issued+4*Hour, Quote{120, 120}))
	v, e := Outcome(s.DB, signal, signal.Issued+4*Hour)
	must(t, e)
	if v != nil {
		t.Fatal("used stale quote")
	}
}
