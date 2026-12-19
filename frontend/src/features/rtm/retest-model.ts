import { DAY } from '../../rtm-types.ts';
import {
  candleFeatures, minimumRetestWindows, retestFeatureVersion, retestHistory, zoneFeatures, type RetestInput,
} from './retest-data.ts';

const channels = 12;
const dilations = [1, 2, 4, 8];

interface Layer<T> {
  weights: T[];
  bias: number[];
}

interface RetestModel {
  coin: string;
  pair: string;
  withProfile: boolean;
  rankValidated: boolean;
  testDates: number;
  testThrough: number;
  convolutions: Layer<number[][]>[];
  hidden: Layer<number[]>;
  heads: Layer<number[]>;
  calibrationBias: number[];
}

export interface RetestPrediction {
  touch: number;
  reactionGivenTouch: number;
  joint: number;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

function vector(value: unknown, length: number): value is number[] {
  return Array.isArray(value) && value.length === length && value.every(
    (entry) => typeof entry === 'number' && Number.isFinite(entry) && Math.abs(entry) <= 100,
  );
}

function layer<T>(value: unknown, outputs: number, valid: (row: unknown) => row is T): Layer<T> | undefined {
  const raw = record(value);
  if (!raw || !vector(raw.bias, outputs) || !Array.isArray(raw.weights) || raw.weights.length !== outputs) return;
  const weights: unknown[] = raw.weights;
  if (weights.every(valid)) return { weights, bias: raw.bias };
}

export function parseRetestModel(value: unknown): RetestModel | undefined {
  const raw = record(value);
  if (!raw || raw.version !== 1 || raw.featureVersion !== retestFeatureVersion) return;
  const { coin, pair, withProfile, rankValidated, testDates, testThrough, calibrationBias } = raw;
  if (typeof coin !== 'string' || !/^[A-Z0-9]{1,32}$/.test(coin) ||
    typeof pair !== 'string' || !/^[A-Z0-9]{1,32}$/.test(pair) ||
    typeof withProfile !== 'boolean' || typeof rankValidated !== 'boolean' ||
    typeof testDates !== 'number' || !Number.isSafeInteger(testDates) || testDates < Math.ceil(minimumRetestWindows * 0.15) ||
    typeof testThrough !== 'number' || !Number.isSafeInteger(testThrough) || testThrough <= 0 ||
    testThrough % DAY || !vector(calibrationBias, 2) ||
    !Array.isArray(raw.convolutions) || raw.convolutions.length !== dilations.length) return;
  const convolutions = raw.convolutions.map((item, index) => {
    const inputs = index === 0 ? candleFeatures : channels;
    return layer(item, channels, (row): row is number[][] =>
      Array.isArray(row) && row.length === inputs && row.every((kernel) => vector(kernel, 3)),
    );
  });
  const hidden = layer(raw.hidden, channels, (row): row is number[] => vector(row, 2 * channels + zoneFeatures));
  const heads = layer(raw.heads, 2, (row): row is number[] => vector(row, channels));
  if (!convolutions.every((item) => item !== undefined) || !hidden || !heads) return;
  return { coin, pair, withProfile, rankValidated, testDates, testThrough, convolutions, hidden, heads, calibrationBias };
}

function dense(layer: Layer<number[]>, input: number[]) {
  return layer.weights.map((row, i) => row.reduce((sum, weight, j) => sum + weight * input[j], layer.bias[i]));
}

const sigmoid = (value: number) => 1 / (1 + Math.exp(-value));

export function predictRetest(model: RetestModel, input: RetestInput): RetestPrediction {
  let signal = input.candles;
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
  const last = signal[retestHistory - 1];
  const average = last.map((_, channel) => signal.reduce((sum, row) => sum + row[channel], 0) / retestHistory);
  const hidden = dense(model.hidden, [...last, ...average, ...input.zone]).map((value) => Math.max(0, value));
  const logits = dense(model.heads, hidden);
  const touch = sigmoid(logits[0] + model.calibrationBias[0]);
  const reactionGivenTouch = sigmoid(logits[1] + model.calibrationBias[1]);
  return { touch, reactionGivenTouch, joint: touch * reactionGivenTouch };
}
