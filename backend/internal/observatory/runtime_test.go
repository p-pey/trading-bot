package observatory

import (
	"context"
	"io"
	"log/slog"
	"net"
	"net/http"
	"path/filepath"
	"testing"
	"time"
)

func availablePort(t *testing.T) string {
	t.Helper()
	listener, e := net.Listen("tcp", "127.0.0.1:0")
	must(t, e)
	_, port, e := net.SplitHostPort(listener.Addr().String())
	must(t, e)
	listener.Close()
	return port
}
func TestDemoRuntimeStopsCollectorsAndReleasesLease(t *testing.T) {
	config := Config{DBPath: filepath.Join(t.TempDir(), "demo.sqlite"), APIPort: availablePort(t), QuotePort: availablePort(t), WebPort: "3000", Demo: true}
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan error, 1)
	go func() { done <- Run(ctx, config, logger) }()
	client := &http.Client{Timeout: time.Second}
	ready := false
	for i := 0; i < 100; i++ {
		res, e := client.Get("http://127.0.0.1:" + config.APIPort + "/healthz")
		if e == nil {
			res.Body.Close()
			if res.StatusCode == 200 {
				ready = true
				break
			}
		}
		time.Sleep(10 * time.Millisecond)
	}
	if !ready {
		t.Fatal("runtime failed to start")
	}
	time.Sleep(50 * time.Millisecond)
	cancel()
	select {
	case e := <-done:
		must(t, e)
	case <-time.After(5 * time.Second):
		t.Fatal("runtime leaked work after cancellation")
	}
	store, e := OpenStore(config.DBPath)
	must(t, e)
	defer store.DB.Close()
	lease, e := Latest[string](store.DB, "lease", "worker", nowMillis())
	must(t, e)
	if lease != nil {
		t.Fatal("shutdown retained lease")
	}
}
