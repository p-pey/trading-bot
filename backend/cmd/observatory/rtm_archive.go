package main

import (
	"context"
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"observatory/internal/observatory"
	"os"
	"strconv"
)

func readKrakenDaily(input io.Reader, now int64) ([]observatory.DailyPrice, error) {
	reader := csv.NewReader(input)
	reader.FieldsPerRecord = 7
	bars := []observatory.DailyPrice{}
	var previous int64
	for line := 1; ; line++ {
		row, err := reader.Read()
		if errors.Is(err, io.EOF) {
			return bars, nil
		}
		if err != nil {
			return nil, err
		}
		seconds, err := strconv.ParseInt(row[0], 10, 64)
		if err != nil || seconds <= 0 || seconds > 1e11 {
			return nil, fmt.Errorf("invalid epoch seconds on candle row %d", line)
		}
		at := seconds * 1000
		if at%observatory.Day != 0 || at <= previous {
			return nil, fmt.Errorf("expected increasing UTC daily timestamps on candle row %d", line)
		}
		previous = at
		if at+observatory.Day > now {
			return bars, nil
		}
		var values [5]float64
		for i := range values {
			value, err := strconv.ParseFloat(row[i+1], 64)
			if err != nil || !(value > 0) || math.IsInf(value, 0) {
				return nil, fmt.Errorf("invalid OHLCV on candle row %d", line)
			}
			values[i] = value
		}
		open, high, low, close, volume := values[0], values[1], values[2], values[3], values[4]
		if low > min(open, close) || high < max(open, close) {
			return nil, fmt.Errorf("invalid OHLC range on candle row %d", line)
		}
		bars = append(bars, observatory.DailyPrice{
			At: at + observatory.Day, Open: &open, High: &high, Low: &low, Close: close, Volume: &volume,
		})
	}
}

func writeKrakenRtm(ctx context.Context, candlesPath, tradesPath string, now int64) error {
	file, err := os.Open(candlesPath)
	if err != nil {
		return err
	}
	defer file.Close()
	candles, err := readKrakenDaily(file, now)
	if err != nil {
		return err
	}
	output := struct {
		Candles  []observatory.DailyPrice       `json:"candles"`
		Profiles []observatory.RtmVolumeProfile `json:"profiles,omitempty"`
	}{Candles: candles}
	if tradesPath != "" {
		trades, err := os.Open(tradesPath)
		if err != nil {
			return err
		}
		defer trades.Close()
		profiles, err := observatory.CompileRtmProfiles(ctx, trades, candles)
		if err != nil {
			return err
		}
		output.Profiles = profiles
	}
	return json.NewEncoder(os.Stdout).Encode(output)
}
