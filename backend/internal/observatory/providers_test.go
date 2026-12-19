package observatory

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestOHLCDiscardsOpenCandleAndRejectsBadPrices(t *testing.T) {
	rows := []any{[]any{float64(3600), "10", "12", "9", "11", "0", "5"}, []any{float64(7200), "12", "15", "9", "13", "0", "8"}}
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

func TestCoinbaseDailyWindowIsBoundedAndWalksBackwards(t *testing.T) {
	now := time.Date(2026, 12, 19, 12, 0, 0, 0, time.UTC).UnixMilli()
	start, end := CoinbaseDailyWindow(now, 0)
	if start%Day != 0 || end >= now/Day*Day || (end/Day*Day-start)/Day != coinbasePageLimit-1 {
		t.Fatalf("unexpected first page window %d..%d", start, end)
	}
	previousStart, previousEnd := CoinbaseDailyWindow(now, start)
	if previousStart%Day != 0 || previousEnd >= start || previousEnd/Day*Day >= start {
		t.Fatalf("historical page overlaps its successor: %d..%d before %d", previousStart, previousEnd, start)
	}
}

func TestParseCoinbaseDailyCandlesSortsAndDropsOpenBucket(t *testing.T) {
	now := time.Date(2026, 12, 19, 0, 0, 0, 0, time.UTC).UnixMilli()
	previous := now/1000 - 2*coinbaseDailySeconds
	rows := [][]any{
		{float64(previous + coinbaseDailySeconds), 10.0, 13.0, 11.0, 12.0, 5.0},
		{float64(previous), 9.0, 12.0, 10.0, 11.0, 7.0},
		{float64(now / 1000), 11.0, 15.0, 12.0, 14.0, 8.0},
	}
	candles, err := ParseCoinbaseDailyCandles(rows, now)
	must(t, err)
	if len(candles) != 2 || candles[0].At >= candles[1].At || candles[1].Close != 12 || candles[1].Open == nil || *candles[1].Open != 11 {
		t.Fatalf("unexpected Coinbase candles %+v", candles)
	}
	if _, err := ParseCoinbaseDailyCandles([][]any{{float64(previous), 10.0, 9.0, 10.0, 10.0, 1.0}}, now); err == nil {
		t.Fatal("invalid Coinbase candle range accepted")
	}
}

func TestCoinbaseHistoryUsesMatchingUSDProductAndCachesCatalog(t *testing.T) {
	var products atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/products":
			products.Add(1)
			_, _ = w.Write([]byte(`[
				{"id":"BTC-USD","base_currency":"BTC","quote_currency":"USD","status":"online"},
				{"id":"ETH-EUR","base_currency":"ETH","quote_currency":"EUR","status":"online"}
			]`))
		case "/products/BTC-USD/candles":
			if r.URL.Query().Get("granularity") != fmt.Sprint(coinbaseDailySeconds) {
				t.Errorf("unexpected Coinbase granularity %q", r.URL.Query().Get("granularity"))
			}
			start, err := time.Parse(time.RFC3339, r.URL.Query().Get("start"))
			if err != nil || start.UnixMilli()%Day != 0 {
				t.Errorf("invalid Coinbase start time %q", r.URL.Query().Get("start"))
			}
			bucket := nowMillis()/Day*Day - Day
			_, _ = fmt.Fprintf(w, "[[%d,90,110,100,105,20]]", bucket/1000)
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()

	market := NewPublicMarket("")
	market.Client = server.Client()
	market.CoinbaseBaseURL = server.URL
	page, err := market.HistoricalDailyPage(context.Background(), Asset{ID: "XBT"}, 0)
	must(t, err)
	if page.Status != "available" || page.Product != "BTC-USD" || len(page.Candles) != 1 || page.Candles[0].Close != 105 {
		t.Fatalf("unexpected page %+v", page)
	}
	unsupported, err := market.HistoricalDailyPage(context.Background(), Asset{ID: "ETH"}, 0)
	must(t, err)
	if unsupported.Status != "unsupported" || len(unsupported.Candles) != 0 {
		t.Fatalf("unexpected unsupported-product result %+v", unsupported)
	}
	if products.Load() != 1 {
		t.Fatalf("product catalog fetched %d times, want one cached fetch", products.Load())
	}
}
