package observatory

import (
	"encoding/json"
	"fmt"
	"slices"
)

type expansionPerformance struct {
	Version         string   `json:"version"`
	Scans           int      `json:"scans"`
	ConfirmingScans int      `json:"confirmingScans"`
	Confirmed       int      `json:"confirmed"`
	Measured        int      `json:"measured"`
	Pending         int      `json:"pending"`
	Unavailable     int      `json:"unavailable"`
	HitRate         *float64 `json:"hitRate"`
	Median          *float64 `json:"median"`
}

func summarizeExpansion(q Queryer, rows []Observation, now int64) ([]expansionPerformance, error) {
	type group struct {
		expansionPerformance
		moves []float64
		hits  int
	}
	groups := map[string]*group{}
	for _, row := range rows {
		var run ExpansionRun
		if err := json.Unmarshal(row.Value, &run); err != nil {
			return nil, fmt.Errorf("decode BTC expansion at %d: %w", row.At, err)
		}
		g := groups[run.Version]
		if g == nil {
			g = &group{expansionPerformance: expansionPerformance{Version: run.Version}}
			groups[run.Version] = g
		}
		g.Scans++
		var confirmed []string
		for symbol, signal := range run.Signals {
			if signal.State == expansionConfirmed {
				confirmed = append(confirmed, symbol)
			}
		}
		if len(confirmed) == 0 {
			continue
		}
		g.ConfirmingScans++
		g.Confirmed += len(confirmed)
		target := run.Issued + expansionHorizon
		if now < target {
			g.Pending += len(confirmed)
			continue
		}
		startBTC, endBTC, err := quoteEndpoints(q, "BTC", run.Issued, target)
		if err != nil {
			return nil, err
		}
		if freshSpread(startBTC, run.Issued) == nil || freshSpread(endBTC, target) == nil {
			g.Unavailable += len(confirmed)
			continue
		}
		for _, symbol := range confirmed {
			start, end, err := quoteEndpoints(q, symbol, run.Issued, target)
			if err != nil {
				return nil, err
			}
			first, last := pairedMidRatio(start, startBTC, run.Issued), pairedMidRatio(end, endBTC, target)
			if first == nil || last == nil {
				g.Unavailable++
				continue
			}
			move := 100 * (*last / *first - 1)
			if !finite(move) {
				g.Unavailable++
				continue
			}
			g.moves = append(g.moves, move)
			if move > 0 {
				g.hits++
			}
		}
	}
	versions := make([]string, 0, len(groups))
	for version := range groups {
		versions = append(versions, version)
	}
	slices.Sort(versions)
	result := make([]expansionPerformance, 0, len(versions))
	for _, version := range versions {
		g := groups[version]
		g.Measured = len(g.moves)
		if g.Measured > 0 {
			g.HitRate = ptr(100 * float64(g.hits) / float64(g.Measured))
			g.Median = ptr(median(g.moves))
		}
		result = append(result, g.expansionPerformance)
	}
	return result, nil
}
