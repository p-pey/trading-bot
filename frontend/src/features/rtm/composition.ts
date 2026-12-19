import type { IndexLevels } from '../../rtm-types.ts';

export type MarketCompositionId = 'bitcoin' | 'ethereum' | 'other';

export interface MarketCompositionSlice {
  id: MarketCompositionId;
  name: string;
  index: string;
  value: number;
  share: number;
}

export interface MarketComposition {
  total: number;
  slices: MarketCompositionSlice[];
}

export function buildMarketComposition(indexes: IndexLevels): MarketComposition | undefined {
  const { TOTAL, TOTAL2, TOTAL3 } = indexes;
  if (![TOTAL, TOTAL2, TOTAL3].every((value) => Number.isFinite(value) && value >= 0) ||
    TOTAL <= 0 || TOTAL2 > TOTAL || TOTAL3 > TOTAL2) return;

  const slices: Omit<MarketCompositionSlice, 'share'>[] = [
    { id: 'bitcoin', name: 'Bitcoin', index: 'Whole market minus TOTAL2', value: TOTAL - TOTAL2 },
    { id: 'ethereum', name: 'Ethereum', index: 'TOTAL2 minus TOTAL3', value: TOTAL2 - TOTAL3 },
    { id: 'other', name: 'Other crypto', index: 'TOTAL3', value: TOTAL3 },
  ];
  return {
    total: TOTAL,
    slices: slices.map((slice) => ({ ...slice, share: slice.value / TOTAL })),
  };
}
