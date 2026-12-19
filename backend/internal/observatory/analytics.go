package observatory

import "sort"

type PriceRange struct {
	Low  float64 `json:"low"`
	High float64 `json:"high"`
}
type PriceRanges struct {
	AsOf   int64         `json:"asOf"`
	Values []*PriceRange `json:"values"`
}

func Ranges(b []Bar) *PriceRanges {
	if len(b) == 0 {
		return nil
	}
	r := &PriceRanges{AsOf: b[len(b)-1].T + Hour, Values: []*PriceRange{}}
	for _, n := range []int{24, 168, 720} {
		var v *PriceRange
		if len(b) >= n {
			recent := b[len(b)-n:]
			v = &PriceRange{recent[0].L, recent[0].H}
			for i, x := range recent {
				if x.T != r.AsOf-int64(n-i)*Hour {
					v = nil
					break
				}
				if x.L < v.Low {
					v.Low = x.L
				}
				if x.H > v.High {
					v.High = x.H
				}
			}
		}
		r.Values = append(r.Values, v)
	}
	return r
}

type RallyStats struct {
	AsOf              int64    `json:"asOf"`
	MedianExcess      float64  `json:"medianExcess"`
	MedianBtcRally    float64  `json:"medianBtcRally"`
	Wins              int      `json:"wins"`
	Trials            int      `json:"trials"`
	RelativeDay       float64  `json:"relativeDay"`
	RelativeWeek      float64  `json:"relativeWeek"`
	RelativeFourHours float64  `json:"relativeFourHours"`
	DownsideExcess    *float64 `json:"downsideExcess"`
	DownsideTrials    int      `json:"downsideTrials"`
}

func median(v []float64) float64 { sort.Float64s(v); return (v[(len(v)-1)/2] + v[len(v)/2]) / 2 }
func closes(b []Bar) map[int64]float64 {
	m := map[int64]float64{}
	for _, v := range b {
		m[v.T+Hour] = v.C
	}
	return m
}
func fourChange(m map[int64]float64, end int64) *float64 {
	for i := int64(0); i <= 4; i++ {
		if m[end-i*Hour] <= 0 {
			return nil
		}
	}
	return ptr(100 * (m[end]/m[end-4*Hour] - 1))
}
func CompareRallies(b, bitcoin []Bar) *RallyStats {
	if len(bitcoin) == 0 {
		return nil
	}
	at := bitcoin[len(bitcoin)-1].T + Hour
	coin, btc := closes(b), closes(bitcoin)
	for _, t := range []int64{at, at - Day, at - Week} {
		if coin[t] <= 0 || btc[t] <= 0 {
			return nil
		}
	}
	cm, bm := fourChange(coin, at), fourChange(btc, at)
	if cm == nil || bm == nil {
		return nil
	}
	gains, losses, moves := []float64{}, []float64{}, []float64{}
	rallies, selloffs, wins := 0, 0, 0
	for end := (at - 4*Hour) / (4 * Hour) * (4 * Hour); end-4*Hour > bitcoin[0].T; end -= 4 * Hour {
		br := fourChange(btc, end)
		if br == nil {
			continue
		}
		cr := fourChange(coin, end)
		if *br >= 1 {
			rallies++
			if cr != nil {
				gains = append(gains, *cr-*br)
				moves = append(moves, *br)
				if *cr > *br {
					wins++
				}
			}
		}
		if *br <= -1 {
			selloffs++
			if cr != nil {
				losses = append(losses, *cr-*br)
			}
		}
	}
	if len(gains) < 8 || float64(len(gains)) < 0.8*float64(rallies) {
		return nil
	}
	r := &RallyStats{AsOf: at, MedianExcess: median(gains), MedianBtcRally: median(moves), Wins: wins, Trials: len(gains), RelativeDay: 100 * (coin[at]/coin[at-Day]/(btc[at]/btc[at-Day]) - 1), RelativeWeek: 100 * (coin[at]/coin[at-Week]/(btc[at]/btc[at-Week]) - 1), RelativeFourHours: 100 * ((1+*cm/100)/(1+*bm/100) - 1), DownsideTrials: len(losses)}
	if len(losses) >= 8 && float64(len(losses)) >= 0.8*float64(selloffs) {
		r.DownsideExcess = ptr(median(losses))
	}
	return r
}

type BitcoinExpansion struct {
	Move      float64 `json:"move"`
	PriorHigh float64 `json:"priorHigh"`
	Close     float64 `json:"close"`
	Confirmed bool    `json:"confirmed"`
}
type ExpansionSignal struct {
	State  string `json:"state"`
	Reason string `json:"reason"`
}
type ExpansionRun struct {
	Version string                     `json:"version"`
	Cutoff  int64                      `json:"cutoff"`
	Issued  int64                      `json:"issued"`
	Expires int64                      `json:"expires"`
	Bitcoin *BitcoinExpansion          `json:"bitcoin"`
	Signals map[string]ExpansionSignal `json:"signals"`
}

const (
	expansionVersion   = "1.1"
	expansionConfirmed = "CONFIRMED"
	expansionHorizon   = 4 * Hour
)

type expansionMarket struct {
	bars  []Bar
	quote *Timed[Quote]
}

func Expansion(b []Bar, hour int64) *BitcoinExpansion {
	if len(b) < 25 {
		return nil
	}
	b = b[len(b)-25:]
	high := 0.0
	for i, v := range b {
		if v.T != hour-int64(25-i)*Hour {
			return nil
		}
		if i < 24 && v.C > high {
			high = v.C
		}
	}
	move := 100 * (b[24].C/b[20].C - 1)
	return &BitcoinExpansion{move, high, b[24].C, move >= 1 && b[24].C > high}
}
func ExpansionFor(a Asset, r *RallyStats, b *BitcoinExpansion, coin, btc expansionMarket, hour, cutoff int64) ExpansionSignal {
	if r == nil || r.AsOf != hour {
		return ExpansionSignal{"UNAVAILABLE", "Incomplete aligned BTC rally history"}
	}
	if !(r.MedianExcess > 0 && r.Wins > r.Trials/2 && r.RelativeDay > 0 && r.RelativeWeek > 0) {
		return ExpansionSignal{"WATCH", "Historical outperformance or current BTC strength is below the setup criteria"}
	}
	if a.Turnover < 1e6 {
		return ExpansionSignal{"WATCH", "24-hour turnover is below $1 million"}
	}
	spread := freshSpread(coin.quote, cutoff)
	if spread == nil {
		return ExpansionSignal{"UNAVAILABLE", "Missing or stale quote at cutoff"}
	}
	if *spread > 0.5 {
		return ExpansionSignal{"WATCH", "Bid–ask spread exceeds 0.5%"}
	}
	if b == nil {
		return ExpansionSignal{"UNAVAILABLE", "Missing BTC candles at cutoff"}
	}
	if !b.Confirmed {
		return ExpansionSignal{"SETUP", "Relative strength qualifies. Awaiting a confirmed BTC expansion"}
	}
	if r.RelativeFourHours <= 0 {
		return ExpansionSignal{"SETUP", "BTC expanded. The coin has yet to outperform it over four hours"}
	}
	benchmarkSpread := freshSpread(btc.quote, cutoff)
	if benchmarkSpread == nil {
		return ExpansionSignal{"UNAVAILABLE", "Missing or stale BTC quote at cutoff"}
	}
	if *benchmarkSpread > 0.5 {
		return ExpansionSignal{"WATCH", "BTC bid–ask spread exceeds 0.5%"}
	}
	ratio := pairedMidRatio(coin.quote, btc.quote, cutoff)
	if ratio == nil {
		return ExpansionSignal{"UNAVAILABLE", "Coin and BTC quotes must come from the same poll"}
	}
	coinStart, btcStart := expansionStartClose(coin.bars, hour), expansionStartClose(btc.bars, hour)
	if !positive(coinStart) || !positive(btcStart) {
		return ExpansionSignal{"UNAVAILABLE", "Missing aligned closes from four hours before the breakout"}
	}
	if *ratio <= coinStart/btcStart {
		return ExpansionSignal{"SETUP", "The coin gave back its four-hour gain against BTC by cutoff"}
	}
	return ExpansionSignal{expansionConfirmed, "BTC broke out and the coin was still outperforming at cutoff"}
}

func expansionStartClose(bars []Bar, hour int64) float64 {
	if len(bars) < 5 || bars[len(bars)-1].T != hour-Hour || bars[len(bars)-5].T != hour-expansionHorizon-Hour {
		return 0
	}
	return bars[len(bars)-5].C
}
