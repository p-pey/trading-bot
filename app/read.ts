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
