package observatory

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/gorilla/websocket"
	"net/http"
	"sync"
	"time"
)

type QuoteFrame struct {
	At     int64                   `json:"at"`
	Status string                  `json:"status"`
	Quotes map[string]Timed[Quote] `json:"quotes"`
}
type QuoteRelay struct {
	mu      sync.RWMutex
	quotes  map[string]Timed[Quote]
	status  string
	webPort string
}

func NewQuoteRelay(webPort string) *QuoteRelay {
	return &QuoteRelay{quotes: map[string]Timed[Quote]{}, status: "connecting", webPort: webPort}
}
func (r *QuoteRelay) Observe(id string, q Quote, at int64) {
	if Spread(q) == nil {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if old, ok := r.quotes[id]; ok && old.At > at {
		return
	}
	r.quotes[id] = Timed[Quote]{at, q}
}
func (r *QuoteRelay) Status(status string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.status = status
	if status != "live" {
		r.quotes = map[string]Timed[Quote]{}
	}
}
func (r *QuoteRelay) frame() QuoteFrame {
	r.mu.RLock()
	defer r.mu.RUnlock()
	q := map[string]Timed[Quote]{}
	for k, v := range r.quotes {
		q[k] = v
	}
	return QuoteFrame{nowMillis(), r.status, q}
}
func (r *QuoteRelay) Handler(ctx context.Context) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /quotes", func(w http.ResponseWriter, req *http.Request) {
		upgrader := websocket.Upgrader{CheckOrigin: func(req *http.Request) bool {
			o := req.Header.Get("Origin")
			return o == "" || o == "http://127.0.0.1:"+r.webPort || o == "http://localhost:"+r.webPort
		}}
		conn, e := upgrader.Upgrade(w, req, nil)
		if e != nil {
			return
		}
		defer conn.Close()
		conn.SetReadLimit(1024)
		done := make(chan struct{})
		go func() {
			defer close(done)
			if _, _, err := conn.ReadMessage(); err == nil {
				conn.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.ClosePolicyViolation, "Read-only price stream"), time.Now().Add(time.Second))
			}
			conn.Close()
		}()
		ticker := time.NewTicker(250 * time.Millisecond)
		defer ticker.Stop()
		for {
			conn.SetWriteDeadline(time.Now().Add(2 * time.Second))
			if e = conn.WriteJSON(r.frame()); e != nil {
				return
			}
			select {
			case <-ctx.Done():
				return
			case <-done:
				return
			case <-ticker.C:
			}
		}
	})
	return mux
}
func ParseTicker(raw []byte) map[string]Quote {
	var msg struct {
		Channel string `json:"channel"`
		Type    string `json:"type"`
		Data    []struct {
			Symbol string   `json:"symbol"`
			Bid    *float64 `json:"bid"`
			Ask    *float64 `json:"ask"`
		} `json:"data"`
	}
	out := map[string]Quote{}
	if json.Unmarshal(raw, &msg) != nil || msg.Channel != "ticker" || (msg.Type != "snapshot" && msg.Type != "update") {
		return out
	}
	for _, v := range msg.Data {
		if v.Bid == nil || v.Ask == nil || len(v.Symbol) < 5 || v.Symbol[len(v.Symbol)-4:] != "/USD" {
			continue
		}
		id := v.Symbol[:len(v.Symbol)-4]
		q := Quote{*v.Bid, *v.Ask}
		if symbolPattern.MatchString(id) && Spread(q) != nil {
			out[id] = q
		}
	}
	return out
}
func StreamQuotes(ctx context.Context, relay *QuoteRelay, assets func() ([]Asset, error), health func(error)) {
	backoff := 5 * time.Second
	for ctx.Err() == nil {
		relay.Status("connecting")
		err := streamSession(ctx, relay, assets, health)
		if ctx.Err() != nil {
			return
		}
		relay.Status("offline")
		health(err)
		if wait(ctx, backoff) != nil {
			return
		}
		if backoff < time.Minute {
			backoff *= 2
			if backoff > time.Minute {
				backoff = time.Minute
			}
		}
	}
}
func streamSession(ctx context.Context, relay *QuoteRelay, assets func() ([]Asset, error), health func(error)) error {
	dialer := websocket.Dialer{HandshakeTimeout: 10 * time.Second}
	conn, _, e := dialer.DialContext(ctx, "wss://ws.kraken.com/v2", nil)
	if e != nil {
		return e
	}
	defer conn.Close()
	conn.SetReadLimit(256 * 1024)
	done := make(chan struct{})
	defer close(done)
	go func() {
		select {
		case <-ctx.Done():
			conn.Close()
		case <-done:
		}
	}()
	rows, e := assets()
	if e != nil {
		return e
	}
	allowed := map[string]bool{"BTC": true}
	symbols := []string{"BTC/USD"}
	for _, a := range rows {
		if !allowed[a.ID] {
			allowed[a.ID] = true
			symbols = append(symbols, a.ID+"/USD")
		}
	}
	conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
	if e = conn.WriteJSON(map[string]any{"method": "subscribe", "params": map[string]any{"channel": "ticker", "symbol": symbols, "event_trigger": "bbo", "snapshot": true}}); e != nil {
		return e
	}
	received := false
	lastTicker := time.Now()
	refresh := time.Now().Add(time.Minute)
	for {
		conn.SetReadDeadline(lastTicker.Add(30 * time.Second))
		_, body, e := conn.ReadMessage()
		if e != nil {
			return e
		}
		quotes := ParseTicker(body)
		for id, q := range quotes {
			if allowed[id] {
				lastTicker = time.Now()
				if !received {
					health(nil)
					received = true
				}
				relay.Status("live")
				relay.Observe(id, q, nowMillis())
			}
		}
		if time.Now().After(refresh) {
			current, e := assets()
			if e != nil {
				return e
			}
			next := map[string]bool{"BTC": true}
			for _, a := range current {
				next[a.ID] = true
			}
			if len(next) != len(allowed) {
				return errors.New("quote universe changed")
			}
			for id := range next {
				if !allowed[id] {
					return fmt.Errorf("quote universe added %s", id)
				}
			}
			refresh = time.Now().Add(time.Minute)
		}
	}
}
