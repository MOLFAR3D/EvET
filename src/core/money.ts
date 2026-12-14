// Money is held as integer hundredths of ISK (BigInt) inside the engine.
// Plain numbers appear only at the edges: user input and display.

export type Cents = bigint;

export function toCents(isk: number): Cents {
  if (!Number.isFinite(isk)) throw new RangeError('ISK amount must be a finite number');
  return BigInt(Math.round(isk * 100));
}

export function toIsk(cents: Cents): number {
  return Number(cents) / 100;
}

const RATE_DENOMINATOR = 1_000_000n;

/** Percent (for example 7.5) to parts per million. Four decimals of a percent survive. */
export function percentToPpm(percent: number): bigint {
  if (!Number.isFinite(percent) || percent < 0) throw new RangeError('Rate must be zero or positive');
  return BigInt(Math.round(percent * 10_000));
}

/** amount × rate, rounded half up to 0.01 ISK. The rounding rule is an assumption, see README. */
export function applyRate(amount: Cents, ppm: bigint): Cents {
  return (amount * ppm + RATE_DENOMINATOR / 2n) / RATE_DENOMINATOR;
}

export const maxC = (a: Cents, b: Cents): Cents => (a > b ? a : b);
export const minC = (a: Cents, b: Cents): Cents => (a < b ? a : b);
