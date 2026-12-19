package observatory

import (
	"context"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

var Feeds = map[string]string{"CoinDesk": "https://www.coindesk.com/arc/outboundfeeds/rss/", "Cointelegraph": "https://cointelegraph.com/rss"}

const excluded = " USD EUR GBP CHF CAD AUD JPY USDT USDC DAI TUSD PYUSD FDUSD USDS USDE USDG USDD USDR EURT EURC RLUSD USUALUSD USD1 USDF USDP GUSD FRAX WBTC WETH TBTC CBBTC STETH WSTETH "

type Market interface {
	Universe(context.Context) ([]Asset, error)
	Quotes(context.Context) (map[string]Quote, error)
	Bars(context.Context, Asset, int) ([]Bar, error)
	Prices(context.Context, Asset, int) ([]DailyPrice, error)
	Positions(context.Context) (map[string]Position, error)
	Headlines(context.Context, string) ([]Story, error)
	Mood(context.Context) (string, error)
	MarketCaps(context.Context) (MarketCaps, error)
	Projects(context.Context, []Asset) (map[string]ProjectProfile, error)
}

type HistoricalDailyProvider interface {
	HistoricalDailyPage(context.Context, Asset, int64) (HistoricalDailyPage, error)
}

type PublicMarket struct {
	Client              *http.Client
	IndexDir            string
	CoinbaseBaseURL     string
	mu                  sync.Mutex
	schedule            map[string]providerSchedule
	coinbaseProducts    map[string]string
	coinbaseProductsAt  time.Time
}

type providerSchedule struct {
	next        time.Time
	retryAfter  time.Time
	retryStatus int
}

func NewPublicMarket(dir string) *PublicMarket {
	return &PublicMarket{Client: &http.Client{Timeout: 10 * time.Second}, IndexDir: dir, schedule: map[string]providerSchedule{}}
}
func wait(ctx context.Context, d time.Duration) error {
	if d <= 0 {
		return ctx.Err()
	}
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-t.C:
		return nil
	}
}
func (p *PublicMarket) request(ctx context.Context, address string) ([]byte, error) {
	u, err := url.Parse(address)
	if err != nil {
		return nil, err
	}
	host := u.Hostname()
	spacing := map[string]time.Duration{
		"api.kraken.com":               time.Second,
		"api.exchange.coinbase.com":    125 * time.Millisecond,
		"api.coinpaprika.com":           250 * time.Millisecond,
		"api.coingecko.com":             12500 * time.Millisecond,
	}[host]
	maxWait := max(10*time.Second, spacing)
	for attempt := 0; attempt < 2; attempt++ {
		p.mu.Lock()
		schedule := p.schedule[host]
		now := time.Now()
		slot := schedule.next
		if slot.Before(now) {
			slot = now
		}
		if slot.Sub(now) > maxWait {
			p.mu.Unlock()
			if schedule.retryAfter.After(now) {
				return nil, fmt.Errorf("HTTP %d from %s, retry after %s", schedule.retryStatus, host, schedule.retryAfter.UTC().Format(time.RFC3339))
			}
			return nil, fmt.Errorf("request queue full for %s", host)
		}
		schedule.next = slot.Add(spacing)
		p.schedule[host] = schedule
		p.mu.Unlock()
		if err = wait(ctx, time.Until(slot)); err != nil {
			return nil, err
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
		if err != nil {
			return nil, err
		}
		req.Header.Set("User-Agent", "Observatory/1.0")
		r, err := p.Client.Do(req)
		if err != nil {
			return nil, err
		}
		body, readErr := io.ReadAll(io.LimitReader(r.Body, 8*1024*1024+1))
		r.Body.Close()
		if readErr != nil {
			return nil, readErr
		}
		if len(body) > 8*1024*1024 {
			return nil, errors.New("oversize provider response")
		}
		if r.StatusCode == 200 {
			return body, nil
		}
		if r.StatusCode != 429 && r.StatusCode != 502 && r.StatusCode != 503 && r.StatusCode != 504 {
			return nil, fmt.Errorf("HTTP %d from %s", r.StatusCode, host)
		}
		backoff := time.Second
		if n, e := strconv.Atoi(r.Header.Get("Retry-After")); e == nil {
			backoff = time.Duration(n) * time.Second
		} else if date, e := http.ParseTime(r.Header.Get("Retry-After")); e == nil {
			backoff = time.Until(date)
		}
		if backoff < time.Second {
			backoff = time.Second
		}
		p.mu.Lock()
		until := time.Now().Add(backoff)
		schedule = p.schedule[host]
		if until.After(schedule.next) {
			schedule.next = until
		}
		if until.After(schedule.retryAfter) {
			schedule.retryAfter = until
			schedule.retryStatus = r.StatusCode
		}
		p.schedule[host] = schedule
		p.mu.Unlock()
		if attempt == 1 {
			return nil, fmt.Errorf("HTTP %d from %s, retry after %s", schedule.retryStatus, host, schedule.retryAfter.UTC().Format(time.RFC3339))
		}
	}
	return nil, errors.New("request attempts exhausted")
}
func (p *PublicMarket) json(ctx context.Context, address string, v any) error {
	b, e := p.request(ctx, address)
	if e != nil {
		return e
	}
	return json.Unmarshal(b, v)
}

type obj = map[string]any

func object(v any) obj { m, _ := v.(map[string]any); return m }
func list(v any) []any { a, _ := v.([]any); return a }
func str(v any) string { s, _ := v.(string); return s }
func number(v any) float64 {
	switch x := v.(type) {
	case float64:
		return x
	case string:
		f, e := strconv.ParseFloat(x, 64)
		if e == nil {
			return f
		}
	}
	return mathNaN()
}
func indexed(v any, i int) float64 {
	a := list(v)
	if i >= len(a) {
		return mathNaN()
	}
	return number(a[i])
}
func canonical(id string) string {
	if id == "XBT" {
		return "BTC"
	}
	if id == "XDG" {
		return "DOGE"
	}
	return id
}
func (p *PublicMarket) spot(ctx context.Context, path string) (obj, error) {
	var r struct {
		Error  []string `json:"error"`
		Result obj      `json:"result"`
	}
	if e := p.json(ctx, "https://api.kraken.com/0/public/"+path, &r); e != nil {
		return nil, e
	}
	if len(r.Error) > 0 {
		return nil, errors.New(strings.Join(r.Error, ", "))
	}
	if r.Result == nil {
		return nil, errors.New("missing Kraken result")
	}
	return r.Result, nil
}

var symbolPattern = regexp.MustCompile(`^[A-Z0-9]+$`)

func (p *PublicMarket) Universe(ctx context.Context) ([]Asset, error) {
	pairs, e := p.spot(ctx, "AssetPairs")
	if e != nil {
		return nil, e
	}
	tickers, e := p.spot(ctx, "Ticker")
	if e != nil {
		return nil, e
	}
	assets := []Asset{}
	for pair, v := range pairs {
		m := object(v)
		parts := strings.Split(str(m["wsname"]), "/")
		if len(parts) != 2 || parts[1] != "USD" || m["status"] != "online" || m["assetclass_base"] == "tokenized_asset" {
			continue
		}
		id := canonical(parts[0])
		if !symbolPattern.MatchString(id) || strings.Contains(excluded, " "+id+" ") {
			continue
		}
		t := object(tickers[pair])
		turnover := indexed(t["v"], 1) * indexed(t["p"], 1)
		if positive(turnover) {
			assets = append(assets, Asset{id, pair, turnover})
		}
	}
	sort.Slice(assets, func(i, j int) bool { return assets[i].Turnover > assets[j].Turnover })
	out := []Asset{}
	seen := map[string]bool{}
	for _, a := range assets {
		if !seen[a.ID] {
			out = append(out, a)
			seen[a.ID] = true
		}
		if len(out) == 100 {
			break
		}
	}
	if len(out) == 0 {
		return nil, errors.New("no eligible USD pairs")
	}
	return out, nil
}
func (p *PublicMarket) Quotes(ctx context.Context) (map[string]Quote, error) {
	raw, e := p.spot(ctx, "Ticker")
	if e != nil {
		return nil, e
	}
	out := map[string]Quote{}
	for k, v := range raw {
		m := object(v)
		q := Quote{indexed(m["b"], 0), indexed(m["a"], 0)}
		if Spread(q) != nil {
			out[k] = q
		}
	}
	if len(out) == 0 {
		return nil, errors.New("no valid quotes")
	}
	return out, nil
}
func spotClosedRows(raw obj, pair string, limit int) ([]any, error) {
	rows, ok := raw[pair]
	if !ok {
		count := 0
		for k, v := range raw {
			if k != "last" {
				rows = v
				count++
			}
		}
		if count != 1 {
			return nil, errors.New("ambiguous OHLC result")
		}
	}
	a, ok := rows.([]any)
	if !ok || len(a) < 2 {
		return nil, errors.New("missing OHLC rows")
	}
	a = a[:len(a)-1]
	if len(a) > limit {
		a = a[len(a)-limit:]
	}
	return a, nil
}

func parseSpotBar(r []any) (Bar, error) {
	if len(r) < 7 {
		return Bar{}, errors.New("invalid OHLC row")
	}
	t, o, h, l, c, v := number(r[0]), number(r[1]), number(r[2]), number(r[3]), number(r[4]), number(r[6])
	if !positive(t) || t != float64(int64(t)) || int64(t)%3600 != 0 ||
		!positive(o) || !positive(h) || !positive(l) || !positive(c) || !finite(v) || v < 0 ||
		o > h || o < l || c > h || c < l {
		return Bar{}, errors.New("invalid OHLC")
	}
	return Bar{T: int64(t) * 1000, O: o, H: h, L: l, C: c, V: v}, nil
}

func ParseSpotBars(raw obj, pair string, limit int) ([]Bar, error) {
	rows, e := spotClosedRows(raw, pair, limit)
	if e != nil {
		return nil, e
	}
	out := []Bar{}
	for _, row := range rows {
		b, e := parseSpotBar(list(row))
		if e != nil {
			return nil, e
		}
		out = append(out, b)
	}
	return out, nil
}
func (p *PublicMarket) Bars(ctx context.Context, a Asset, limit int) ([]Bar, error) {
	raw, e := p.spot(ctx, "OHLC?interval=60&pair="+url.QueryEscape(a.Pair))
	if e != nil {
		return nil, e
	}
	return ParseSpotBars(raw, a.Pair, limit)
}
func (p *PublicMarket) Prices(ctx context.Context, a Asset, interval int) ([]DailyPrice, error) {
	raw, e := p.spot(ctx, fmt.Sprintf("OHLC?interval=%d&pair=%s", interval, url.QueryEscape(a.Pair)))
	if e != nil {
		return nil, e
	}
	rows, e := spotClosedRows(raw, a.Pair, 720)
	if e != nil {
		return nil, e
	}
	out := []DailyPrice{}
	duration := int64(interval) * Minute
	for _, row := range rows {
		r := list(row)
		b, e := parseSpotBar(r)
		if e != nil {
			return nil, e
		}
		open := number(r[1])
		if !positive(open) || open < b.L || open > b.H {
			return nil, errors.New("invalid Kraken candle open")
		}
		if b.T%Day != 0 || b.T+duration > nowMillis() {
			return nil, errors.New("invalid Kraken candle timestamps")
		}
		out = append(out, DailyPrice{At: b.T + duration, Close: b.C, Low: ptr(b.L), High: ptr(b.H), Open: &open, Volume: ptr(b.V)})
	}
	return out, nil
}

var perpetual = regexp.MustCompile(`^PF_([A-Z0-9]+)USD$`)

func (p *PublicMarket) Positions(ctx context.Context) (map[string]Position, error) {
	var raw obj
	if e := p.json(ctx, "https://futures.kraken.com/derivatives/api/v3/tickers", &raw); e != nil {
		return nil, e
	}
	rows, ok := raw["tickers"].([]any)
	if !ok {
		return nil, errors.New("missing perpetual tickers")
	}
	out := map[string]Position{}
	for _, v := range rows {
		m := object(v)
		contract := str(m["symbol"])
		match := perpetual.FindStringSubmatch(strings.ToUpper(contract))
		oi := number(m["openInterest"])
		if len(match) == 0 || m["suspended"] == true || !finite(oi) || oi < 0 {
			continue
		}
		var funding *float64
		if f := number(m["fundingRate"]); finite(f) {
			funding = ptr(f)
		}
		out[canonical(match[1])] = Position{contract, oi, funding}
	}
	return out, nil
}
func ParseFeed(body []byte, source string) ([]Story, error) {
	if len(body) > 4000000 {
		return nil, errors.New("oversize feed")
	}
	decoder := xml.NewDecoder(strings.NewReader(string(body)))
	stories := []Story{}
	for {
		tok, e := decoder.Token()
		if e == io.EOF {
			break
		}
		if e != nil {
			return nil, e
		}
		if _, ok := tok.(xml.Directive); ok {
			return nil, errors.New("unsupported feed declaration")
		}
		tag, ok := tok.(xml.StartElement)
		if !ok || tag.Name.Local != "item" {
			continue
		}
		var item struct {
			Title string `xml:"title"`
			Link  string `xml:"link"`
			Date  string `xml:"pubDate"`
		}
		if e = decoder.DecodeElement(&item, &tag); e != nil {
			return nil, e
		}
		u, e := url.Parse(strings.TrimSpace(item.Link))
		if e != nil || u.Host == "" || (u.Scheme != "https" && u.Scheme != "http") {
			continue
		}
		var date time.Time
		for _, layout := range []string{time.RFC1123Z, time.RFC1123, time.RFC822Z, time.RFC822, time.RFC3339} {
			date, e = time.Parse(layout, strings.TrimSpace(item.Date))
			if e == nil {
				break
			}
		}
		if e != nil || strings.TrimSpace(item.Title) == "" {
			continue
		}
		u.Fragment = ""
		query := u.Query()
		for k := range query {
			if strings.HasPrefix(k, "utm_") {
				query.Del(k)
			}
		}
		u.RawQuery = query.Encode()
		stories = append(stories, Story{strings.TrimSpace(item.Title), u.String(), source, date.UnixMilli()})
	}
	if len(stories) == 0 {
		return nil, errors.New("no valid RSS items")
	}
	return stories, nil
}
func (p *PublicMarket) Headlines(ctx context.Context, source string) ([]Story, error) {
	address, ok := Feeds[source]
	if !ok {
		return nil, errors.New("unknown news source")
	}
	body, e := p.request(ctx, address)
	if e != nil {
		return nil, e
	}
	return ParseFeed(body, source)
}
func (p *PublicMarket) Mood(ctx context.Context) (string, error) {
	var raw obj
	if e := p.json(ctx, "https://api.alternative.me/fng/?limit=1", &raw); e != nil {
		return "", e
	}
	rows := list(raw["data"])
	if len(rows) == 0 {
		return "", errors.New("missing mood index")
	}
	m := object(rows[0])
	v := number(m["value"])
	if !finite(v) || v < 0 || v > 100 {
		return "", errors.New("invalid mood index")
	}
	return fmt.Sprintf("%g / 100 · %s", v, str(m["value_classification"])), nil
}
