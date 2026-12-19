import { decisionContext, marketProject, read, readExpansionStatus } from '../../api/read-model';
import type { BtcRallyStats } from '../../btc-rallies';
import { closedPriceChanges } from '../../coin-details';
import { decisionWasMissed, type Asset, type Bar, type Quote } from '../../domain';
import type { Issued } from '../../outcomes';

import type { MarketRow } from '../../../app/ui/market-board';
import { describeSentiment } from './sentiment';

export async function loadMarkets(now: number) {
  const data = await read('markets',
    (db) => {
      const assets = db.latest<Asset[]>('universe', 'all')?.value ?? [];
      const bitcoin = db.latest<Quote>('quote', 'BTC', now);
      const { run, missedAt } = decisionContext(db, now);
      const mood = db.latest('mood', 'btc');
      const sentiment = describeSentiment(mood?.value);
      return {
        rows: assets.map(({ id, pair }, index): MarketRow => {
          const latest = !missedAt && run ? db.latest<Issued>('signal', id, run)?.value : undefined;
          const signal =
            latest && !decisionWasMissed(latest.cutoff, latest.issued) ? latest : undefined;
          const quote = db.latest<Quote>('quote', id, now);
          const state = missedAt
            ? 'MISSED'
            : signal
              ? signal.expires <= now
                ? 'EXPIRED'
                : signal.direction
              : 'PENDING';
          return {
            id,
            rank: index + 1,
            quote,
            changes: closedPriceChanges(db.latest<Bar[]>('bars', id, now)?.value),
            logo: marketProject(db, id, pair, now)?.logo,
            state,
            reason: state === 'INSUFFICIENT DATA' ? signal?.reasons[0] : undefined,
            points: signal?.points,
            coverage: signal?.coverage,
          };
        }),
        bitcoin,
        expansion: readExpansionStatus(db, now, missedAt),
        rallies: assets.flatMap(({ id, turnover }) => {
          const stats =
            id === 'BTC' ? null : db.latest<BtcRallyStats | null>('btc-rallies', id, now)?.value;
          return stats ? [{ id, turnover, stats }] : [];
        }),
        run,
        missedAt,
        mood: mood && sentiment ? { ...sentiment, at: mood.at } : undefined,
        heartbeat: db.latest('lease', 'worker')?.at,
      };
    },
    {
      rows: [],
      bitcoin: undefined,
      expansion: { state: 'PENDING' },
      rallies: [],
      run: undefined,
      missedAt: undefined,
      mood: undefined,
      heartbeat: undefined,
    },
    undefined,
    now,
  );
  const bullish = data.rows.filter(({ state }) => state === 'BULLISH').length;
  const bearish = data.rows.filter(({ state }) => state === 'BEARISH').length;
  const collecting = Boolean(data.heartbeat && now - data.heartbeat < 30_000);

  return { data, bullish, bearish, collecting };
}
