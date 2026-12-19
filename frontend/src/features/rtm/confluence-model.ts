import { DAY } from '../../rtm-types.ts';
import {
  confluenceFeatureVersion,
  confluenceHistoryDays,
  confluenceMinimumWindows,
  confluenceSequenceFeatures,
  confluenceZoneFeatures,
  type ConfluenceInput,
} from './confluence-data.ts';

const channels = 16;
const hiddenSize = 24;
const dilations = [1, 2, 4, 8];
type DenseLayer = { weights: number[][]; bias: number[] };
type ConvolutionLayer = { weights: number[][][]; bias: number[] };

export interface ConfluenceOutcomeMetric {
  dates: number;
  positiveDates: number;
  negativeDates: number;
  brier: number;
  calibrationError: number;
}
export interface ConfluenceEvaluationMetrics {
  alignment: ConfluenceOutcomeMetric;
  coinTargetGivenAlignment: ConfluenceOutcomeMetric;
  joint: ConfluenceOutcomeMetric;
}
export interface ConfluenceTestMetrics {
  baseRate: ConfluenceEvaluationMetrics;
  linear: ConfluenceEvaluationMetrics;
  network: ConfluenceEvaluationMetrics;
  periods: Array<{
    baseRate: ConfluenceEvaluationMetrics;
    linear: ConfluenceEvaluationMetrics;
    network: ConfluenceEvaluationMetrics;
  }>;
}

interface ConfluenceModel {
  coin: string;
  pair: string;
  marketSource: 'TradingView CSV';
  testDates: number;
  testThrough: number;
  sequenceMean: number[];
  sequenceScale: number[];
  zoneMean: number[];
  zoneScale: number[];
  convolutions: ConvolutionLayer[];
  hidden: DenseLayer;
  heads: DenseLayer;
  calibrationBias: number[];
  testMetrics: ConfluenceTestMetrics;
}

export interface ConfluencePrediction {
  alignment: number;
  coinTargetGivenAlignment: number;
  joint: number;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

function vector(value: unknown, length: number, positive = false): value is number[] {
  return Array.isArray(value) && value.length === length && value.every((entry) =>
    typeof entry === 'number' && Number.isFinite(entry) && Math.abs(entry) <= 100 && (!positive || entry > 0),
  );
}

function denseLayer(value: unknown, inputs: number, outputs: number): DenseLayer | undefined {
  const raw = record(value);
  if (!raw || !vector(raw.bias, outputs) || !Array.isArray(raw.weights) || raw.weights.length !== outputs) return;
  const weights: unknown[] = raw.weights;
  if (weights.every((row) => vector(row, inputs))) return { weights: weights as number[][], bias: raw.bias };
}

function convolutionLayer(value: unknown, inputs: number): ConvolutionLayer | undefined {
  const raw = record(value);
  if (!raw || !vector(raw.bias, channels) || !Array.isArray(raw.weights) || raw.weights.length !== channels) return;
  const weights: unknown[] = raw.weights;
  if (weights.every((row) => Array.isArray(row) && row.length === inputs && row.every((kernel) => vector(kernel, 3)))) {
    return { weights: weights as number[][][], bias: raw.bias };
  }
}

const outcomes = ['alignment', 'coinTargetGivenAlignment', 'joint'] as const;

function evaluationMetrics(value: unknown): ConfluenceEvaluationMetrics | undefined {
  const raw = record(value);
  if (!raw) return;
  const out = {} as ConfluenceEvaluationMetrics;
  for (const key of outcomes) {
    const row = record(raw[key]);
    if (!row || typeof row.dates !== 'number' || !Number.isSafeInteger(row.dates) || row.dates < 8 ||
      typeof row.positiveDates !== 'number' || !Number.isSafeInteger(row.positiveDates) || row.positiveDates < 8 ||
      typeof row.negativeDates !== 'number' || !Number.isSafeInteger(row.negativeDates) || row.negativeDates < 8 ||
      typeof row.brier !== 'number' || !Number.isFinite(row.brier) || row.brier < 0 || row.brier > 1 ||
      typeof row.calibrationError !== 'number' || !Number.isFinite(row.calibrationError) ||
      row.calibrationError < 0 || row.calibrationError > 1) return;
    out[key] = {
      dates: row.dates,
      positiveDates: row.positiveDates,
      negativeDates: row.negativeDates,
      brier: row.brier,
      calibrationError: row.calibrationError,
    };
  }
  return out;
}

function validMetrics(value: unknown): ConfluenceTestMetrics | undefined {
  const raw = record(value);
  if (!raw || !Array.isArray(raw.periods) || raw.periods.length !== 2) return;
  const baseRate = evaluationMetrics(raw.baseRate);
  const linear = evaluationMetrics(raw.linear);
  const network = evaluationMetrics(raw.network);
  const periods = raw.periods.map((period) => {
    const metrics = record(period);
    if (!metrics) return;
    const base = evaluationMetrics(metrics.baseRate);
    const line = evaluationMetrics(metrics.linear);
    const cnn = evaluationMetrics(metrics.network);
    return base && line && cnn ? { baseRate: base, linear: line, network: cnn } : undefined;
  });
  if (!baseRate || !linear || !network || !periods.every((period) => period !== undefined)) return;
  const passes = (actual: ConfluenceEvaluationMetrics, base: ConfluenceEvaluationMetrics, line: ConfluenceEvaluationMetrics) =>
    outcomes.every((key) => actual[key].brier < base[key].brier && actual[key].brier < line[key].brier &&
      actual[key].calibrationError <= 0.15);
  if (!passes(network, baseRate, linear) || !periods.every((period) =>
    passes(period.network, period.baseRate, period.linear))) return;
  return { baseRate, linear, network, periods: periods as ConfluenceTestMetrics['periods'] };
}

export function parseConfluenceModel(value: unknown): ConfluenceModel | undefined {
  const raw = record(value);
  if (!raw || raw.version !== 1 || raw.featureVersion !== confluenceFeatureVersion ||
    raw.marketSource !== 'TradingView CSV') return;
  const { coin, pair, testDates, testThrough, calibrationBias } = raw;
  if (typeof coin !== 'string' || !/^[A-Z0-9]{1,32}$/.test(coin) ||
    typeof pair !== 'string' || !/^[A-Z0-9]{1,32}$/.test(pair) ||
    typeof testDates !== 'number' || !Number.isSafeInteger(testDates) ||
    testDates < Math.floor(confluenceMinimumWindows * 0.12) ||
    typeof testThrough !== 'number' || !Number.isSafeInteger(testThrough) || testThrough <= 0 ||
    testThrough % DAY || !vector(calibrationBias, 2) ||
    !vector(raw.sequenceMean, confluenceSequenceFeatures) ||
    !vector(raw.sequenceScale, confluenceSequenceFeatures, true) ||
    !vector(raw.zoneMean, confluenceZoneFeatures) ||
    !vector(raw.zoneScale, confluenceZoneFeatures, true) ||
    !Array.isArray(raw.convolutions) || raw.convolutions.length !== dilations.length) return;
  const convolutions = raw.convolutions.map((layer, index) =>
    convolutionLayer(layer, index === 0 ? confluenceSequenceFeatures : channels),
  );
  const hidden = denseLayer(raw.hidden, 2 * channels + confluenceZoneFeatures, hiddenSize);
  const heads = denseLayer(raw.heads, hiddenSize, 2);
  const testMetrics = validMetrics(raw.testMetrics);
  if (!convolutions.every((layer) => layer !== undefined) || !hidden || !heads || !testMetrics) return;
  return {
    coin,
    pair,
    marketSource: 'TradingView CSV',
    testDates,
    testThrough,
    sequenceMean: raw.sequenceMean,
    sequenceScale: raw.sequenceScale,
    zoneMean: raw.zoneMean,
    zoneScale: raw.zoneScale,
    convolutions: convolutions as ConvolutionLayer[],
    hidden,
    heads,
    calibrationBias,
    testMetrics,
  };
}

function standardize(values: number[], mean: number[], scale: number[]) {
  return values.map((value, index) => Math.max(-10, Math.min(10, (value - mean[index]) / scale[index])));
}

function dense(layer: DenseLayer, input: number[]) {
  return layer.weights.map((row, index) => row.reduce((sum, weight, column) =>
    sum + weight * input[column], layer.bias[index]));
}

const sigmoid = (value: number) => 1 / (1 + Math.exp(-value));

export function predictConfluence(model: ConfluenceModel, input: ConfluenceInput): ConfluencePrediction | undefined {
  if (input.sequence.length !== confluenceHistoryDays || input.sequence.some((row) =>
    !vector(row, confluenceSequenceFeatures)) || !vector(input.zones, confluenceZoneFeatures)) return;
  let signal = input.sequence.map((row) => standardize(row, model.sequenceMean, model.sequenceScale));
  for (const [layerIndex, layer] of model.convolutions.entries()) {
    const dilation = dilations[layerIndex];
    const previous = signal;
    signal = previous.map((_, time) => layer.weights.map((kernels, output) => {
      let activation = layer.bias[output];
      for (const [channel, kernel] of kernels.entries()) {
        for (const [tap, weight] of kernel.entries()) {
          const index = time - (2 - tap) * dilation;
          if (index >= 0) activation += previous[index][channel] * weight;
        }
      }
      return Math.max(0, activation);
    }));
  }
  const last = signal.at(-1)!;
  const average = last.map((_, channel) =>
    signal.reduce((sum, row) => sum + row[channel], 0) / confluenceHistoryDays,
  );
  const normalizedZones = standardize(input.zones, model.zoneMean, model.zoneScale);
  const hidden = dense(model.hidden, [...last, ...average, ...normalizedZones]).map((value) => Math.max(0, value));
  const logits = dense(model.heads, hidden);
  const alignment = sigmoid(logits[0] + model.calibrationBias[0]);
  const coinTargetGivenAlignment = sigmoid(logits[1] + model.calibrationBias[1]);
  return { alignment, coinTargetGivenAlignment, joint: alignment * coinTargetGivenAlignment };
}
