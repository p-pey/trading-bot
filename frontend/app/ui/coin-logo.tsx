'use client';

import { useState } from 'react';

export function CoinLogo({ logo }: { logo: string }) {
  const [unavailable, setUnavailable] = useState<string>();
  const [loaded, setLoaded] = useState<string>();
  return unavailable === logo ? null : (
    <img
      className="coin-logo"
      data-loaded={loaded === logo}
      src={logo}
      alt=""
      width={32}
      height={32}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onLoad={() => setLoaded(logo)}
      onError={() => setUnavailable(logo)}
    />
  );
}
