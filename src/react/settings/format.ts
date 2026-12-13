/** USD, with enough digits that a fraction of a cent still shows. */
export function usd(n: number): string {
  if (n === 0) return 'USD 0';
  if (n < 0.0001) return `USD ${n.toPrecision(2)}`;
  if (n < 0.01) return `USD ${n.toFixed(4).replace(/0+$/, '')}`;
  if (n < 1) return `USD ${n.toFixed(3).replace(/0$/, '')}`;
  return `USD ${n.toFixed(2)}`;
}

/** A price per million tokens: $0.12, $15, "free". */
export function perMillion(n: number): string {
  if (n === 0) return 'free';
  if (n < 0.01) return `$${n.toPrecision(2)}`;
  return `$${n < 1 ? n.toFixed(3).replace(/0$/, '') : n.toFixed(2).replace(/\.00$/, '')}`;
}

/** 1048576 → "1M", 128000 → "128K". */
export function tokens(n: number): string {
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}K`;
  return String(n);
}

export const inr = (n: number) => `₹${n % 1 === 0 ? n : n.toFixed(2)}`;

/** "Added in March 2026". */
export const monthYear = (seconds: number) => new Date(seconds * 1000).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
