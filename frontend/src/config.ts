export const feeds: Record<string, string> = {
  Cointelegraph: 'https://cointelegraph.com/rss',
  CoinDesk: 'https://www.coindesk.com/arc/outboundfeeds/rss/',
};
export const excluded = new Set(
  'USD EUR GBP CHF CAD AUD JPY USDT USDC DAI TUSD PYUSD FDUSD USDS USDE USDG USDD USDR EURT EURC RLUSD USUALUSD USD1 USDF USDP GUSD FRAX WBTC WETH TBTC CBBTC STETH WSTETH'.split(
    ' ',
  ),
);
