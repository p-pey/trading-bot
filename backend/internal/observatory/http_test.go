package observatory

import (
	"context"
	"encoding/json"
	"github.com/gorilla/websocket"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestSnapshotContractAndValidation(t *testing.T) {
	s := testStore(t)
	now := nowMillis()
	must(t, Put(s.DB, "universe", "all", now, []Asset{{ID: "BTC", Pair: "XBTUSD", Turnover: 100}}))
	must(t, Put(s.DB, "quote", "BTC", now, Quote{100, 101}))
	must(t, Put(s.DB, "rtm-daily", "BTC", now, []DailyPrice{}))
	h := NewHandler(s, false, slog.New(slog.NewTextHandler(io.Discard, nil)))
	for _, c := range []struct {
		method, path string
		status       int
	}{{"GET", "/healthz", 200}, {"GET", "/v1/snapshot?view=markets", 200}, {"GET", "/v1/snapshot?view=coin&id=BTC", 200}, {"GET", "/v1/snapshot?view=coin&id=../etc", 400}, {"GET", "/v1/snapshot?view=unknown", 400}, {"POST", "/v1/snapshot?view=markets", 405}} {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest(c.method, c.path, nil))
		if w.Code != c.status {
			t.Fatalf("%s got %d: %s", c.path, w.Code, w.Body)
		}
		if c.status == 200 && c.path == "/v1/snapshot?view=markets" {
			var snapshot Snapshot
			must(t, json.Unmarshal(w.Body.Bytes(), &snapshot))
			if snapshot.Version != 1 || snapshot.Demo || len(snapshot.Rows) != 2 {
				t.Fatalf("unexpected snapshot %+v", snapshot)
			}
			if w.Header().Get("Cache-Control") != "no-store" {
				t.Fatal("cacheable snapshot")
			}
		}
	}
}
func TestRelayOriginFramesAndReadOnlyPolicy(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	relay := NewQuoteRelay("3000")
	relay.Status("live")
	relay.Observe("BTC", Quote{100, 101}, 100)
	relay.Observe("BTC", Quote{1, 2}, 99)
	server := httptest.NewServer(relay.Handler(ctx))
	defer server.Close()
	address := "ws" + strings.TrimPrefix(server.URL, "http") + "/quotes"
	headers := http.Header{"Origin": []string{"http://evil.example"}}
	if c, r, e := websocket.DefaultDialer.Dial(address, headers); e == nil {
		c.Close()
		t.Fatal("foreign origin accepted")
	} else if r != nil {
		r.Body.Close()
	}
	headers.Set("Origin", "http://127.0.0.1:3000")
	conn, _, e := websocket.DefaultDialer.Dial(address, headers)
	must(t, e)
	defer conn.Close()
	conn.SetReadDeadline(time.Now().Add(2 * time.Second))
	var frame QuoteFrame
	must(t, conn.ReadJSON(&frame))
	if frame.Status != "live" || frame.Quotes["BTC"].Value.Bid != 100 {
		t.Fatal("bad frame")
	}
	must(t, conn.WriteMessage(websocket.TextMessage, []byte("mutate")))
	for {
		_, _, e = conn.ReadMessage()
		if e != nil {
			break
		}
	}
	if !websocket.IsCloseError(e, websocket.ClosePolicyViolation) {
		t.Fatalf("expected read-only close: %v", e)
	}
}
func TestConfigRejectsConflictingPortsAndDemoLiveDB(t *testing.T) {
	for _, key := range []string{"PORT", "API_PORT", "QUOTE_PORT", "SCANNER_DB", "SCANNER_DEMO"} {
		t.Setenv(key, "")
	}
	c, e := ConfigFromEnv()
	must(t, e)
	if c.APIPort != "3002" || c.QuotePort != "3001" || c.DBPath != "data/live.sqlite" {
		t.Fatalf("bad defaults %+v", c)
	}
	t.Setenv("API_PORT", "3001")
	if _, e = ConfigFromEnv(); e == nil {
		t.Fatal("conflicting ports accepted")
	}
	t.Setenv("API_PORT", "")
	t.Setenv("SCANNER_DEMO", "1")
	t.Setenv("SCANNER_DB", "data/live.sqlite")
	if _, e = ConfigFromEnv(); e == nil {
		t.Fatal("demo may write live database")
	}
}

func TestSnapshotKeepsCutoffAndValidExpiredRun(t *testing.T) {
	s := testStore(t)
	now := nowMillis()
	old := now - 8*Day
	must(t, Put(s.DB, "universe", "all", old, []Asset{{ID: "BTC"}}))
	must(t, Put(s.DB, "run", "all", old, jsonRun{old, 1}))
	must(t, Put(s.DB, "signal", "BTC", old, Signal{ID: "BTC", Cutoff: old, Issued: old}))
	must(t, Put(s.DB, "run", "all", now-1000, jsonRun{now + DecisionWindow, 1}))
	must(t, Put(s.DB, "signal", "BTC", now-1000, Signal{ID: "BTC", Cutoff: now - 1000, Issued: now + DecisionWindow}))
	must(t, Put(s.DB, "quote", "BTC", now-1000, Quote{100, 100}))
	must(t, Put(s.DB, "quote", "BTC", now, Quote{200, 200}))
	snapshot, e := s.Snapshot("markets", "", now-1, false)
	must(t, e)
	foundRun, foundSignal, foundQuote := false, false, false
	for _, r := range snapshot.Rows {
		switch r.Kind {
		case "run":
			foundRun = true
			if r.At != old {
				t.Fatal("late legacy run selected")
			}
		case "signal":
			foundSignal = true
			if r.At != old {
				t.Fatal("late legacy signal selected")
			}
		case "quote":
			foundQuote = true
			if r.At != now-1000 {
				t.Fatal("quote after cutoff selected")
			}
		}
	}
	if !foundRun || !foundSignal || !foundQuote {
		t.Fatal("missing prior committed data")
	}
}

func TestSnapshotDecisionVisibilityUsesIssuanceTime(t *testing.T) {
	s := testStore(t)
	cutoff := int64(1700000000000)
	issued := cutoff + Minute
	previous := cutoff - 2*Hour
	legacyGap := previous - Hour
	recordedGap := cutoff - Hour
	must(t, Put(s.DB, "universe", "all", previous, []Asset{{ID: "BTC"}}))
	for _, decision := range []struct{ cutoff, issued int64 }{{previous, previous}, {cutoff, issued}} {
		must(t, Put(s.DB, "run", "all", decision.cutoff, jsonRun{decision.issued, 1}))
		must(t, Put(s.DB, "signal", "BTC", decision.cutoff, Signal{ID: "BTC", Cutoff: decision.cutoff, Issued: decision.issued}))
		must(t, Put(s.DB, "btc-expansion", "all", decision.cutoff, ExpansionRun{Cutoff: decision.cutoff, Issued: decision.issued}))
	}
	must(t, Put(s.DB, "decision-gap", "all", legacyGap, map[string]int64{"firstCutoff": legacyGap, "count": 1}))
	must(t, Put(s.DB, "decision-gap", "all", recordedGap, DecisionGap{FirstCutoff: recordedGap, Count: 1, Issued: issued}))

	for _, view := range []struct {
		name string
		id   string
		kind string
		old  int64
		new  int64
	}{
		{"markets", "", "run", previous, cutoff},
		{"markets", "", "signal", previous, cutoff},
		{"markets", "", "btc-expansion", previous, cutoff},
		{"markets", "", "decision-gap", legacyGap, recordedGap},
		{"coin", "BTC", "signal", previous, cutoff},
		{"performance", "", "signal", previous, cutoff},
		{"health", "", "decision-gap", legacyGap, recordedGap},
	} {
		for _, check := range []struct{ at, want int64 }{{issued - 1, view.old}, {issued, view.new}} {
			snapshot, err := s.Snapshot(view.name, view.id, check.at, false)
			must(t, err)
			var latest int64
			for _, row := range snapshot.Rows {
				if row.Kind == view.kind && row.At > latest {
					latest = row.At
				}
			}
			if latest != check.want {
				t.Errorf("%s %s at %d: latest cutoff %d, want %d", view.name, view.kind, check.at, latest, check.want)
			}
		}
	}
}

func TestRtmSnapshotBoundsHistoryToSelectedCoin(t *testing.T) {
	s := testStore(t)
	now := nowMillis()
	must(t, Put(s.DB, "universe", "all", now, []Asset{{ID: "BTC"}, {ID: "ETH"}, {ID: "SOL"}}))
	for _, id := range []string{"BTC", "ETH", "SOL"} {
		must(t, Put(s.DB, "rtm-daily", id, now, []DailyPrice{{At: now, Close: 100}}))
		must(t, Put(s.DB, "rtm-hourly", id, now, []Bar{{T: now - Hour, O: 100, H: 101, L: 99, C: 100, V: 1}}))
		must(t, Put(s.DB, "rtm-history", id, now, RTMPriceHistory{Source: "Coinbase Exchange", Product: id + "-USD", Status: "complete", UpdatedAt: now, Daily: []DailyPrice{{At: now, Close: 100}}}))
	}
	for _, c := range []struct{ id, want string }{{"SOL", "SOL"}, {"UNKNOWN", "ETH"}, {"", "ETH"}} {
		snapshot, e := s.Snapshot("rtm", c.id, now, false)
		must(t, e)
		found := map[string]int{}
		for _, r := range snapshot.Rows {
			if r.Kind == "rtm-daily" || r.Kind == "rtm-hourly" || r.Kind == "rtm-history" {
				found[r.Kind]++
				if r.ID != c.want {
					t.Fatalf("unrelated %s history returned", r.Kind)
				}
			}
		}
		for _, kind := range []string{"rtm-daily", "rtm-hourly", "rtm-history"} {
			if found[kind] != 1 {
				t.Fatalf("missing selected %s history", kind)
			}
		}
	}
}
