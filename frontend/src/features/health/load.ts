import type { DecisionGap } from '../../api/contracts';
import { read } from '../../api/read-model';
import { HOUR } from '../../domain';

const collectors = [
  'Universe',
  'Quotes',
  'Live quotes',
  'RTM market caps',
  'RTM coin candles',
  'Candles',
  'Derivatives',
  'Project profiles',
  'Bitcoin mood',
  'CoinDesk',
  'Cointelegraph',
];

export async function loadHealth(now: number) {
  const { rows, heartbeat, gaps } = await read('health',
    (db) => ({
      rows: collectors.map((id) => ({
        id,
        r: db.latest<{ ok: boolean; error?: string; }>('health', id),
      })),
      heartbeat: db.latest('lease', 'worker')?.at,
      gaps: db.history<DecisionGap>('decision-gap', 'all', now - 7 * 24 * HOUR, now).reverse(),
    }),
    { rows: collectors.map((id) => ({ id, r: undefined })), heartbeat: undefined, gaps: [] },
    undefined,
    now,
  );
  const collecting = Boolean(heartbeat && now - heartbeat < 30_000);
  const healthy = rows.filter(({ r }) => r?.value.ok).length;

  return { rows, heartbeat, gaps, collecting, healthy };
}
