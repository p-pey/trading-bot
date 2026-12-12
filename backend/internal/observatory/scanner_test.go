package observatory

import (
	"context"
	"errors"
	"path/filepath"
	"testing"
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
