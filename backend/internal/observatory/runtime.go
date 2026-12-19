package observatory

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"sync"
	"time"
)

type Config struct {
	DBPath    string
	APIPort   string
	QuotePort string
	WebPort   string
	IndexDir  string
	TradeDir  string
	Demo      bool
}

func ConfigFromEnv() (Config, error) {
	c := Config{DBPath: os.Getenv("SCANNER_DB"), APIPort: os.Getenv("API_PORT"), QuotePort: os.Getenv("QUOTE_PORT"), WebPort: os.Getenv("PORT"), IndexDir: os.Getenv("RTM_INDEX_DIR"), TradeDir: os.Getenv("RTM_TRADE_DIR"), Demo: os.Getenv("SCANNER_DEMO") == "1"}
	if c.WebPort == "" {
		c.WebPort = "3000"
	}
	web, e := strconv.Atoi(c.WebPort)
	if e != nil {
		return c, errors.New("invalid PORT")
	}
	if c.APIPort == "" {
		c.APIPort = strconv.Itoa(web + 2)
	}
	if c.QuotePort == "" {
		c.QuotePort = strconv.Itoa(web + 1)
	}
	seen := map[int]bool{}
	for name, value := range map[string]string{"PORT": c.WebPort, "API_PORT": c.APIPort, "QUOTE_PORT": c.QuotePort} {
		n, e := strconv.Atoi(value)
		if e != nil || n < 1 || n > 65535 || seen[n] {
			return c, fmt.Errorf("invalid or conflicting %s", name)
		}
		seen[n] = true
	}
	if c.DBPath == "" {
		c.DBPath = "data/live.sqlite"
		if c.Demo {
			c.DBPath = "data/demo.sqlite"
		}
	}
	if c.Demo && filepath.Base(c.DBPath) == "live.sqlite" {
		return c, errors.New("demo must use a separate database, not live.sqlite")
	}
	return c, nil
}

type scheduledJob struct {
	active bool
	next   time.Time
}
type scheduler struct {
	mu     sync.Mutex
	wg     sync.WaitGroup
	jobs   map[string]*scheduledJob
	store  *Store
	logger *slog.Logger
}

func (s *scheduler) job(ctx context.Context, name string, interval, retry time.Duration, task func(context.Context) error) {
	s.mu.Lock()
	job := s.jobs[name]
	if job == nil {
		job = &scheduledJob{}
		s.jobs[name] = job
	}
	if job.active || time.Now().Before(job.next) || ctx.Err() != nil {
		s.mu.Unlock()
		return
	}
	job.active = true
	s.wg.Add(1)
	s.mu.Unlock()
	go func() {
		defer s.wg.Done()
		err := task(ctx)
		delay := interval
		if err != nil {
			delay = retry
		}
		if ctx.Err() == nil {
			if e := writeHealth(s.store, name, err); e != nil {
				s.logger.Error("persist collector health", "collector", name, "error", e)
			}
			if err != nil {
				s.logger.Warn("collector failed", "collector", name, "error", err)
			}
		}
		s.mu.Lock()
		job.active = false
		job.next = time.Now().Add(delay)
		s.mu.Unlock()
	}()
}
func writeHealth(store *Store, name string, err error) error {
	v := struct {
		OK    bool   `json:"ok"`
		Error string `json:"error,omitempty"`
	}{OK: err == nil}
	if err != nil {
		v.Error = err.Error()
	}
	return Put(store.DB, "health", name, nowMillis(), v)
}
func runWorker(ctx context.Context, store *Store, scanner *Scanner, relay *QuoteRelay, owner string, demo bool, tradeDir string, logger *slog.Logger) error {
	ctx, cancel := context.WithCancel(ctx)
	jobs := &scheduler{jobs: map[string]*scheduledJob{}, store: store, logger: logger}
	defer jobs.wg.Wait()
	defer cancel()
	// Heartbeats run independently while first-run/demo collectors are initializing.
	leaseErrors := make(chan error, 1)
	heartbeatDone := make(chan struct{})
	heartbeatStopped := make(chan struct{})
	defer func() { close(heartbeatDone); <-heartbeatStopped }()
	go func() {
		defer close(heartbeatStopped)
		ticker := time.NewTicker(10 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-heartbeatDone:
				return
			case <-ticker.C:
				if e := store.Lease(owner, nowMillis()); e != nil {
					leaseErrors <- e
					return
				}
			}
		}
	}()
	if demo {
		if e := writeHealth(store, "Live quotes", nil); e != nil {
			return e
		}
		for _, task := range []func(context.Context) error{scanner.Universe, scanner.Quotes, scanner.Positions, scanner.Mood, scanner.Projects, scanner.MarketCaps, func(c context.Context) error { return scanner.Candles(c, nowMillis()/Hour*Hour, 0) }, func(c context.Context) error { return scanner.CoinPrices(c, math.MaxInt64) }} {
			if e := task(ctx); e != nil {
				return e
			}
		}
		for source := range Feeds {
			if e := scanner.News(ctx, source); e != nil {
				return e
			}
		}
		now := nowMillis()
		if e := scanner.Decide(now, now/Hour*Hour, now); e != nil {
			return e
		}
	}
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	lastPrune := time.Time{}
	completedHour := int64(-1)
	var candleState sync.Mutex
	for {
		now := nowMillis()
		hour := now / Hour * Hour
		if time.Since(lastPrune) >= 24*time.Hour {
			if e := store.Prune(now); e != nil {
				return e
			}
			lastPrune = time.Now()
		}
		universe, e := Latest[[]Asset](store.DB, "universe", "all", now)
		if e != nil {
			return e
		}
		if universe == nil || (universe.At-DecisionDelay)/Day != (now-DecisionDelay)/Day {
			jobs.job(ctx, "Universe", time.Minute, time.Minute, scanner.Universe)
		}
		jobs.job(ctx, "Bitcoin mood", 24*time.Hour, time.Minute, scanner.Mood)
		jobs.job(ctx, "RTM market caps", 15*time.Minute, 5*time.Minute, scanner.MarketCaps)
		for source := range Feeds {
			jobs.job(ctx, source, 5*time.Minute, time.Minute, func(c context.Context) error { return scanner.News(c, source) })
		}
		assets, e := scanner.Assets(now)
		if e != nil {
			return e
		}
		if len(assets) > 0 {
			if tradeDir != "" && !demo {
				jobs.job(ctx, "RTM volume profiles", 30*time.Minute, 5*time.Minute, func(c context.Context) error {
					c, stop := context.WithTimeout(c, 5*time.Minute)
					defer stop()
					return scanner.RtmVolumeProfiles(c, tradeDir)
				})
			}
			jobs.job(ctx, "Quotes", 57*time.Second, time.Minute, scanner.Quotes)
			jobs.job(ctx, "Derivatives", 5*time.Minute, time.Minute, scanner.Positions)
			jobs.job(ctx, "Project profiles", 15*time.Minute, 6*time.Hour, scanner.Projects)
			if now >= hour+8*Minute && now < hour+55*Minute {
				jobs.job(ctx, "RTM coin candles", 10*time.Minute, 5*time.Minute, func(c context.Context) error { return scanner.CoinPrices(c, hour+55*Minute) })
			}
			candleState.Lock()
			needsCandles := completedHour != hour
			candleState.Unlock()
			if needsCandles {
				jobs.job(ctx, "Candles", time.Minute, time.Minute, func(c context.Context) error {
					c, stop := context.WithDeadline(c, time.UnixMilli(hour+Hour))
					defer stop()
					pace := time.Second
					if demo {
						pace = 0
					}
					e := scanner.Candles(c, hour, pace)
					if e == nil {
						candleState.Lock()
						completedHour = hour
						candleState.Unlock()
					}
					return e
				})
			}
			cutoff := (now-DecisionDelay)/Hour*Hour + DecisionDelay
			if e := scanner.Decide(cutoff, cutoff/Hour*Hour, now); e != nil {
				return e
			}
			if demo {
				quotes, _ := scanner.market.Quotes(ctx)
				relay.Status("live")
				for i, a := range assets {
					if q, ok := quotes[a.Pair]; ok {
						multiplier := 1 + 0.002*math.Sin(float64(now)/6000+float64(i))
						relay.Observe(a.ID, Quote{q.Bid * multiplier, q.Ask * multiplier}, now)
					}
				}
			}
		}
		select {
		case <-ctx.Done():
			return nil
		case e := <-leaseErrors:
			return e
		case <-ticker.C:
		}
	}
}
func Run(ctx context.Context, c Config, logger *slog.Logger) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	store, e := OpenStore(c.DBPath)
	if e != nil {
		return e
	}
	defer store.DB.Close()
	ownerBytes := make([]byte, 16)
	if _, e = rand.Read(ownerBytes); e != nil {
		return e
	}
	owner := hex.EncodeToString(ownerBytes)
	if e = store.Lease(owner, nowMillis()); e != nil {
		return e
	}
	defer store.Release(owner)
	var market Market = NewPublicMarket(c.IndexDir)
	if c.Demo {
		market = FixtureMarket{}
	}
	scanner := NewScanner(store, market)
	relay := NewQuoteRelay(c.WebPort)
	apiListener, e := net.Listen("tcp", "127.0.0.1:"+c.APIPort)
	if e != nil {
		return e
	}
	defer apiListener.Close()
	quoteListener, e := net.Listen("tcp", "127.0.0.1:"+c.QuotePort)
	if e != nil {
		return e
	}
	defer quoteListener.Close()
	api := &http.Server{Handler: NewHandler(store, c.Demo, logger), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: 30 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 8192}
	quotes := &http.Server{Handler: relay.Handler(ctx), ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 8192}
	failures := make(chan error, 3)
	var wg sync.WaitGroup
	for _, server := range []struct {
		s *http.Server
		l net.Listener
	}{{api, apiListener}, {quotes, quoteListener}} {
		wg.Add(1)
		go func() {
			defer wg.Done()
			err := server.s.Serve(server.l)
			if !errors.Is(err, http.ErrServerClosed) {
				failures <- err
			}
		}()
	}
	wg.Add(1)
	go func() {
		defer wg.Done()
		failures <- runWorker(ctx, store, scanner, relay, owner, c.Demo, c.TradeDir, logger)
	}()
	if !c.Demo {
		wg.Add(1)
		go func() {
			defer wg.Done()
			StreamQuotes(ctx, relay, func() ([]Asset, error) { return scanner.Assets(nowMillis()) }, func(err error) {
				if e := writeHealth(store, "Live quotes", err); e != nil {
					logger.Error("quote health", "error", e)
				}
			})
		}()
	}
	logger.Info("Go backend ready", "api", apiListener.Addr(), "quotes", quoteListener.Addr(), "demo", c.Demo)
	var result error
	select {
	case <-ctx.Done():
	case result = <-failures:
	}
	cancel()
	shutdown, stop := context.WithTimeout(context.Background(), 10*time.Second)
	defer stop()
	api.Shutdown(shutdown)
	quotes.Shutdown(shutdown)
	wg.Wait()
	return result
}
