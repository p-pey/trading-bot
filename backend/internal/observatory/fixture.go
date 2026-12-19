package observatory

import (
	"context"
	"math"
)

// FixtureMarket is selected only by explicit demo configuration, never as a live fallback.
type FixtureMarket struct{ Now func() int64 }

func (f FixtureMarket) now() int64 {
	if f.Now != nil {
		return f.Now()
	}
	return nowMillis()
}
func (f FixtureMarket) Universe(context.Context) ([]Asset, error) {
	return []Asset{{"BTC", "BTCUSD", 1e9}, {"ETH", "ETHUSD", 5e8}, {"SOL", "SOLUSD", 1e9 / 3}}, nil
}
func (f FixtureMarket) Quotes(context.Context) (map[string]Quote, error) {
	return map[string]Quote{"BTCUSD": {299, 299.02}, "ETHUSD": {201, 201.02}, "SOLUSD": {199, 199.01}}, nil
}
func (f FixtureMarket) Bars(_ context.Context, a Asset, limit int) ([]Bar, error) {
	hour := f.now() / Hour * Hour
	out := []Bar{}
	for i := 0; i < limit; i++ {
		index := float64(i + 100 - limit)
		c := 200 + math.Sin(index)
		if a.ID == "BTC" {
			c = 200 + math.Max(-180, index)
		} else if a.ID == "ETH" {
			c = 300 - index
		}
		h, l := c+1, c-1
		if a.ID == "BTC" {
			h = c
		}
		if a.ID == "ETH" {
			l = c
		}
		out = append(out, Bar{T: hour - int64(limit-i)*Hour, O: c, H: h, L: l, C: c, V: 100})
	}
	return out, nil
}

var demoWave = []float64{1.08, 1.05, 1.02, 1, 1.004, 1.055, 1.1, 1.13, 1.12, 1.1, 1.1, 1.06, 1.02, 1.007, 1.004, 0.98, 0.955, 0.96, 1.02, 1.06}

func (f FixtureMarket) Prices(_ context.Context, a Asset, interval int) ([]DailyPrice, error) {
	duration := int64(interval) * Minute
	end := f.now() / duration * duration
	base := 198.0
	if a.ID == "BTC" {
		base = 294
	} else if a.ID == "ETH" {
		base = 200
	}
	out := []DailyPrice{}
	for i := 0; i < 160; i++ {
		c := base * (demoWave[i%len(demoWave)] + 0.015*math.Sin(float64(i)/9))
		out = append(out, DailyPrice{At: end - int64(159-i)*duration, Close: c, Low: ptr(c * 0.998), High: ptr(c * 1.002), Open: ptr(c * 0.999), Volume: ptr(100.0)})
	}
	return out, nil
}
func (f FixtureMarket) Positions(context.Context) (map[string]Position, error) {
	return map[string]Position{"BTC": {"fixture", 200, nil}}, nil
}
func (f FixtureMarket) Headlines(_ context.Context, source string) ([]Story, error) {
	return []Story{{"Bitcoin listed on fixture exchange", "https://example.org/fixture", source, f.now() - Hour}}, nil
}
func (f FixtureMarket) Mood(context.Context) (string, error) { return "50 / 100 · Fixture", nil }
func (f FixtureMarket) MarketCaps(context.Context) (MarketCaps, error) {
	end := f.now() / Day * Day
	daily := []CapPoint{}
	for i := 0; i < 160; i++ {
		move := demoWave[i%len(demoWave)] + 0.015*math.Sin(float64(i)/9)
		daily = append(daily, CapPoint{At: end - int64(159-i)*Day, Total: 1.6e12 * move, Total2: 8.3e11 * move, Total3: 5.3e11 * move, WithoutStable: ptr(3.8e11 * move)})
	}
	current := daily[len(daily)-1]
	current.At = f.now()
	return MarketCaps{"Demo", current, daily}, nil
}
func (f FixtureMarket) Projects(_ context.Context, assets []Asset) (map[string]ProjectProfile, error) {
	names := map[string]string{"BTC": "Bitcoin", "ETH": "Ethereum", "SOL": "Solana"}
	out := map[string]ProjectProfile{}
	for _, a := range assets {
		out[a.ID] = ProjectProfile{Name: names[a.ID], Type: "coin", Description: "Synthetic demonstration profile."}
	}
	return out, nil
}
