package observatory

import (
	"encoding/json"
	"math"
	"os"
	"testing"
)

func TestTypeScriptParity(t *testing.T) {
	raw, e := os.ReadFile("../../testdata/parity.json")
	if e != nil {
		t.Fatal(e)
	}
	var fixture struct {
		Cases []struct {
			Name     string
			Evidence Evidence
			Expected json.RawMessage
		}
		Bitcoin   []Bar
		Coin      []Bar
		Ranges    json.RawMessage
		Expansion json.RawMessage
		Rallies   json.RawMessage
	}
	if e = json.Unmarshal(raw, &fixture); e != nil {
		t.Fatal(e)
	}
	compare := func(t *testing.T, got any, want json.RawMessage) {
		t.Helper()
		body, e := json.Marshal(got)
		if e != nil {
			t.Fatal(e)
		}
		var a, b any
		json.Unmarshal(body, &a)
		json.Unmarshal(want, &b)
		if m, ok := a.(map[string]any); ok {
			delete(m, "issued")
		}
		assertJSON(t, a, b, "root")
	}
	for _, c := range fixture.Cases {
		t.Run(c.Name, func(t *testing.T) { compare(t, Score(c.Evidence), c.Expected) })
	}
	t.Run("ranges", func(t *testing.T) { compare(t, Ranges(fixture.Bitcoin), fixture.Ranges) })
	t.Run("expansion", func(t *testing.T) {
		compare(t, Expansion(fixture.Bitcoin, fixture.Bitcoin[len(fixture.Bitcoin)-1].T+Hour), fixture.Expansion)
	})
	t.Run("rallies", func(t *testing.T) { compare(t, CompareRallies(fixture.Coin, fixture.Bitcoin), fixture.Rallies) })
}
func assertJSON(t *testing.T, a, b any, path string) {
	t.Helper()
	switch want := b.(type) {
	case float64:
		got, ok := a.(float64)
		if !ok || math.Abs(got-want) > 1e-9*math.Max(1, math.Abs(want)) {
			t.Errorf("%s: got %v want %v", path, a, b)
		}
	case map[string]any:
		got, ok := a.(map[string]any)
		if !ok {
			t.Fatalf("%s: expected object, got %v", path, a)
		}
		if len(got) != len(want) {
			t.Errorf("%s: different keys got %v want %v", path, got, want)
		}
		for k, v := range want {
			assertJSON(t, got[k], v, path+"."+k)
		}
	case []any:
		got, ok := a.([]any)
		if !ok || len(got) != len(want) {
			t.Fatalf("%s: different arrays", path)
		}
		for i, v := range want {
			assertJSON(t, got[i], v, path)
		}
	default:
		if a != b {
			t.Errorf("%s: got %v want %v", path, a, b)
		}
	}
}
func TestSpreadRejectsInvalidNumbers(t *testing.T) {
	for _, q := range []Quote{{0, 1}, {2, 1}, {math.NaN(), 1}, {1, math.Inf(1)}} {
		if Spread(q) != nil {
			t.Errorf("accepted %v", q)
		}
	}
}
func TestHeadlineAmbiguity(t *testing.T) {
	for _, c := range []struct {
		title, id string
		want      bool
	}{{"ONE exchange halts", "ONE", false}, {"$ONE exchange halts", "ONE", true}, {"Bitcoin Cash lists", "BTC", false}, {"Bitcoin Cash lists", "BCH", true}, {"Ethereum gains", "ETH", true}} {
		if Matches(c.title, c.id) != c.want {
			t.Error(c)
		}
	}
}
