package observatory

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
)

func Probe(ctx context.Context, dir string, logger *slog.Logger) error {
	market := NewPublicMarket(dir)
	checks := []struct {
		name string
		run  func() error
	}{
		{"Spot", func() error {
			assets, e := market.Universe(ctx)
			if e != nil {
				return e
			}
			quotes, e := market.Quotes(ctx)
			if e != nil {
				return e
			}
			bars, e := market.Bars(ctx, assets[0], 720)
			if e != nil {
				return e
			}
			if len(bars) == 0 || quotes[assets[0].Pair].Bid <= 0 {
				return errors.New("missing quote or candles")
			}
			logger.Info("spot coverage", "assets", len(assets), "bars", len(bars))
			return nil
		}},
		{"Derivatives", func() error {
			v, e := market.Positions(ctx)
			if e == nil && len(v) == 0 {
				return errors.New("no mapped perpetuals")
			}
			return e
		}},
		{"Bitcoin mood", func() error { _, e := market.Mood(ctx); return e }},
		{"RTM market caps", func() error { _, e := market.MarketCaps(ctx); return e }},
		{"Project profiles", func() error {
			v, e := market.Projects(ctx, []Asset{{ID: "BTC"}})
			if e == nil && v["BTC"].Name == "" {
				return errors.New("missing Bitcoin profile")
			}
			return e
		}},
	}
	for source := range Feeds {
		checks = append(checks, struct {
			name string
			run  func() error
		}{source, func() error { _, e := market.Headlines(ctx, source); return e }})
	}
	var failures []error
	for _, c := range checks {
		if e := c.run(); e != nil {
			logger.Error("probe", "provider", c.name, "error", e)
			failures = append(failures, fmt.Errorf("%s: %w", c.name, e))
		} else {
			logger.Info("probe passed", "provider", c.name)
		}
	}
	return errors.Join(failures...)
}
