export const themeCookie = 'observatory-theme';

export type Theme = 'system' | 'light' | 'dark';

export function readTheme(value: string | undefined): Theme {
  return value === 'light' || value === 'dark' ? value : 'system';
}
