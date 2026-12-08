import { existsSync } from 'node:fs';
import { Store, dbPath } from '../src/storage';
export function read<T>(fn: (db: Store) => T, fallback: T): T {
  if (!existsSync(dbPath())) return fallback;
  const db = new Store(true);
  try {
    return fn(db);
  } finally {
    db.db.close();
  }
}
export const utc = (t?: number) =>
  t ? new Date(t).toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : 'Awaiting data';
export const num = (v?: number | null, digits = 2) =>
  v == null ? '—' : v.toLocaleString('en-US', { maximumFractionDigits: digits });
