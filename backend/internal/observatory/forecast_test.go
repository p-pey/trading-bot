package observatory

import (
	"encoding/json"
	"math"
	"testing"
)

const forecastCutoff int64 = 1700000100000

func forecastSignal() Signal {
	closes := make([]float64, 100)
	for i := range closes {
		closes[i] = 100 * math.Exp(float64(i)/1000)
	}
	return Signal{
		ID: "XRP", Cutoff: forecastCutoff, Issued: forecastCutoff + Minute, Expires: forecastCutoff + Hour,
		Direction: "WATCH", Mid: ptr(100), Closes: closes,
		Components: map[string]*float64{"technical": ptr(technicalWeight), "events": ptr(eventWeight), "sentiment": ptr(sentimentWeight)},
		Headlines:  []Headline{{}},
	}
}

func TestPriceForecastUsesFrozenTechnicalAndHeadlineEvidence(t *testing.T) {
	signal := forecastSignal()
	forecast := projectPrice(signal, signal.Issued)
	if forecast == nil || forecast.TargetAt != signal.Issued+4*Hour || forecast.Samples != 24 || forecast.Headlines != 1 {
		t.Fatalf("unexpected forecast: %+v", forecast)
	}
	if math.Abs(forecast.Estimate-100*math.Exp(0.004)) > 1e-8 || math.Abs(forecast.Low-100) > 1e-8 || math.Abs(forecast.High-100*math.Exp(0.008)) > 1e-8 {
		t.Fatalf("unexpected estimate or range: %+v", forecast)
	}
	signal.Components["events"] = ptr(-eventWeight)
	signal.Components["sentiment"] = ptr(-sentimentWeight)
	withNegativeNews := projectPrice(signal, signal.Issued)
	if withNegativeNews == nil || withNegativeNews.NewsPoints != -30 || withNegativeNews.Estimate >= forecast.Estimate {
		t.Fatalf("negative news should reduce the estimate: %+v", withNegativeNews)
	}
	signal.Components["technical"] = ptr(-technicalWeight)
	withNegativeTrend := projectPrice(signal, signal.Issued)
	if withNegativeTrend == nil || withNegativeTrend.Estimate >= withNegativeTrend.Reference {
		t.Fatalf("negative technical and news inputs should produce a lower estimate: %+v", withNegativeTrend)
	}
}

func TestPriceForecastRequiresValidCurrentEvidence(t *testing.T) {
	for _, test := range []struct {
		name string
		edit func(*Signal)
	}{
		{"missing news", func(s *Signal) { delete(s.Components, "events") }},
		{"missing technical", func(s *Signal) { delete(s.Components, "technical") }},
		{"stale quote", func(s *Signal) { s.Direction = "INSUFFICIENT DATA" }},
		{"short history", func(s *Signal) { s.Closes = s.Closes[:48] }},
		{"late", func(s *Signal) { s.Issued = s.Cutoff + DecisionWindow }},
		{"expired", func(s *Signal) { s.Expires = s.Issued }},
	} {
		t.Run(test.name, func(t *testing.T) {
			signal := forecastSignal()
			test.edit(&signal)
			if forecast := projectPrice(signal, signal.Issued); forecast != nil {
				t.Fatalf("unexpected forecast: %+v", forecast)
			}
		})
	}
	signal := forecastSignal()
	signal.Components["events"], signal.Components["sentiment"] = ptr(0), ptr(0)
	if projectPrice(signal, signal.Issued) == nil || projectPrice(signal, signal.Issued-1) != nil {
		t.Fatal("neutral news is usable only after the decision is issued")
	}
}

func TestSnapshotForecastUsesSelectedCoinAndVisibleRun(t *testing.T) {
	store := testStore(t)
	signal := forecastSignal()
	must(t, Put(store.DB, "universe", "all", signal.Cutoff, []Asset{{ID: "BTC"}, {ID: signal.ID}}))
	must(t, Put(store.DB, "run", "all", signal.Cutoff, jsonRun{signal.Issued, 1}))
	must(t, Put(store.DB, "signal", signal.ID, signal.Cutoff, signal))
	check := func(view, id string, at int64, want bool) {
		t.Helper()
		snapshot, err := store.Snapshot(view, id, at, false)
		must(t, err)
		found := false
		for _, row := range snapshot.Rows {
			if row.Kind != "price-forecast" {
				continue
			}
			var forecast PriceForecast
			must(t, json.Unmarshal(row.Value, &forecast))
			if found || row.ID != signal.ID || row.At != forecast.IssuedAt || row.At != signal.Issued {
				t.Fatalf("unexpected forecast row %+v", row)
			}
			found = true
		}
		if want != found {
			t.Fatalf("%s forecast present: %t, want %t", view, found, want)
		}
	}
	check("rtm", "", signal.Issued-1, false)
	check("rtm", "", signal.Issued, true)
	check("rtm", "BTC", signal.Issued, false)
	check("coin", signal.ID, signal.Issued, true)
	check("coin", signal.ID, signal.Expires, false)
	check("markets", "", signal.Issued, false)
	gap := signal.Issued + Minute
	must(t, Put(store.DB, "decision-gap", "all", gap, map[string]int64{"issued": gap + Minute}))
	check("rtm", "", gap, true)
	check("rtm", "", gap+Minute, false)
}
