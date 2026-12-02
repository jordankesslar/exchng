'use client';

import { memo, useEffect, useState } from 'react';

// Official CoinGecko coin art for the seeded assets, keyed by symbol because
// that is what /market/pairs exposes. These are image requests to a CDN, not
// price calls — prices still come from the backend cache. Anything unmapped,
// or any image that fails to load, falls back to a branded monogram so a row
// never renders empty.
const ICONS: Record<string, string> = {
  BTC: 'https://coin-images.coingecko.com/coins/images/1/large/bitcoin.png',
  ETH: 'https://coin-images.coingecko.com/coins/images/279/large/ethereum.png',
  SOL: 'https://coin-images.coingecko.com/coins/images/4128/large/solana.png',
  XRP: 'https://coin-images.coingecko.com/coins/images/44/large/xrp-symbol-white-128.png',
  DOGE: 'https://coin-images.coingecko.com/coins/images/5/large/dogecoin.png',
  ADA: 'https://coin-images.coingecko.com/coins/images/975/large/cardano.png',
  LINK: 'https://coin-images.coingecko.com/coins/images/877/large/chainlink-new-logo.png',
  AVAX: 'https://coin-images.coingecko.com/coins/images/12559/large/Avalanche_Circle_RedWhite_Trans.png',
  USDT: 'https://coin-images.coingecko.com/coins/images/325/large/Tether.png',
  USDC: 'https://coin-images.coingecko.com/coins/images/6319/large/usdc.png',
  BNB: 'https://coin-images.coingecko.com/coins/images/825/large/bnb-icon2_2x.png',
  TRX: 'https://coin-images.coingecko.com/coins/images/1094/large/tron-logo.png',
  LTC: 'https://coin-images.coingecko.com/coins/images/2/large/litecoin.png',
  DOT: 'https://coin-images.coingecko.com/coins/images/12171/large/polkadot.png',
  MATIC: 'https://coin-images.coingecko.com/coins/images/4713/large/polygon.png',
  ATOM: 'https://coin-images.coingecko.com/coins/images/1481/large/cosmos_hub.png',
  BCH: 'https://coin-images.coingecko.com/coins/images/780/large/bitcoin-cash-circle.png',
};

// Fallback circle colours, so an unmapped coin still reads as that coin.
const BRAND: Record<string, string> = {
  BTC: '#f7931a',
  ETH: '#627eea',
  USDT: '#26a17b',
  USDC: '#2775ca',
  BNB: '#f3ba2f',
  SOL: '#9945ff',
  XRP: '#23292f',
  ADA: '#0033ad',
  DOGE: '#c2a633',
  DOT: '#e6007a',
  LTC: '#bfbbbb',
  AVAX: '#e84142',
  MATIC: '#8247e5',
  LINK: '#2a5ada',
  TRX: '#ff0013',
  ATOM: '#2e3148',
  BCH: '#8dc351',
  XAU: '#cfb53b',
};

// Resolved URLs live at module scope, so a symbol loads once per session and
// every later row renders it without a flicker.
const resolved = new Map<string, string>();
const failed = new Set<string>();

const SIZES = { xs: 16, sm: 20, md: 28, lg: 36, xl: 44 } as const;
export type IconSize = keyof typeof SIZES;

export const CryptoIcon = memo(function CryptoIcon({
  symbol,
  size = 'sm',
  url,
  className = '',
}: {
  symbol: string;
  size?: IconSize;
  /** An explicit logo from the API wins over the bundled map. */
  url?: string | null;
  className?: string;
}) {
  const upper = (symbol || '?').toUpperCase();
  const px = SIZES[size];
  const src = url ?? resolved.get(upper) ?? ICONS[upper] ?? null;
  const [broken, setBroken] = useState(() => failed.has(upper));

  useEffect(() => {
    setBroken(failed.has(upper));
  }, [upper]);

  if (src && !broken) {
    return (
      <img
        src={src}
        alt=""
        width={px}
        height={px}
        loading="lazy"
        decoding="async"
        className={`shrink-0 rounded-full object-contain ${className}`}
        style={{ width: px, height: px, minWidth: px, minHeight: px }}
        onLoad={() => resolved.set(upper, src)}
        onError={() => {
          failed.add(upper);
          setBroken(true);
        }}
      />
    );
  }

  return (
    <span
      aria-hidden="true"
      className={`flex shrink-0 items-center justify-center rounded-full font-semibold text-white ${className}`}
      style={{
        width: px,
        height: px,
        minWidth: px,
        minHeight: px,
        backgroundColor: BRAND[upper] ?? '#5b6170',
        fontSize: Math.max(8, Math.round(px * 0.36)),
        lineHeight: 1,
      }}
    >
      {upper.slice(0, upper.length > 3 ? 1 : 3)}
    </span>
  );
});
