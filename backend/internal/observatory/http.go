package observatory

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"
)

// Snapshot is the versioned, read-only contract for server-rendered page loaders.
// Views bound the payload; raw SQL and write operations are never exposed over HTTP.
type Snapshot struct {
	Version  int                 `json:"version"`
	At       int64               `json:"at"`
	Demo     bool                `json:"demo"`
	Rows     []Observation       `json:"rows"`
	Outcomes map[string]*float64 `json:"outcomes"`
}

func readObservations(q Queryer, query string, args ...any) ([]Observation, error) {
	rows, e := q.Query(query, args...)
	if e != nil {
		return nil, e
	}
	defer rows.Close()
	out := []Observation{}
	for rows.Next() {
		var r Observation
		var raw string
		if e = rows.Scan(&r.Kind, &r.ID, &r.At, &raw); e != nil {
			return nil, e
		}
		if !json.Valid([]byte(raw)) {
			return nil, fmt.Errorf("invalid stored JSON for %s/%s", r.Kind, r.ID)
		}
		r.Value = json.RawMessage(raw)
		out = append(out, r)
	}
	return out, rows.Err()
}
func (s *Store) Snapshot(view, id string, now int64, demo bool) (Snapshot, error) {
	out := Snapshot{Version: 1, At: now, Demo: demo, Rows: []Observation{}, Outcomes: map[string]*float64{}}
	// One read transaction supplies a coherent page even during an hourly publication.
	tx, e := s.DB.Begin()
	if e != nil {
		return out, e
	}
	defer tx.Rollback()
	kinds := []string{"universe", "lease"}
	history := []string{}
	switch view {
	case "layout":
	case "markets":
		kinds = append(kinds, "quote", "bars", "project", "signal", "btc-expansion", "btc-rallies", "mood", "decision-gap")
		history = []string{"run"}
	case "health":
		kinds = append(kinds, "health")
		history = []string{"decision-gap"}
	case "coin":
		kinds = append(kinds, "quote", "bars", "project", "position", "price-ranges", "btc-rallies", "btc-expansion", "decision-gap")
		history = []string{"run", "signal", "story"}
	case "performance":
		history = []string{"signal"}
	case "rtm":
		kinds = append(kinds, "quote", "rtm-daily", "rtm-weekly", "rtm-caps")
	default:
		return out, fmt.Errorf("unknown view %q", view)
	}
	assets, e := latestValue[[]Asset](tx, "universe", "all", now)
	if e != nil {
		return out, e
	}
	assetIDs := make([]string, 0, len(assets))
	for _, asset := range assets {
		assetIDs = append(assetIDs, asset.ID)
	}
	if view == "coin" {
		assetIDs = []string{id}
	}
	if view == "rtm" {
		chosen := ""
		for _, asset := range assets {
			if asset.ID == id {
				chosen = id
				break
			}
		}
		if chosen == "" {
			for _, asset := range assets {
				if asset.ID == "XRP" {
					chosen = asset.ID
					break
				}
			}
		}
		if chosen == "" {
			for _, asset := range assets {
				if asset.ID != "BTC" {
					chosen = asset.ID
					break
				}
			}
		}
		if chosen == "" && len(assets) > 0 {
			chosen = assets[0].ID
		}
		assetIDs = nil
		if chosen != "" {
			assetIDs = []string{chosen}
		}
	}
	// Seek by the primary key rather than ranking all retained quote history.
	for _, kind := range kinds {
		ids := assetIDs
		switch kind {
		case "universe", "btc-expansion", "decision-gap", "rtm-caps":
			ids = []string{"all"}
		case "lease":
			ids = []string{"worker"}
		case "mood":
			ids = []string{"btc"}
		case "health":
			ids = []string{"Universe", "Quotes", "Live quotes", "RTM market caps", "RTM coin candles", "Candles", "Derivatives", "Project profiles", "Bitcoin mood", "CoinDesk", "Cointelegraph"}
		case "quote":
			ids = append([]string{}, assetIDs...)
			found := false
			for _, key := range ids {
				if key == "BTC" {
					found = true
				}
			}
			if !found && view != "rtm" {
				ids = append(ids, "BTC")
			}
		}
		for _, key := range ids {
			cutoff := now
			if kind == "signal" && view == "markets" {
				var latestRun int64
				err := tx.QueryRow("SELECT at FROM observation WHERE kind='run' AND id='all' AND at<=? AND json_extract(value,'$.issued')-at<? ORDER BY at DESC LIMIT 1", now, DecisionWindow).Scan(&latestRun)
				if err == sql.ErrNoRows {
					continue
				}
				if err != nil {
					return out, err
				}
				cutoff = latestRun
			}
			rows, err := readObservations(tx, "SELECT kind,id,at,value FROM observation WHERE kind=? AND id=? AND at<=? ORDER BY at DESC LIMIT 1", kind, key, cutoff)
			if err != nil {
				return out, err
			}
			out.Rows = append(out.Rows, rows...)
		}
	}
	for _, kind := range history {
		query := "SELECT kind,id,at,value FROM observation WHERE kind=? AND at BETWEEN ? AND ?"
		args := []any{kind, now - 7*Day, now}
		if view == "coin" && kind == "signal" {
			query += " AND id=?"
			args = append(args, id)
		}
		query += " ORDER BY at"
		if kind == "run" {
			query = "SELECT kind,id,at,value FROM observation WHERE kind='run' AND id='all' AND at<=? AND json_extract(value,'$.issued')-at<? ORDER BY at DESC LIMIT 1"
			args = []any{now, DecisionWindow}
		}
		rows, e := readObservations(tx, query, args...)
		if e != nil {
			return out, e
		}
		out.Rows = append(out.Rows, rows...)
	}
	if view == "coin" || view == "performance" {
		for _, r := range out.Rows {
			if r.Kind != "signal" {
				continue
			}
			var signal Signal
			if e = json.Unmarshal(r.Value, &signal); e != nil {
				return out, e
			}
			v, e := Outcome(tx, signal, now)
			if e != nil {
				return out, e
			}
			out.Outcomes[fmt.Sprintf("%s:%d", r.ID, r.At)] = v
		}
	}
	return out, tx.Commit()
}
func NewHandler(store *Store, demo bool, logger *slog.Logger) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		if e := store.DB.PingContext(r.Context()); e != nil {
			http.Error(w, "storage unavailable", http.StatusServiceUnavailable)
			return
		}
		writeJSON(w, map[string]any{"ok": true, "service": "observatory-go", "demo": demo})
	})
	mux.HandleFunc("GET /v1/snapshot", func(w http.ResponseWriter, r *http.Request) {
		view := r.URL.Query().Get("view")
		id := r.URL.Query().Get("id")
		switch view {
		case "layout", "markets", "health", "performance":
		case "rtm":
			if id != "" && (!symbolPattern.MatchString(id) || len(id) > 32) {
				http.Error(w, "invalid coin id", 400)
				return
			}
		case "coin":
			if !symbolPattern.MatchString(id) || len(id) > 32 {
				http.Error(w, "invalid coin id", 400)
				return
			}
		default:
			http.Error(w, "invalid view", 400)
			return
		}
		at := nowMillis()
		if raw := r.URL.Query().Get("at"); raw != "" {
			requested, err := strconv.ParseInt(raw, 10, 64)
			if err != nil || requested <= 0 || requested > at {
				http.Error(w, "invalid snapshot time", 400)
				return
			}
			at = requested
		}
		snapshot, e := store.Snapshot(view, id, at, demo)
		if e != nil {
			logger.Error("read snapshot", "view", view, "error", e)
			http.Error(w, "snapshot unavailable", 503)
			return
		}
		writeJSON(w, snapshot)
	})
	return mux
}
func writeJSON(w http.ResponseWriter, v any) {
	body, e := json.Marshal(v)
	if e != nil {
		http.Error(w, "serialization failed", 500)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Write(body)
}
