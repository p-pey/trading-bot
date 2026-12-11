import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Repository } from '../../src/ports.ts';
export const dbPath = () => resolve(process.env.SCANNER_DB || 'data/live.sqlite');
export class Store implements Repository {
  db: DatabaseSync;
  constructor(readOnly = false, path = dbPath()) {
    if (!readOnly) mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path, { readOnly });
    this.db.exec('PRAGMA busy_timeout=5000');
    if (!readOnly)
      this.db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS observation(kind TEXT,id TEXT,at INTEGER,value TEXT NOT NULL,PRIMARY KEY(kind,id,at)) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS observation_time ON observation(kind,at);
      PRAGMA user_version=1;`);
  }
  put<T>(kind: string, id: string, at: number, value: T) {
    this.db
      .prepare('INSERT OR IGNORE INTO observation VALUES(?,?,?,?)')
      .run(kind, id, at, JSON.stringify(value));
  }
  latest<T>(kind: string, id: string, end = Date.now()) {
    const r = this.db
      .prepare(
        'SELECT at,value FROM observation WHERE kind=? AND id=? AND at<=? ORDER BY at DESC LIMIT 1',
      )
      .get(kind, id, end);
    return r ? { at: Number(r.at), value: JSON.parse(String(r.value)) as T } : undefined;
  }
  history<T>(kind: string, id: string, start: number, end: number) {
    return this.db
      .prepare(
        'SELECT at,value FROM observation WHERE kind=? AND id=? AND at BETWEEN ? AND ? ORDER BY at',
      )
      .all(kind, id, start, end)
      .map((r) => ({ at: Number(r.at), value: JSON.parse(String(r.value)) as T }));
  }
  transaction<T>(job: () => T) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = job();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }
}
