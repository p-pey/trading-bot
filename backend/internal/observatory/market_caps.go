package observatory

import (
	"context"
	"encoding/csv"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
)

type DailyPrice struct {
	At     int64    `json:"at"`
	Close  float64  `json:"close"`
	Low    *float64 `json:"low,omitempty"`
	High   *float64 `json:"high,omitempty"`
	Open   *float64 `json:"open,omitempty"`
	Volume *float64 `json:"volume,omitempty"`
}
type CapPoint struct {
	At            int64                 `json:"at"`
	Total         float64               `json:"TOTAL"`
	Total2        float64               `json:"TOTAL2"`
	Total3        float64               `json:"TOTAL3"`
	WithoutStable *float64              `json:"total3WithoutStablecoins,omitempty"`
	Ranges        map[string]PriceRange `json:"ranges,omitempty"`
}
type MarketCaps struct {
	Source  string     `json:"source"`
	Current CapPoint   `json:"current"`
	Daily   []CapPoint `json:"daily"`
}

func capitalizations(at int64, total, btc, eth, stable float64) *CapPoint {
	if at <= 0 || !positive(total) || !positive(btc) || !positive(eth) || btc+eth >= total {
		return nil
	}
	p := &CapPoint{At: at, Total: total, Total2: total - btc, Total3: total - btc - eth}
	if positive(stable) && stable < p.Total3 {
		p.WithoutStable = ptr(p.Total3 - stable)
	}
	return p
}
func ParseCaps(raw obj, now int64) (MarketCaps, error) {
	rows, ok := raw["history"].([]any)
	if raw["success"] != true || !ok {
		return MarketCaps{}, errors.New("invalid CoinBoss response")
	}
	b := object(raw["breakdown"])
	at := number(raw["updated_at"])
	if !positive(at) {
		return MarketCaps{}, errors.New("invalid market-cap timestamp")
	}
	current := capitalizations(int64(at), number(raw["total_mcap"]), number(b["btc"]), number(b["eth"]), number(b["stable"]))
	if current == nil || current.At > now+Minute {
		return MarketCaps{}, errors.New("invalid market-cap observation")
	}
	samples := map[int64]CapPoint{}
	for _, row := range rows {
		r := object(row)
		date, e := time.Parse("2006-01-02", str(r["date"]))
		if e != nil {
			continue
		}
		at := date.UnixMilli() + Day
		if at > now || at > current.At {
			continue
		}
		point := capitalizations(at, number(r["total"]), number(r["btc"]), number(r["eth"]), number(r["stable"]))
		if point != nil {
			samples[at] = *point
		}
	}
	daily := []CapPoint{}
	for _, p := range samples {
		daily = append(daily, p)
	}
	sort.Slice(daily, func(i, j int) bool { return daily[i].At < daily[j].At })
	if len(daily) == 0 {
		return MarketCaps{}, errors.New("no closed market-cap snapshots")
	}
	return MarketCaps{"CoinBoss proxy", *current, daily}, nil
}
func ParseDailyCSV(text string, now int64) (map[int64]DailyPrice, error) {
	r := csv.NewReader(strings.NewReader(strings.TrimPrefix(strings.TrimSpace(text), "\uFEFF")))
	rows, e := r.ReadAll()
	if e != nil {
		return nil, e
	}
	if len(rows) == 0 {
		return nil, errors.New("empty CSV")
	}
	fields := map[string]int{}
	for i, k := range rows[0] {
		fields[strings.ToLower(strings.TrimSpace(k))] = i
	}
	ti, ok := fields["time"]
	ci, ok2 := fields["close"]
	if !ok || !ok2 {
		return nil, errors.New("TradingView CSV requires time and close columns")
	}
	out := map[int64]DailyPrice{}
	for i, row := range rows[1:] {
		timestamp := strings.TrimSpace(row[ti])
		at, e := strconv.ParseInt(timestamp, 10, 64)
		if e == nil {
			if at < 1e12 {
				at *= 1000
			}
		} else {
			var date time.Time
			date, e = time.Parse(time.RFC3339, timestamp)
			if e != nil {
				date, e = time.Parse("2006-01-02", timestamp)
			}
			if e != nil {
				return nil, fmt.Errorf("record %d: invalid time %q", i+2, timestamp)
			}
			at = date.UnixMilli()
		}
		close, e := strconv.ParseFloat(strings.TrimSpace(row[ci]), 64)
		if e != nil || at <= 0 || at%Day != 0 || !positive(close) {
			return nil, fmt.Errorf("record %d: expected a UTC daily timestamp and a positive close", i+2)
		}
		if at+Day > now {
			continue
		}
		p := DailyPrice{At: at + Day, Close: close}
		for _, key := range []string{"low", "high"} {
			if i, ok := fields[key]; ok {
				v, e := strconv.ParseFloat(strings.TrimSpace(row[i]), 64)
				if e != nil || !positive(v) || (key == "low" && v > close) || (key == "high" && v < close) {
					return nil, fmt.Errorf("record %d: invalid %s", i+2, key)
				}
				if key == "low" {
					p.Low = ptr(v)
				} else {
					p.High = ptr(v)
				}
			}
		}
		out[p.At] = p
	}
	return out, nil
}
func ReadTradingViewCaps(dir string, now int64) (MarketCaps, error) {
	series := []map[int64]DailyPrice{}
	ids := []string{"TOTAL", "TOTAL2", "TOTAL3"}
	for _, id := range ids {
		file := filepath.Join(dir, id+".csv")
		b, e := os.ReadFile(file)
		if e != nil {
			return MarketCaps{}, e
		}
		rows, e := ParseDailyCSV(string(b), now)
		if e != nil {
			return MarketCaps{}, fmt.Errorf("parse %s: %w", file, e)
		}
		series = append(series, rows)
	}
	daily := []CapPoint{}
	for at, a := range series[0] {
		b, ok := series[1][at]
		c, ok2 := series[2][at]
		if !ok || !ok2 || a.Close <= b.Close || b.Close <= c.Close {
			continue
		}
		p := CapPoint{At: at, Total: a.Close, Total2: b.Close, Total3: c.Close, Ranges: map[string]PriceRange{}}
		for i, v := range []DailyPrice{a, b, c} {
			if v.Low != nil && v.High != nil {
				p.Ranges[ids[i]] = PriceRange{*v.Low, *v.High}
			}
		}
		daily = append(daily, p)
	}
	sort.Slice(daily, func(i, j int) bool { return daily[i].At < daily[j].At })
	if len(daily) == 0 {
		return MarketCaps{}, errors.New("no common closed days across TradingView exports")
	}
	return MarketCaps{"TradingView CSV", daily[len(daily)-1], daily}, nil
}
func (p *PublicMarket) MarketCaps(ctx context.Context) (MarketCaps, error) {
	if p.IndexDir != "" {
		return ReadTradingViewCaps(p.IndexDir, nowMillis())
	}
	var raw obj
	if e := p.json(ctx, "https://www.coinboss.com/api/indicators/marketcap", &raw); e != nil {
		return MarketCaps{}, e
	}
	return ParseCaps(raw, nowMillis())
}
func itoa(n int) string { return strconv.Itoa(n) }
