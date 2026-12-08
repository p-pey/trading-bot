export const utc = (t?: number) =>
  t ? new Date(t).toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : 'Awaiting data';

export const utcClock = (t: number) => new Date(t).toISOString().slice(11, 16) + ' UTC';

export const utcDate = (t: number) =>
  new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(t);

export const num = (v?: number | null, digits = 2) =>
  v == null ? '—' : v.toLocaleString('en-US', { maximumFractionDigits: digits });

export const signed = (v?: number | null) => (v == null ? '—' : (v > 0 ? '+' : '') + num(v));

export const usd = (v?: number | null, digits = 8) =>
  v == null
    ? '—'
    : v.toLocaleString('en-US', {
        style: 'currency',
        currency: 'USD',
        maximumFractionDigits: digits,
      });
