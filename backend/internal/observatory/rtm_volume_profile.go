package observatory

import (
	"context"
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
)

const (
	profileDays        = 30
	profileBinLog      = 0.0025
	profileVolumeError = 0.001
)

type RtmVolumeProfile struct {
	StartAt        int64   `json:"startAt"`
	EndAt          int64   `json:"endAt"`
	PointOfControl float64 `json:"pointOfControl"`
	ValueLow       float64 `json:"valueLow"`
	ValueHigh      float64 `json:"valueHigh"`
	Volume         float64 `json:"volume"`
}

type rtmProfileHistory struct {
	Pair     string             `json:"pair"`
	Profiles []RtmVolumeProfile `json:"profiles"`
	FileTime int64              `json:"fileTime"`
	FileSize int64              `json:"fileSize"`
	CandleAt int64              `json:"candleAt"`
}

type tradeDay struct {
	bins  map[int]float64
	total float64
	low   float64
	high  float64
}

func readProfileTrades(ctx context.Context, input io.Reader, first, last int64) (map[int64]*tradeDay, error) {
	reader := csv.NewReader(input)
	reader.FieldsPerRecord = -1
	days := map[int64]*tradeDay{}
	var previous float64
	for line := 1; ; line++ {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		row, err := reader.Read()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, err
		}
		if len(row) != 3 && len(row) != 7 {
			return nil, fmt.Errorf("trade CSV row %d has an unsupported layout", line)
		}
		if line == 1 && strings.TrimPrefix(row[0], "\uFEFF") == "timestamp" {
			continue
		}
		timestamp, err := strconv.ParseFloat(row[0], 64)
		if err != nil || !positive(timestamp) || timestamp < previous || timestamp > 1e11 {
			return nil, fmt.Errorf("invalid or out-of-order trade UTC timestamp on row %d", line)
		}
		previous = timestamp
		// Read the integral seconds separately so .999999999 stays in its own day.
		seconds, _, _ := strings.Cut(row[0], ".")
		epoch, err := strconv.ParseInt(seconds, 10, 64)
		if err != nil {
			return nil, fmt.Errorf("invalid trade UTC seconds on row %d", line)
		}
		end := (epoch*1000/Day + 1) * Day
		if end < first {
			continue
		}
		if end > last {
			break
		}
		price, pErr := strconv.ParseFloat(row[1], 64)
		volume, vErr := strconv.ParseFloat(row[2], 64)
		if pErr != nil || vErr != nil || !positive(price) || !positive(volume) {
			return nil, fmt.Errorf("invalid trade price or quantity on row %d", line)
		}
		day := days[end]
		if day == nil {
			day = &tradeDay{bins: map[int]float64{}, low: price, high: price}
			days[end] = day
		}
		bin := int(math.Floor(math.Log(price) / profileBinLog))
		day.bins[bin] += volume
		day.total += volume
		day.low = min(day.low, price)
		day.high = max(day.high, price)
	}
	return days, nil
}

func summarizeProfile(bins map[int]float64, end int64) RtmVolumeProfile {
	keys := make([]int, 0, len(bins))
	for bin := range bins {
		keys = append(keys, bin)
	}
	sort.Ints(keys)
	var total, peak float64
	var poc int
	for i, bin := range keys {
		volume := bins[bin]
		total += volume
		if volume > peak {
			poc, peak = i, volume
		}
	}
	low, high := poc, poc
	for included := peak; included < 0.7*total && (low > 0 || high+1 < len(keys)); {
		if high+1 == len(keys) || (low > 0 && bins[keys[low-1]] >= bins[keys[high+1]]) {
			low--
			included += bins[keys[low]]
		} else {
			high++
			included += bins[keys[high]]
		}
	}
	return RtmVolumeProfile{
		StartAt: end - profileDays*Day, EndAt: end,
		PointOfControl: math.Exp((float64(keys[poc]) + 0.5) * profileBinLog),
		ValueLow:       math.Exp(float64(keys[low]) * profileBinLog), ValueHigh: math.Exp(float64(keys[high]+1) * profileBinLog),
		Volume: total,
	}
}

func CompileRtmProfiles(ctx context.Context, input io.Reader, candles []DailyPrice) ([]RtmVolumeProfile, error) {
	out := []RtmVolumeProfile{}
	if len(candles) < profileDays {
		return out, nil
	}
	days, err := readProfileTrades(ctx, input, candles[0].At, candles[len(candles)-1].At)
	if err != nil {
		return nil, err
	}
	for i := profileDays - 1; i < len(candles); i++ {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		window := candles[i-profileDays+1 : i+1]
		end := window[len(window)-1].At
		bins := map[int]float64{}
		for offset, candle := range window {
			day := days[candle.At]
			if day == nil || candle.Volume == nil || *candle.Volume <= 0 ||
				candle.At != end-int64(profileDays-1-offset)*Day ||
				!finite(day.total) || math.Abs(day.total/(*candle.Volume)-1) > profileVolumeError ||
				candle.Low == nil || candle.High == nil || day.low != *candle.Low || day.high != *candle.High {
				bins = nil
				break
			}
			for bin, volume := range day.bins {
				bins[bin] += volume
			}
		}
		if len(bins) > 0 {
			profile := summarizeProfile(bins, end)
			if positive(profile.Volume) && positive(profile.ValueLow) && positive(profile.ValueHigh) {
				out = append(out, profile)
			}
		}
	}
	return out, nil
}

func (s *Scanner) RtmVolumeProfiles(ctx context.Context, dir string) error {
	now := s.now()
	assets, err := s.Assets(now)
	if err != nil {
		return err
	}
	var failures []error
	for _, asset := range assets {
		if err := s.importRtmVolumeProfile(ctx, dir, asset, now); err != nil {
			failures = append(failures, fmt.Errorf("%s: %w", asset.ID, err))
		}
		if ctx.Err() != nil {
			break
		}
	}
	return errors.Join(failures...)
}

func (s *Scanner) importRtmVolumeProfile(ctx context.Context, dir string, asset Asset, now int64) error {
	if !symbolPattern.MatchString(asset.ID) {
		return errors.New("invalid trade archive symbol")
	}
	path := filepath.Join(dir, asset.ID+"USD.csv")
	info, err := os.Stat(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() {
		return errors.New("trade archive must be a regular CSV file")
	}
	candles, err := Latest[[]DailyPrice](s.repo.Reader(), "rtm-daily", asset.ID, now)
	if err != nil || candles == nil {
		return err
	}
	old, err := Latest[rtmProfileHistory](s.repo.Reader(), "rtm-volume-profile", asset.ID, now)
	if err != nil {
		return err
	}
	history := rtmProfileHistory{Pair: asset.Pair, FileTime: info.ModTime().UnixMilli(), FileSize: info.Size(), CandleAt: candles.At}
	if old != nil && old.Value.Pair == history.Pair && old.Value.FileTime == history.FileTime &&
		old.Value.FileSize == history.FileSize && old.Value.CandleAt == history.CandleAt {
		return nil
	}
	file, err := os.Open(path)
	if err != nil {
		return err
	}
	defer file.Close()
	history.Profiles, err = CompileRtmProfiles(ctx, file, candles.Value)
	if err != nil {
		return err
	}
	final, err := file.Stat()
	if err != nil {
		return err
	}
	if final.Size() != info.Size() || !final.ModTime().Equal(info.ModTime()) {
		return errors.New("trade archive changed during import")
	}
	return Put(s.repo.Reader(), "rtm-volume-profile", asset.ID, s.now(), history)
}
