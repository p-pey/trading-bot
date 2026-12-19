package observatory

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"sync"
	"time"
)

// Repository is owned by the scanner. SQL remains inside persistence/application
// operations; scoring depends only on immutable evidence.
type Repository interface {
	Transaction(func(Queryer) error) error
	Reader() Queryer
}

func (s *Store) Reader() Queryer { return s.DB }

type Scanner struct {
	repo     Repository
	market   Market
	now      func() int64
	candleMu sync.Mutex
	bitcoin  []Bar
}

func NewScanner(repo Repository, market Market) *Scanner {
	return &Scanner{repo: repo, market: market, now: nowMillis}
}
func (s *Scanner) Assets(end int64) ([]Asset, error) {
	a, e := latestValue[[]Asset](s.repo.Reader(), "universe", "all", end)
	if a == nil {
		a = []Asset{}
	}
	return a, e
}
func (s *Scanner) Universe(ctx context.Context) error {
	a, e := s.market.Universe(ctx)
	if e != nil {
		return e
	}
	if len(a) == 0 {
		return errors.New("no eligible USD pairs")
	}
	return Put(s.repo.Reader(), "universe", "all", s.now(), a)
}
func (s *Scanner) Quotes(ctx context.Context) error {
	quotes, e := s.market.Quotes(ctx)
	if e != nil {
		return e
	}
	now := s.now()
	assets, e := s.Assets(now)
	if e != nil {
		return e
	}
	return s.repo.Transaction(func(q Queryer) error {
		for _, a := range assets {
			if v, ok := quotes[a.Pair]; ok {
				if e := Put(q, "quote", a.ID, now, v); e != nil {
					return e
				}
			}
		}
		return nil
	})
}
func (s *Scanner) Positions(ctx context.Context) error {
	rows, e := s.market.Positions(ctx)
	if e != nil {
		return e
	}
	now := s.now()
	return s.repo.Transaction(func(q Queryer) error {
		for id, v := range rows {
			if e := Put(q, "position", id, now, v); e != nil {
				return e
			}
		}
		return nil
	})
}
func (s *Scanner) News(ctx context.Context, source string) error {
	items, e := s.market.Headlines(ctx, source)
	if e != nil {
		return e
	}
	now := s.now()
	return s.repo.Transaction(func(q Queryer) error {
		previous, e := latestValue[[]Story](q, "feed", source, now)
		if e != nil {
			return e
		}
		merged := map[string]Story{}
		for _, v := range append(previous, items...) {
			if v.Published <= now && v.Published > now-Day {
				merged[v.URL] = v
			}
		}
		for _, v := range items {
			if v.Published > now || v.Published <= now-Day {
				continue
			}
			old, e := Latest[Story](q, "story", v.URL, now)
			if e != nil {
				return e
			}
			if old == nil {
				if e = Put(q, "story", v.URL, now, v); e != nil {
					return e
				}
			}
		}
		stories := []Story{}
		for _, v := range merged {
			stories = append(stories, v)
		}
		sort.Slice(stories, func(i, j int) bool { return stories[i].Published > stories[j].Published })
		return Put(q, "feed", source, now, stories)
	})
}
func (s *Scanner) Mood(ctx context.Context) error {
	v, e := s.market.Mood(ctx)
	if e != nil {
		return e
	}
	return Put(s.repo.Reader(), "mood", "btc", s.now(), v)
}
func (s *Scanner) MarketCaps(ctx context.Context) error {
	v, e := s.market.MarketCaps(ctx)
	if e != nil {
		return e
	}
	return Put(s.repo.Reader(), "rtm-caps", "all", s.now(), v)
}
func (s *Scanner) Projects(ctx context.Context) error {
	now := s.now()
	assets, e := s.Assets(now)
	if e != nil {
		return e
	}
	pending := []Asset{}
	for _, a := range assets {
		old, e := Latest[MarketProject](s.repo.Reader(), "project", a.ID, now)
		if e != nil {
			return e
		}
		lifetime := Day
		if old != nil && old.Value.Profile != nil {
			lifetime = Week
		}
		if old == nil || old.Value.Pair != a.Pair || now-old.At >= lifetime {
			pending = append(pending, a)
		}
	}
	if len(pending) == 0 {
		return nil
	}
	profiles, providerErr := s.market.Projects(ctx, pending)
	for _, a := range pending {
		profile, ok := profiles[a.ID]
		if !ok && providerErr != nil {
			continue
		}
		v := MarketProject{Pair: a.Pair}
		if ok {
			v.Profile = &profile
		}
		if e = Put(s.repo.Reader(), "project", a.ID, s.now(), v); e != nil {
			return e
		}
	}
	return providerErr
}
func (s *Scanner) CoinPrices(ctx context.Context, deadline int64) error {
	assets, e := s.Assets(s.now())
	if e != nil {
		return e
	}
	var failures []error
	for _, entry := range []struct {
		kind     string
		interval int
	}{{"rtm-daily", 1440}, {"rtm-weekly", 10080}} {
		for _, a := range assets {
			now := s.now()
			if now >= deadline {
				return errors.Join(failures...)
			}
			old, e := latestValue[[]DailyPrice](s.repo.Reader(), entry.kind, a.ID, now)
			if e != nil {
				return e
			}
			if len(old) > 0 {
				closed := old[len(old)-1].At
				if entry.interval == 1440 && closed >= now/Day*Day || entry.interval == 10080 && closed+Week > now {
					continue
				}
			}
			prices, e := s.market.Prices(ctx, a, entry.interval)
			if e != nil {
				failures = append(failures, fmt.Errorf("%s %s: %w", a.ID, entry.kind, e))
				continue
			}
			if e = Put(s.repo.Reader(), entry.kind, a.ID, s.now(), prices); e != nil {
				return e
			}
		}
	}
	if err := s.RTMHistory(ctx, deadline); err != nil {
		failures = append(failures, err)
	}
	return errors.Join(failures...)
}

// RTMHistory backfills one Coinbase daily page per coin on each scheduled scan.
// The current 300-day window is refreshed only when a new daily candle closes;
// older pages are walked gradually so the free public endpoint is not hammered.
func (s *Scanner) RTMHistory(ctx context.Context, deadline int64) error {
	provider, ok := s.market.(HistoricalDailyProvider)
	if !ok {
		return nil
	}
	assets, err := s.Assets(s.now())
	if err != nil {
		return err
	}
	var failures []error
	for _, asset := range assets {
		now := s.now()
		if now >= deadline {
			return errors.Join(failures...)
		}
		if err := ctx.Err(); err != nil {
			return errors.Join(append(failures, err)...)
		}
		old, err := Latest[RTMPriceHistory](s.repo.Reader(), "rtm-history", asset.ID, now)
		if err != nil {
			return err
		}
		history := RTMPriceHistory{Source: "Coinbase Exchange", Status: "pending", Daily: []DailyPrice{}}
		if old != nil {
			history = old.Value
			if history.Daily == nil {
				history.Daily = []DailyPrice{}
			}
		}
		if history.Status == "unsupported" && now-history.UpdatedAt < 24*Hour {
			continue
		}
		currentDue := history.DailyCheckedAt == 0 || history.DailyCheckedAt < now/Day*Day
		backfillDue := !history.DailyComplete && history.DailyNextBefore > 0 &&
			(history.DailyBackfilledAt == 0 || now-history.DailyBackfilledAt >= 10*Minute)
		if !currentDue && !backfillDue {
			continue
		}

		cursor := history.DailyNextBefore
		if currentDue {
			cursor = 0
		}
		page, err := provider.HistoricalDailyPage(ctx, asset, cursor)
		if err != nil {
			if ctx.Err() != nil {
				return errors.Join(append(failures, fmt.Errorf("%s RTM history: %w", asset.ID, ctx.Err()))...)
			}
			failures = append(failures, fmt.Errorf("%s RTM history: %w", asset.ID, err))
			continue
		}
		history.Source = page.Source
		if page.Product != "" {
			history.Product = page.Product
		}
		history.UpdatedAt = s.now()
		if page.Status == "unsupported" {
			history.Status = "unsupported"
			history.DailyCheckedAt = history.UpdatedAt
			if err := s.replaceRTMHistory(asset.ID, history.UpdatedAt, history); err != nil {
				return err
			}
			continue
		}
		if page.Status != "available" {
			failures = append(failures, fmt.Errorf("%s RTM history: invalid provider status %q", asset.ID, page.Status))
			continue
		}

		history.Daily = mergeDailyPriceHistory(history.Daily, page.Candles)
		if currentDue {
			history.DailyCheckedAt = history.UpdatedAt
			if history.DailyNextBefore == 0 {
				history.DailyNextBefore = page.NextBefore
			}
		} else {
			history.DailyBackfilledAt = history.UpdatedAt
			history.DailyNextBefore = page.NextBefore
			if page.Start <= CoinbaseDailyHistoryStart(history.UpdatedAt) {
				history.DailyComplete = true
			}
		}
		if history.DailyComplete {
			history.Status = "complete"
		} else {
			history.Status = "backfilling"
		}
		if err := s.replaceRTMHistory(asset.ID, history.UpdatedAt, history); err != nil {
			return err
		}
	}
	return errors.Join(failures...)
}

func (s *Scanner) replaceRTMHistory(id string, at int64, history RTMPriceHistory) error {
	return s.repo.Transaction(func(q Queryer) error {
		return Replace(q, "rtm-history", id, at, history)
	})
}

func (s *Scanner) Candles(ctx context.Context, hour int64, pace time.Duration) error {
	s.candleMu.Lock()
	defer s.candleMu.Unlock()
	assets, e := s.Assets(s.now())
	if e != nil {
		return e
	}
	sort.SliceStable(assets, func(i, j int) bool { return assets[i].ID == "BTC" && assets[j].ID != "BTC" })
	var failures []error
	for _, a := range assets {
		now := s.now()
		if now >= hour+Hour {
			return errors.Join(append(failures, errors.New("hour ended before candle refresh completed"))...)
		}
		old, e := Latest[[]Bar](s.repo.Reader(), "bars", a.ID, now)
		if e != nil {
			return e
		}
		hourlyHistory, e := Latest[[]Bar](s.repo.Reader(), "rtm-hourly", a.ID, now)
		if e != nil {
			return e
		}
		hourlyHistoryReady := hourlyHistory != nil && hourlyHistory.At >= hour && len(hourlyHistory.Value) > 0 && hourlyHistory.Value[len(hourlyHistory.Value)-1].T == hour-Hour
		rangeAt, e := Latest[PriceRanges](s.repo.Reader(), "price-ranges", a.ID, now)
		if e != nil {
			return e
		}
		rallyAt, e := Latest[*RallyStats](s.repo.Reader(), "btc-rallies", a.ID, now)
		if e != nil {
			return e
		}
		benchmarkReady := len(s.bitcoin) > 0 && s.bitcoin[len(s.bitcoin)-1].T+Hour == hour
		if hourlyHistoryReady && old != nil && old.At >= hour && len(old.Value) > 0 && old.Value[len(old.Value)-1].T == hour-Hour && rangeAt != nil && rangeAt.At == old.At {
			if a.ID == "BTC" && benchmarkReady {
				continue
			}
			if a.ID != "BTC" && (!benchmarkReady || rallyAt != nil && rallyAt.At == old.At) {
				continue
			}
		}
		bars, e := s.market.Bars(ctx, a, 720)
		if e != nil {
			if ctx.Err() != nil {
				return errors.Join(append(failures, ctx.Err())...)
			}
			failures = append(failures, fmt.Errorf("%s candles: %w", a.ID, e))
			continue
		}
		now = s.now()
		if now >= hour+Hour {
			return errors.Join(append(failures, errors.New("hour ended before candle refresh completed"))...)
		}
		if len(bars) == 0 || bars[len(bars)-1].T != hour-Hour {
			failures = append(failures, fmt.Errorf("%s candles: missing hourly candle closed at %s", a.ID, time.UnixMilli(hour).UTC().Format(time.RFC3339)))
			continue
		}
		if a.ID == "BTC" {
			s.bitcoin = bars
		}
		e = s.repo.Transaction(func(q Queryer) error {
			recent := bars
			if len(recent) > 100 {
				recent = recent[len(recent)-100:]
			}
			if e := Put(q, "bars", a.ID, now, recent); e != nil {
				return e
			}
			if e := Replace(q, "rtm-hourly", a.ID, now, bars); e != nil {
				return e
			}
			if e := Put(q, "price-ranges", a.ID, now, Ranges(bars)); e != nil {
				return e
			}
			if a.ID != "BTC" && len(s.bitcoin) > 0 && s.bitcoin[len(s.bitcoin)-1].T+Hour == hour {
				return Put(q, "btc-rallies", a.ID, now, CompareRallies(bars, s.bitcoin))
			}
			return nil
		})
		if e != nil {
			return e
		}
		if e = wait(ctx, pace); e != nil {
			return e
		}
	}
	return errors.Join(failures...)
}

type DecisionGap struct {
	FirstCutoff int64 `json:"firstCutoff"`
	Count       int64 `json:"count"`
	Issued      int64 `json:"issued"`
}

func (s *Scanner) Decide(cutoff, hour, issued int64) error {
	return s.repo.Transaction(func(q Queryer) error {
		previous, e := Latest[jsonRun](q, "run", "all", cutoff)
		if e != nil {
			return e
		}
		scheduled := cutoff-hour == DecisionDelay
		var gap *Timed[DecisionGap]
		if scheduled {
			gap, e = Latest[DecisionGap](q, "decision-gap", "all", cutoff)
			if e != nil {
				return e
			}
		}
		if previous != nil && previous.At == cutoff || gap != nil && gap.At == cutoff {
			return nil
		}
		assets, e := latestValue[[]Asset](q, "universe", "all", cutoff)
		if e != nil || len(assets) == 0 {
			return e
		}
		missed := issued-cutoff >= DecisionWindow
		if scheduled {
			previousCutoff := int64(0)
			if previous != nil && previous.At%Hour == DecisionDelay {
				previousCutoff = previous.At
			}
			if gap != nil && gap.At > previousCutoff {
				previousCutoff = gap.At
			}
			first := cutoff
			if previousCutoff > 0 {
				first = previousCutoff + Hour
			}
			last := cutoff - Hour
			if missed {
				last = cutoff
			}
			if first <= last {
				if e = Put(q, "decision-gap", "all", last, DecisionGap{FirstCutoff: first, Count: (last-first)/Hour + 1, Issued: issued}); e != nil {
					return e
				}
			}
		}
		if missed {
			return nil
		}
		stories := []Story{}
		newsReady := false
		for _, source := range []string{"CoinDesk", "Cointelegraph"} {
			feed, e := Latest[[]Story](q, "feed", source, cutoff)
			if e != nil {
				return e
			}
			if feed != nil && cutoff-feed.At < 20*Minute {
				newsReady = true
				stories = append(stories, feed.Value...)
			}
		}
		btcBars, e := latestValue[[]Bar](q, "bars", "BTC", cutoff)
		if e != nil {
			return e
		}
		btcQuote, e := Latest[Quote](q, "quote", "BTC", cutoff)
		if e != nil {
			return e
		}
		benchmark := expansionMarket{bars: btcBars, quote: btcQuote}
		expansion := ExpansionRun{expansionVersion, cutoff, issued, cutoff + Hour, Expansion(btcBars, hour), map[string]ExpansionSignal{}}
		for _, a := range assets {
			position, e := Latest[Position](q, "position", a.ID, cutoff)
			if e != nil {
				return e
			}
			previousAt := cutoff - Hour
			if position != nil {
				previousAt = position.At - Hour
			}
			prev, e := Latest[Position](q, "position", a.ID, previousAt)
			if e != nil {
				return e
			}
			quote, e := Latest[Quote](q, "quote", a.ID, cutoff)
			if e != nil {
				return e
			}
			bars, e := latestValue[[]Bar](q, "bars", a.ID, cutoff)
			if e != nil {
				return e
			}
			signal := Score(Evidence{a.ID, hour, cutoff, bars, quote, position, prev, newsReady, stories})
			signal.Issued = issued
			if e = Put(q, "signal", a.ID, cutoff, signal); e != nil {
				return e
			}
			if a.ID != "BTC" {
				stats, e := latestValue[*RallyStats](q, "btc-rallies", a.ID, cutoff)
				if e != nil {
					return e
				}
				coin := expansionMarket{bars: bars, quote: quote}
				expansion.Signals[a.ID] = ExpansionFor(a, stats, expansion.Bitcoin, coin, benchmark, hour, cutoff)
			}
		}
		if e = Put(q, "btc-expansion", "all", cutoff, expansion); e != nil {
			return e
		}
		return Put(q, "run", "all", cutoff, jsonRun{issued, len(assets)})
	})
}

type jsonRun struct {
	Issued int64 `json:"issued"`
	Count  int   `json:"count"`
}
