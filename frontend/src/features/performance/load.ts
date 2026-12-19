import { readExpansionPerformance, type ExpansionPerformance } from '../../api/contracts';
import { read } from '../../api/read-model';
import { HOUR } from '../../domain';
import { type Issued } from '../../outcomes';

export async function loadPerformance(now: number) {
  return read('performance', (db) => {
    const stats = new Map<string, number[]>();
    const add = (k: string, v: number) => {
      const a = stats.get(k) ?? [];
      a.push(v);
      stats.set(k, a);
    };
    for (const { value: s } of db.all<Issued>('signal', now - 7 * 24 * HOUR, now)) {
      if (!['BULLISH', 'BEARISH'].includes(s.direction)) continue;
      const change = db.outcome(s.id, s.cutoff);
      if (change === null) continue;
      const sign = s.direction === 'BULLISH' ? 1 : -1;
      add(s.direction, sign * change);
      add('Always bullish', change);
      add('Technical direction', Math.sign(s.components.technical ?? 0) * change);
    }
    const groups = [...stats].map(([label, a]) => {
      a.sort((x, y) => x - y);
      return {
        label,
        count: a.length,
        hit: (100 * a.filter((x) => x > 0).length) / a.length,
        median: (a[Math.floor((a.length - 1) / 2)] + a[Math.floor(a.length / 2)]) / 2,
      };
    });
    const expansion: ExpansionPerformance[] = [];
    for (const { value } of db.all('btc-expansion-performance')) {
      const summary = readExpansionPerformance(value);
      if (summary) expansion.push(summary);
    }
    return { groups, expansion };
  }, { groups: [], expansion: [] }, undefined, now);
}
