/** Version 1 of the Go read API. Timestamps are Unix milliseconds. */
export type SnapshotView = 'layout' | 'markets' | 'coin' | 'health' | 'performance' | 'rtm';
export interface Observation {
  kind: string;
  id: string;
  at: number;
  value: unknown;
}
export interface Snapshot {
  version: 1;
  at: number;
  demo: boolean;
  rows: Observation[];
  outcomes: Record<string, number | null>;
}
export interface DecisionGap {
  firstCutoff: number;
  count: number;
}
