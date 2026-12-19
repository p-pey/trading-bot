package main

import (
	"cmp"
	"context"
	"encoding/json"
	"flag"
	"log/slog"
	"observatory/internal/observatory"
	"os"
	"os/signal"
	"slices"
	"syscall"
	"time"
)

func main() {
	probe := flag.Bool("probe", false, "check public market providers and exit")
	rtmIndices := flag.String("rtm-indices", "", "read TradingView daily exports and write the closed index history as JSON")
	rtmCoin := flag.String("rtm-coin-csv", "", "write closed daily coin candles from a TradingView export as JSON")
	rtmKraken := flag.String("rtm-kraken-daily", "", "write closed daily candles from a Kraken 1440-minute OHLCVT archive")
	rtmTrades := flag.String("rtm-trade-csv", "", "include profiles compiled from the matching Kraken trade CSV")
	flag.Parse()
	logger := slog.New(slog.NewTextHandler(os.Stderr, nil))
	if *rtmKraken != "" {
		ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
		defer cancel()
		if err := writeKrakenRtm(ctx, *rtmKraken, *rtmTrades, time.Now().UnixMilli()); err != nil {
			logger.Error("load Kraken RTM archive", "error", err)
			os.Exit(1)
		}
		return
	}
	if *rtmCoin != "" {
		if err := writeClosedCoinCandles(*rtmCoin, time.Now().UnixMilli()); err != nil {
			logger.Error("load RTM coin candles", "error", err)
			os.Exit(1)
		}
		return
	}
	if *rtmIndices != "" {
		caps, err := observatory.ReadTradingViewCaps(*rtmIndices, time.Now().UnixMilli())
		if err == nil {
			err = json.NewEncoder(os.Stdout).Encode(caps)
		}
		if err != nil {
			logger.Error("load RTM indices", "error", err)
			os.Exit(1)
		}
		return
	}
	config, err := observatory.ConfigFromEnv()
	if err != nil {
		logger.Error("configuration", "error", err)
		os.Exit(1)
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if *probe {
		ctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
		defer cancel()
		err = observatory.Probe(ctx, config.IndexDir, logger)
	} else {
		err = observatory.Run(ctx, config, logger)
	}
	if err != nil {
		logger.Error("backend stopped", "error", err)
		os.Exit(1)
	}
}

func writeClosedCoinCandles(filename string, now int64) error {
	data, err := os.ReadFile(filename)
	if err != nil {
		return err
	}
	days, err := observatory.ParseDailyCSV(string(data), now)
	if err != nil {
		return err
	}
	bars := make([]observatory.DailyPrice, 0, len(days))
	for _, bar := range days {
		bars = append(bars, bar)
	}
	slices.SortFunc(bars, func(a, b observatory.DailyPrice) int { return cmp.Compare(a.At, b.At) })
	return json.NewEncoder(os.Stdout).Encode(bars)
}
