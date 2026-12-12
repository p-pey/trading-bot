import { coinNews, currentExpansionRun, decisionContext, marketProject, read } from '../../api/read-model';
import type { BtcRallyStats } from '../../btc-rallies';
import { closedPriceChanges, priceRanges, type PriceRanges } from '../../coin-details';
import {
  HOUR,
  decisionWasMissed,
  type Asset,
  type Bar,
  type Position,
  type Quote
} from '../../domain';
import { type Issued } from '../../outcomes';

export async function loadCoin(id: string, now: number) {
  const data = await read('coin', (db) => {
    const { missedAt } = decisionContext(db, now);
    const history = db
      .history<Issued>('signal', id, now - 7 * 24 * HOUR, now)
      .filter(({ at, value }) => !decisionWasMissed(at, value.issued))
      .reverse();
    const asset = db.latest<Asset[]>('universe', 'all', now)?.value.find((a) => a.id === id);
    if (!asset && !history.length) return null;
    const quote = db.latest<Quote>('quote', id, now);
    const bitcoin = db.latest<Quote>('quote', 'BTC', now);
    const bars = db.latest<Bar[]>('bars', id, now)?.value;
    const profile = marketProject(db, id, asset?.pair, now);
    return {
      s: missedAt ? undefined : history[0]?.value,
      forecast: db.priceForecast(id),
      missedAt,
      quote,
      bitcoin,
      bars,
      changes: closedPriceChanges(bars),
      rallies: db.latest<BtcRallyStats | null>('btc-rallies', id, now)?.value,
      expansion: currentExpansionRun(db, now)?.signals[id],
      ranges:
        db.latest<PriceRanges | null>('price-ranges', id, now)?.value ?? priceRanges(bars ?? []),
      position: db.latest<Position>('position', id, now),
      profile,
      news: coinNews(db, id, now, profile?.name),
      history: history.slice(0, 24).map(({ value: s }) => ({ s, change: db.outcome(id, s.cutoff) })),
    };
  }, null, id, now);
  return data;
}
