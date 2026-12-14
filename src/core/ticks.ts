// Market price increments. Player order prices carry at most four significant
// digits and never go below 0.01 ISK. Verified on a full live order book,
// see API_VERIFICATION.md.

const MIN_CENTS = 1;
const DIGITS = 4;

const cents = (price: number) => Math.round(price * 100);

function tickCents(c: number): number {
  const digits = String(Math.max(MIN_CENTS, c)).length;
  return digits <= DIGITS ? 1 : 10 ** (digits - DIGITS);
}

/** Size of the increment that applies at this price, in ISK. */
export function tickSize(price: number): number {
  return tickCents(cents(price)) / 100;
}

export function isValidPrice(price: number): boolean {
  if (!Number.isFinite(price) || price < 0.01) return false;
  const c = cents(price);
  return Math.abs(price * 100 - c) < 1e-4 * Math.max(1, c * 1e-6) && c % tickCents(c) === 0;
}

export function floorToTick(price: number): number {
  const c = Math.max(MIN_CENTS, cents(price));
  const t = tickCents(c);
  return (Math.floor(c / t) * t) / 100;
}

export function ceilToTick(price: number): number {
  const c = Math.max(MIN_CENTS, cents(price));
  const t = tickCents(c);
  return (Math.ceil(c / t) * t) / 100;
}

/** The next valid price above. */
export function nextUp(price: number): number {
  const c = Math.max(MIN_CENTS, cents(price));
  const t = tickCents(c);
  return (Math.floor(c / t) * t + t) / 100;
}

/** The next valid price below, never under 0.01 ISK. */
export function nextDown(price: number): number {
  const c = Math.max(MIN_CENTS, cents(price));
  const t = tickCents(Math.max(MIN_CENTS, c - 1));
  return Math.max(MIN_CENTS, Math.ceil(c / t) * t - t) / 100;
}
