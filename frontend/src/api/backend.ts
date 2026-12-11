import 'server-only';
import { cache } from 'react';
import type { Snapshot, SnapshotView } from './contracts';

/** Server-only access: browsers never receive the backend address or access SQLite. */
export const fetchSnapshot = cache(async (view: SnapshotView, id?: string, at?: number): Promise<Snapshot> => {
  const base = process.env.BACKEND_URL ?? `http://127.0.0.1:${process.env.API_PORT ?? Number(process.env.PORT ?? 3000) + 2}`;
  const url = new URL('/v1/snapshot', base);
  url.searchParams.set('view', view);
  if (id) url.searchParams.set('id', id);
  if (at !== undefined) url.searchParams.set('at', String(at));
  const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error(`Go backend returned HTTP ${response.status}`);
  const body: unknown = await response.json();
  if (!body || typeof body !== 'object') throw new Error('Invalid backend snapshot');
  const snapshot = body as Partial<Snapshot>;
  if (snapshot.version !== 1 || typeof snapshot.at !== 'number' || typeof snapshot.demo !== 'boolean' || !Array.isArray(snapshot.rows) || !snapshot.outcomes || typeof snapshot.outcomes !== 'object')
    throw new Error('Unsupported backend snapshot');
  for (const row of snapshot.rows) {
    if (!row || typeof row.kind !== 'string' || typeof row.id !== 'string' || !Number.isSafeInteger(row.at) || !('value' in row))
      throw new Error('Invalid backend observation');
  }
  return snapshot as Snapshot;
});
