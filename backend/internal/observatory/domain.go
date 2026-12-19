package observatory

import (
	"math"
	"regexp"
	"strings"
)

const (
	Minute          int64 = 60000
	Hour                  = 60 * Minute
	Day                   = 24 * Hour
	Week                  = 7 * Day
	DecisionDelay         = 5 * Minute
	DecisionWindow        = 3 * Minute
	technicalWeight       = 45
	eventWeight           = 20
	sentimentWeight       = 10
)

type Asset struct {
	ID       string  `json:"id"`
	Pair     string  `json:"pair"`
	Turnover float64 `json:"turnover"`
}
type Quote struct {
	Bid float64 `json:"bid"`
	Ask float64 `json:"ask"`
}
type Bar struct {
	T int64   `json:"t"`
	O float64 `json:"o,omitempty"`
	H float64 `json:"h"`
	L float64 `json:"l"`
	C float64 `json:"c"`
	V float64 `json:"v"`
}
type Position struct {
	Contract string   `json:"contract"`
	OI       float64  `json:"oi"`
	Funding  *float64 `json:"funding"`
}
type Story struct {
	Title     string `json:"title"`
	URL       string `json:"url"`
	Source    string `json:"source"`
	Published int64  `json:"published"`
}
type Timed[T any] struct {
	At    int64 `json:"at"`
	Value T     `json:"value"`
}
type Headline struct {
	Story
	Polarity  float64 `json:"polarity"`
	Sentiment float64 `json:"sentiment"`
}
type Signal struct {
	Version    string              `json:"version"`
	ID         string              `json:"id"`
	Cutoff     int64               `json:"cutoff"`
	Issued     int64               `json:"issued"`
	Expires    int64               `json:"expires"`
	Direction  string              `json:"direction"`
	Points     float64             `json:"points"`
	Coverage   int                 `json:"coverage"`
	Components map[string]*float64 `json:"components"`
	Reasons    []string            `json:"reasons"`
	Spread     *float64            `json:"spread"`
	ATR        *float64            `json:"atr"`
	Position   *Position           `json:"position,omitempty"`
	Headlines  []Headline          `json:"headlines"`
	Closes     []float64           `json:"closes"`
	Mid        *float64            `json:"mid"`
}
type Evidence struct {
	ID                 string
	Hour, Cutoff       int64
	Bars               []Bar
	Quote              *Timed[Quote]
	Position, Previous *Timed[Position]
	NewsReady          bool
	Stories            []Story
}

func ptr(v float64) *float64  { return &v }
func finite(v float64) bool   { return !math.IsNaN(v) && !math.IsInf(v, 0) }
func positive(v float64) bool { return finite(v) && v > 0 }
func clip(v float64) float64  { return math.Max(-1, math.Min(1, v)) }
func sign(v float64) float64 {
	if v > 0 {
		return 1
	}
	if v < 0 {
		return -1
	}
	return 0
}
func Spread(q Quote) *float64 {
	if !positive(q.Bid) || !finite(q.Ask) || q.Ask < q.Bid {
		return nil
	}
	return ptr(200 * (q.Ask - q.Bid) / (q.Ask + q.Bid))
}
func freshSpread(q *Timed[Quote], at int64) *float64 {
	if q == nil || q.At > at || at-q.At >= 3*Minute {
		return nil
	}
	return Spread(q.Value)
}

func pairedMidRatio(coin, btc *Timed[Quote], at int64) *float64 {
	if freshSpread(coin, at) == nil || freshSpread(btc, at) == nil || coin.At != btc.At {
		return nil
	}
	ratio := (coin.Value.Bid + coin.Value.Ask) / (btc.Value.Bid + btc.Value.Ask)
	if !positive(ratio) {
		return nil
	}
	return &ratio
}

func ATR(b []Bar) *float64 {
	if len(b) < 15 {
		return nil
	}
	b = b[len(b)-15:]
	sum := 0.0
	for i := 1; i < len(b); i++ {
		if b[i].T != b[i-1].T+Hour {
			return nil
		}
		sum += math.Max(b[i].H-b[i].L, math.Max(math.Abs(b[i].H-b[i-1].C), math.Abs(b[i].L-b[i-1].C)))
	}
	return ptr(sum / 14)
}

var aliases = map[string][]string{"BTC": {"bitcoin"}, "ETH": {"ethereum", "ether"}, "SOL": {"solana"}, "XRP": {"ripple"}, "DOGE": {"dogecoin"}, "ADA": {"cardano"}, "DOT": {"polkadot"}, "LINK": {"chainlink"}, "AVAX": {"avalanche"}, "LTC": {"litecoin"}, "XMR": {"monero"}, "BCH": {"bitcoin cash"}}
var words = regexp.MustCompile(`[a-z0-9]+`)
var symbolWords = regexp.MustCompile(`[^A-Za-z0-9]+`)
var cashWords = regexp.MustCompile(`[^A-Za-z0-9$]+`)
var uncertain = regexp.MustCompile(`(?i)\b(rumou?r\w*|might|could|unconfirmed|denies|not|no|may)\b|\?`)
var negative = regexp.MustCompile(`(?i)\b(delists?|delisting|exploit|hacked|hack)\b`)
var positiveEvent = regexp.MustCompile(`(?i)\b(lists|listed|listing)\b`)
var bullish = regexp.MustCompile(`(?i)\b(rall\w*|surges?|gains?|bullish)\b`)
var bearish = regexp.MustCompile(`(?i)\b(falls?|drops?|bearish|slumps?)\b`)

func Matches(title, id string) bool {
	lower := strings.ToLower(title)
	if id != "BCH" {
		lower = strings.ReplaceAll(lower, "bitcoin cash", " ")
	}
	phrase := " " + strings.Join(words.FindAllString(lower, -1), " ") + " "
	for _, a := range aliases[id] {
		if strings.Contains(phrase, " "+a+" ") {
			return true
		}
	}
	for _, w := range cashWords.Split(title, -1) {
		if w == "$"+id {
			return true
		}
	}
	if strings.Contains(" ONE LINK DOT NEAR OP ON GAS MOVE A T ME W AI ", " "+id+" ") {
		return false
	}
	for _, w := range symbolWords.Split(title, -1) {
		if w == id {
			return true
		}
	}
	return false
}
func ema(b []Bar, p float64) float64 {
	x := b[0].C
	for _, v := range b[1:] {
		x += 2 / (p + 1) * (v.C - x)
	}
	return x
}
func boolNum(b bool) float64 {
	if b {
		return 1
	}
	return 0
}
func Score(e Evidence) Signal {
	b := e.Bars
	if len(b) > 100 {
		b = b[len(b)-100:]
	}
	ready := len(b) == 100
	for i, v := range b {
		if v.T != e.Hour-int64(len(b)-i)*Hour {
			ready = false
		}
	}
	s := Signal{Version: "1.0", ID: e.ID, Cutoff: e.Cutoff, Expires: e.Cutoff + Hour, Components: map[string]*float64{"technical": nil, "moneyFlow": nil, "positioning": nil, "events": nil, "sentiment": nil}, Reasons: []string{}, Headlines: []Headline{}, Closes: []float64{}}
	for _, v := range b {
		s.Closes = append(s.Closes, v.C)
	}
	if ready {
		last := b[len(b)-1]
		s.Components["technical"] = ptr(technicalWeight * (sign(ema(b, 20)-ema(b, 50)) + sign(last.C-b[len(b)-7].C)) / 2)
		vol, flow := 0.0, 0.0
		for _, v := range b[len(b)-20:] {
			vol += v.V
			if v.H != v.L {
				flow += (2*v.C - v.H - v.L) / (v.H - v.L) * v.V
			}
		}
		if vol > 0 {
			s.Components["moneyFlow"] = ptr(15 * clip(flow/vol/0.25))
		}
		p, prev := e.Position, e.Previous
		if p != nil && prev != nil && p.Value.Contract == prev.Value.Contract && e.Cutoff-p.At <= 15*Minute && math.Abs(float64(p.At-prev.At-Hour)) <= float64(10*Minute) {
			v := 0.0
			if p.Value.OI > prev.Value.OI {
				v = sign(last.C - b[len(b)-2].C)
			}
			s.Components["positioning"] = ptr(10 * v)
		}
		s.ATR = ATR(b)
	}
	event, tone, weights := 0.0, 0.0, 0.0
	titles, urls := map[string]bool{}, map[string]bool{}
	for _, v := range e.Stories {
		if v.Published <= e.Cutoff-Day || v.Published > e.Cutoff || !Matches(v.Title, e.ID) {
			continue
		}
		key := strings.Join(words.FindAllString(strings.ToLower(v.Title), -1), "")
		if titles[key] || urls[v.URL] {
			continue
		}
		titles[key] = true
		urls[v.URL] = true
		w := math.Pow(2, -float64(e.Cutoff-v.Published)/float64(6*Hour))
		p, t := 0.0, 0.0
		u := uncertain.MatchString(v.Title)
		if !u {
			p = boolNum(positiveEvent.MatchString(v.Title)) - boolNum(negative.MatchString(v.Title))
			if p == 0 {
				t = boolNum(bullish.MatchString(v.Title)) - boolNum(bearish.MatchString(v.Title))
				tone += t * w
				weights += w
			}
		}
		event += p * w
		s.Headlines = append(s.Headlines, Headline{v, p, t})
	}
	if e.NewsReady {
		s.Components["events"] = ptr(eventWeight * clip(event))
		v := 0.0
		if weights > 0 {
			v = sentimentWeight * tone / weights
		}
		s.Components["sentiment"] = ptr(v)
	}
	for k, max := range map[string]int{"technical": technicalWeight, "moneyFlow": 15, "positioning": 10, "events": eventWeight, "sentiment": sentimentWeight} {
		if v := s.Components[k]; v != nil {
			s.Coverage += max
			s.Points += *v
		}
	}
	if !ready {
		s.Reasons = append(s.Reasons, "Need 100 consecutive closed hourly candles")
	}
	if e.Quote != nil {
		s.Spread = Spread(e.Quote.Value)
		if s.Spread != nil {
			s.Mid = ptr((e.Quote.Value.Bid + e.Quote.Value.Ask) / 2)
		}
	}
	if e.Quote == nil || e.Quote.At > e.Cutoff || e.Cutoff-e.Quote.At >= 3*Minute || s.Spread == nil {
		s.Reasons = append(s.Reasons, "Missing or stale quote")
	} else if *s.Spread > 0.5 {
		s.Reasons = append(s.Reasons, "Spread exceeds 0.5%")
	}
	if s.Coverage < 70 {
		s.Reasons = append(s.Reasons, "Coverage below 70 points")
	}
	s.Direction = "WATCH"
	if len(s.Reasons) > 0 {
		s.Direction = "INSUFFICIENT DATA"
	} else if s.Points >= 55 {
		s.Direction = "BULLISH"
	} else if s.Points <= -55 {
		s.Direction = "BEARISH"
	}
	if e.Position != nil {
		s.Position = &e.Position.Value
	}
	return s
}
