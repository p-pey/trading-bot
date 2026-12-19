package observatory

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

func TestOHLCDiscardsOpenCandleAndRejectsBadPrices(t *testing.T) {
	rows := []any{[]any{float64(3600), "0", "12", "9", "11", "0", "5"}, []any{float64(7200), "0", "15", "9", "13", "0", "8"}}
	bars, e := ParseSpotBars(obj{"PAIR": rows}, "PAIR", 720)
	must(t, e)
	if len(bars) != 1 || bars[0].T != Hour || bars[0].C != 11 {
		t.Fatalf("wrong closed bars %+v", bars)
	}
	rows[0].([]any)[4] = "99"
	if _, e = ParseSpotBars(obj{"PAIR": rows}, "PAIR", 720); e == nil {
		t.Fatal("invalid close accepted")
	}
	if _, e = ParseSpotBars(obj{"A": rows, "B": rows}, "UNKNOWN", 720); e == nil {
		t.Fatal("ambiguous pair accepted")
	}
}
func TestRSSValidation(t *testing.T) {
	xml := `<rss><channel><item><title><![CDATA[Bitcoin & markets]]></title><link>https://example.org/a?utm_source=x</link><pubDate>Mon, 07 Dec 2026 10:00:00 GMT</pubDate></item></channel></rss>`
	stories, e := ParseFeed([]byte(xml), "Test")
	must(t, e)
	if len(stories) != 1 || stories[0].URL != "https://example.org/a" {
		t.Fatalf("bad feed %+v", stories)
	}
	for _, body := range []string{"<html/>", "<!DOCTYPE rss><rss/>", "<rss>"} {
		if _, e = ParseFeed([]byte(body), "Test"); e == nil {
			t.Fatalf("accepted %s", body)
		}
	}
}
func TestProjectIdentityAndSafeLinks(t *testing.T) {
	raw := obj{"id": "btc-bitcoin", "symbol": "BTC", "name": " Bitcoin ", "type": "coin", "logo": "https://evil.example/logo.png", "links": obj{"website": []any{"javascript:alert(1)", "https://bitcoin.org/"}}}
	p, e := ParseProject(raw, "btc-bitcoin", "BTC", "CoinPaprika")
	must(t, e)
	if p.Name != "Bitcoin" || p.Website != "https://bitcoin.org/" || p.Logo != nil {
		t.Fatalf("invalid profile %+v", p)
	}
	if _, e = ParseProject(raw, "btc-bitcoin", "ETH", "CoinPaprika"); e == nil {
		t.Fatal("mismatched profile accepted")
	}
}
func TestCSVClosedDaysAndValidation(t *testing.T) {
	now := int64(1800000000000) / Day * Day
	csv := "\uFEFFtime,close,low,high\n2026-01-01,100,90,110\n"
	rows, e := ParseDailyCSV(csv, now)
	must(t, e)
	if len(rows) != 1 {
		t.Fatal("missing closed day")
	}
	if _, e = ParseDailyCSV("time,close,low\n2026-01-01,100,101", now); e == nil {
		t.Fatal("invalid range accepted")
	}
	if _, e = ParseDailyCSV("time,close\n2026-01-01T01:00:00Z,100", now); e == nil {
		t.Fatal("intraday timestamp accepted")
	}
}
func TestProviderErrorsAndCancellation(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { http.Error(w, "bad", 400) }))
	defer server.Close()
	market := NewPublicMarket("")
	if _, e := market.request(context.Background(), server.URL); e == nil {
		t.Fatal("HTTP failure ignored")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, e := market.request(ctx, server.URL); e == nil {
		t.Fatal("cancellation ignored")
	}
}

func TestProviderCooldownPreservesRateLimitStatus(t *testing.T) {
	var requests atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		requests.Add(1)
		w.Header().Set("Retry-After", "60")
		w.WriteHeader(http.StatusTooManyRequests)
	}))
	defer server.Close()
	market := NewPublicMarket("")
	for i := 0; i < 2; i++ {
		_, err := market.request(context.Background(), server.URL)
		if err == nil || !strings.Contains(err.Error(), "HTTP 429") || !strings.Contains(err.Error(), "retry after") {
			t.Fatalf("rate limit details missing: %v", err)
		}
	}
	if requests.Load() != 1 {
		t.Fatalf("made %d requests during provider cooldown", requests.Load())
	}
}
func TestTickerValidation(t *testing.T) {
	q := ParseTicker([]byte(`{"channel":"ticker","type":"update","data":[{"symbol":"BTC/USD","bid":100,"ask":101},{"symbol":"ETH/EUR","bid":1,"ask":2},{"symbol":"SOL/USD","bid":2,"ask":1}]}`))
	if len(q) != 1 || q["BTC"].Bid != 100 {
		t.Fatalf("invalid ticker %+v", q)
	}
	if len(ParseTicker([]byte("bad"))) != 0 {
		t.Fatal("bad JSON accepted")
	}
}
