import { expansionStatus, type ExpansionRun } from '../btc-expansion';
import type { MarketProject } from '../coin-details';
import { HOUR, decisionWasMissed, matchingStories, type Story, type Timed } from '../domain';
import { fetchSnapshot } from './backend';
import { readPriceForecast, type Snapshot, type SnapshotView } from './contracts';

/** A request-scoped view of an atomic Go snapshot; it has no persistence or write methods. */
export class ReadModel {
  constructor(private readonly snapshot: Snapshot) { }
  get demo() {
    return this.snapshot.demo;
  }
  all<T>(kind: string, start = 0, end = this.snapshot.at): Timed<T>[] {
    return this.snapshot.rows
      .filter((r) => r.kind === kind && r.at >= start && r.at <= end)
      .sort((a, b) => a.at - b.at)
      .map((r) => ({ at: r.at, value: r.value as T }));
  }
  history<T>(kind: string, id: string, start: number, end: number): Timed<T>[] {
    return this.snapshot.rows
      .filter((r) => r.kind === kind && r.id === id && r.at >= start && r.at <= end)
      .sort((a, b) => a.at - b.at)
      .map((r) => ({ at: r.at, value: r.value as T }));
  }
  latest<T>(kind: string, id: string, end = this.snapshot.at): Timed<T> | undefined {
    return this.history<T>(kind, id, 0, end).at(-1);
  }
  outcome(id: string, cutoff: number): number | null {
    return this.snapshot.outcomes[`${id}:${cutoff}`] ?? null;
  }
  priceForecast(id: string) {
    return readPriceForecast(this.latest('price-forecast', id)?.value);
  }
}

export async function read<T>(view: SnapshotView, fn: (db: ReadModel) => T, fallback: T, id?: string, at?: number): Promise<T> {
  let snapshot: Snapshot;
  try {
    snapshot = await fetchSnapshot(view, id, at);
  } catch(error) {
    console.error(`Unable to load ${view} from the Go backend`, error instanceof Error ? error.message : error);
    return fallback;
  }
  return fn(new ReadModel(snapshot));
}

export function decisionContext(db: ReadModel, now: number) {
  let run = db.latest<{ issued: number; }>('run', 'all', now);
  while (run && decisionWasMissed(run.at, run.value.issued))
    run = db.latest<{ issued: number; }>('run', 'all', run.at - 1);
  const gap = db.latest('decision-gap', 'all', now);
  return { run: run?.at, missedAt: gap && gap.at > (run?.at ?? 0) ? gap.at : undefined };
}

export function coinNews(db: ReadModel, id: string, now: number, projectName?: string) {
  const start = now - 7 * 24 * HOUR;
  const stories = db.all<Story>('story', start, now).map(({ value }) => value).sort((a, b) => b.published - a.published);
  return matchingStories(stories, id, start, now, projectName).slice(0, 10);
}

export function marketProject(db: ReadModel, id: string, pair: string | undefined, now: number) {
  const project = db.latest<MarketProject>('project', id, now)?.value;
  return project && (!pair || pair === project.pair) ? project.profile : undefined;
}

export function readExpansionStatus(db: ReadModel, now: number, missedAt?: number) {
  const run = db.latest<ExpansionRun>('btc-expansion', 'all', now)?.value;
  return expansionStatus(run, missedAt, now);
}
