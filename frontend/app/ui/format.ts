export const utc = (t?: number, seconds = false) =>
  t
    ? new Date(t)
        .toISOString()
        .replace('T', ' ')
        .slice(0, seconds ? 19 : 16) + ' UTC'
    : 'Awaiting data';

export const utcClock = (t: number, seconds = false) =>
  new Date(t).toISOString().slice(11, seconds ? 19 : 16) + ' UTC';

export const utcDate = (t: number) =>
  new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(t);

export const num = (v?: number | null, digits = 2) =>
  v == null ? '—' : v.toLocaleString('en-US', { maximumFractionDigits: digits });

export const signed = (v?: number | null) => (v == null ? '—' : (v > 0 ? '+' : '') + num(v));

export const btc = (v?: number) => (v && v < 1e-10 ? v.toExponential(3) : num(v, 12));

export const usd = (v?: number | null, digits = 8) =>
  v == null
    ? '—'
    : v.toLocaleString('en-US', {
        style: 'currency',
        currency: 'USD',
        maximumFractionDigits: digits,
      });
