import { HOUR, MIN, type Signal, type Quote } from './domain.ts';
import type { Repository } from './ports.ts';
export type Issued = Signal & { issued: number };
export function outcome(repo: Repository, id: string, s: Issued, now: number) {
  const target = s.issued + 4 * HOUR;
  if (now < target) return null;
  const mid = (at: number) => {
    const q = repo.latest<Quote>('quote', id, at);
    return q && at - q.at < 3 * MIN ? (q.value.bid + q.value.ask) / 2 : null;
  };
  const first = mid(s.issued),
    last = mid(target);
  return first && last ? 100 * (last / first - 1) : null;
}
