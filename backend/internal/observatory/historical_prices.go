package observatory

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"sort"
	"strings"
	"time"
)

const (
	coinbaseDailySeconds = 24 * 60 * 60
	coinbasePageLimit    = 300
	coinbaseHistoryYears = 12
)

type HistoricalDailyPage struct {
	Source     string       `json:"source"`
	Product    string       `json:"product,omitempty"`
	Status     string       `json:"status"`
	Start      int64        `json:"start,omitempty"`
	NextBefore int64        `json:"nextBefore,omitempty"`
	Candles    []DailyPrice `json:"candles"`
}

type RTMPriceHistory struct {
	Source              string       `json:"source"`
	Product             string       `json:"product,omitempty"`
	Status              string       `json:"status"`
	UpdatedAt           int64        `json:"updatedAt"`
	DailyCheckedAt      int64        `json:"dailyCheckedAt"`
	DailyBackfilledAt   int64        `json:"dailyBackfilledAt"`
	DailyNextBefore     int64        `json:"dailyNextBefore,omitempty"`
	DailyComplete       bool         `json:"dailyComplete"`
	Daily               []DailyPrice `json:"daily"`
}

type coinbaseProduct struct {
	ID            string `json:"id"`
	BaseCurrency  string `json:"base_currency"`
	QuoteCurrency string `json:"quote_currency"`
	Status        string `json:"status"`
}

func mergeDailyPriceHistory(existing, incoming []DailyPrice) []DailyPrice {
	byTime := make(map[int64]DailyPrice, len(existing)+len(incoming))
	for _, candle := range existing {
		byTime[candle.At] = candle
	}
	for _, candle := range incoming {
		byTime[candle.At] = candle
	}
	out := make([]DailyPrice, 0, len(byTime))
	for _, candle := range byTime {
		out = append(out, candle)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].At < out[j].At })
	return out
}

func (p *PublicMarket) coinbaseBaseURL() string {
	if strings.TrimSpace(p.CoinbaseBaseURL) != "" {
		return strings.TrimRight(strings.TrimSpace(p.CoinbaseBaseURL), "/")
	}
	return "https://api.exchange.coinbase.com"
}

func (p *PublicMarket) coinbaseUSDProducts(ctx context.Context) (map[string]string, error) {
	now := time.Now()
	p.mu.Lock()
	if !p.coinbaseProductsAt.IsZero() && now.Sub(p.coinbaseProductsAt) < 24*time.Hour {
		cached := make(map[string]string, len(p.coinbaseProducts))
		for base, product := range p.coinbaseProducts {
			cached[base] = product
		}
		p.mu.Unlock()
		return cached, nil
	}
	p.mu.Unlock()

	var rows []coinbaseProduct
	if err := p.json(ctx, p.coinbaseBaseURL()+"/products", &rows); err != nil {
		return nil, err
	}
	products := map[string]string{}
	priority := map[string]int{}
	for _, row := range rows {
		base := strings.ToUpper(strings.TrimSpace(row.BaseCurrency))
		quote := strings.ToUpper(strings.TrimSpace(row.QuoteCurrency))
		id := strings.ToUpper(strings.TrimSpace(row.ID))
		if quote != "USD" || !symbolPattern.MatchString(base) || id != base+"-USD" {
			continue
		}
		// Prefer a currently online listing if Coinbase reports multiple records
		// for the same base currency; retain delisted IDs when they are the only
		// available public history route.
		weight := 1
		if strings.EqualFold(row.Status, "online") {
			weight = 2
		}
		if weight > priority[base] {
			products[base] = id
			priority[base] = weight
		}
	}

	p.mu.Lock()
	p.coinbaseProducts = make(map[string]string, len(products))
	for base, product := range products {
		p.coinbaseProducts[base] = product
	}
	p.coinbaseProductsAt = now
	p.mu.Unlock()
	return products, nil
}

func CoinbaseDailyHistoryStart(now int64) int64 {
	start := time.UnixMilli(now).UTC().AddDate(-coinbaseHistoryYears, 0, 0)
	return start.UnixMilli() / Day * Day
}

func CoinbaseDailyWindow(now, endBefore int64) (start, end int64) {
	end = now/Day*Day - 1
	if endBefore > 0 {
		end = endBefore - 1
	}
	lastBucket := end / Day * Day
	start = lastBucket - int64(coinbasePageLimit-1)*Day
	if earliest := CoinbaseDailyHistoryStart(now); start < earliest {
		start = earliest
	}
	return start, end
}

func (p *PublicMarket) HistoricalDailyPage(ctx context.Context, asset Asset, endBefore int64) (HistoricalDailyPage, error) {
	page := HistoricalDailyPage{
		Source:  "Coinbase Exchange",
		Status:  "unavailable",
		Candles: []DailyPrice{},
	}
	products, err := p.coinbaseUSDProducts(ctx)
	if err != nil {
		return page, err
	}
	product, ok := products[canonical(strings.ToUpper(strings.TrimSpace(asset.ID)))]
	if !ok {
		page.Status = "unsupported"
		return page, nil
	}
	page.Product = product
	page.Status = "available"

	now := nowMillis()
	start, end := CoinbaseDailyWindow(now, endBefore)
	page.Start = start
	page.NextBefore = start
	query := url.Values{}
	query.Set("granularity", fmt.Sprint(coinbaseDailySeconds))
	query.Set("start", time.UnixMilli(start).UTC().Format(time.RFC3339))
	query.Set("end", time.UnixMilli(end).UTC().Format(time.RFC3339))
	address := p.coinbaseBaseURL() + "/products/" + url.PathEscape(product) + "/candles?" + query.Encode()
	var rows [][]any
	if err = p.json(ctx, address, &rows); err != nil {
		return page, err
	}
	candles, err := ParseCoinbaseDailyCandles(rows, now)
	if err != nil {
		return page, err
	}
	page.Candles = candles
	if len(candles) > 0 {
		earliest := candles[0].At - Day
		if earliest < page.NextBefore {
			page.NextBefore = earliest
		}
	}
	return page, nil
}

func ParseCoinbaseDailyCandles(rows [][]any, now int64) ([]DailyPrice, error) {
	if len(rows) > coinbasePageLimit {
		return nil, errors.New("Coinbase returned more than 300 candles")
	}
	byTime := make(map[int64]DailyPrice, len(rows))
	for _, row := range rows {
		if len(row) < 6 {
			return nil, errors.New("invalid Coinbase candle row")
		}
		seconds := number(row[0])
		low, high, open, close, volume := number(row[1]), number(row[2]), number(row[3]), number(row[4]), number(row[5])
		if !positive(seconds) || seconds != float64(int64(seconds)) || int64(seconds)%coinbaseDailySeconds != 0 ||
			!positive(low) || !positive(high) || !positive(open) || !positive(close) ||
			!finite(volume) || volume < 0 || low > high || open < low || open > high || close < low || close > high {
			return nil, errors.New("invalid Coinbase OHLC values")
		}
		at := int64(seconds)*1000 + Day
		if at > now {
			continue // Coinbase may return the still-open daily bucket.
		}
		byTime[at] = DailyPrice{
			At:     at,
			Close:  close,
			Low:    ptr(low),
			High:   ptr(high),
			Open:   ptr(open),
			Volume: ptr(volume),
		}
	}
	out := make([]DailyPrice, 0, len(byTime))
	for _, candle := range byTime {
		out = append(out, candle)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].At < out[j].At })
	return out, nil
}
