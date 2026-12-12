package observatory

import (
	"math"
	"slices"
)

const forecastHours = 4
const forecastMinimumSamples = 12

type PriceForecast struct {
	IssuedAt        int64   `json:"issuedAt"`
	TargetAt        int64   `json:"targetAt"`
	Reference       float64 `json:"reference"`
	Estimate        float64 `json:"estimate"`
	Low             float64 `json:"low"`
	High            float64 `json:"high"`
	TechnicalPoints float64 `json:"technicalPoints"`
	NewsPoints      float64 `json:"newsPoints"`
	Headlines       int     `json:"headlines"`
	Samples         int     `json:"samples"`
}

func projectPrice(signal Signal, now int64) *PriceForecast {
	if signal.Issued < signal.Cutoff || signal.Cutoff <= 0 || signal.Issued-signal.Cutoff >= DecisionWindow ||
		now < signal.Issued || now >= signal.Expires || now >= signal.Issued+forecastHours*Hour ||
		signal.Mid == nil || !positive(*signal.Mid) {
		return nil
	}
	switch signal.Direction {
	case "BULLISH", "BEARISH", "WATCH":
	default:
		return nil
	}
	technical, events, sentiment := signal.Components["technical"], signal.Components["events"], signal.Components["sentiment"]
	if technical == nil || events == nil || sentiment == nil || !finite(*technical) || !finite(*events) || !finite(*sentiment) {
		return nil
	}

	moves := make([]float64, 0, len(signal.Closes)/forecastHours)
	for i := len(signal.Closes) - 1; i >= forecastHours; i -= forecastHours {
		from, to := signal.Closes[i-forecastHours], signal.Closes[i]
		if positive(from) && positive(to) {
			moves = append(moves, math.Abs(math.Log(to)-math.Log(from)))
		}
	}
	if len(moves) < forecastMinimumSamples {
		return nil
	}
	slices.Sort(moves)
	typicalMove := (moves[(len(moves)-1)/2] + moves[len(moves)/2]) / 2
	news := *events + *sentiment
	// The combined evidence can shift the estimate by at most one typical four-hour move.
	bias := clip((*technical + news) / (technicalWeight + eventWeight + sentimentWeight))
	logEstimate := math.Log(*signal.Mid) + bias*typicalMove
	low, estimate, high := math.Exp(logEstimate-typicalMove), math.Exp(logEstimate), math.Exp(logEstimate+typicalMove)
	if !finite(news) || !positive(low) || !positive(estimate) || !positive(high) {
		return nil
	}
	return &PriceForecast{
		IssuedAt: signal.Issued, TargetAt: signal.Issued + forecastHours*Hour,
		Reference: *signal.Mid, Estimate: estimate, Low: low, High: high,
		TechnicalPoints: *technical, NewsPoints: news, Headlines: len(signal.Headlines), Samples: len(moves),
	}
}
