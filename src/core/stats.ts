import type { HistoryDay } from './types';

export type Period = 7 | 30 | 90;
export const PERIODS: Period[] = [7, 30, 90];
const DAY = 86_400_000;

export interface PeriodStats {
  period: Period;
  /** Days with at least one trade. Days without trades are absent from ESI data. */
  activeDays: number;
  min: number;
  max: number;
  /** Volume weighted average price. */
  average: number;
  /** Middle values of the daily extremes: a usual low and a usual high. */
  typicalLow: number;
  typicalHigh: number;
  /** Units per calendar day, quiet days count as zero. Regional, not station volume. */
  avgDailyVolume: number;
  medianDailyVolume: number;
  avgDailyValue: number;
  avgDailyTrades: number;
  /** Change of the fitted line over the period, percent of the average price. */
  trend: number;
  /** Standard deviation of daily price change, percent. Null with fewer than 3 changes. */
  volatility: number | null;
  /** Largest daily average against the median daily average. */
  priceSpike: number;
  /** Largest daily volume against the median of active days. */
  volumeSpike: number;
  lastAverage: number;
}

export function median(v: number[]): number {
  if (v.length === 0) return 0;
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

const utcDay = (ms: number) => Math.floor(ms / DAY);

/** Last day the history can contain, judged by the moment ESI generated it. */
export function lastHistoryDay(lastModified: number): number {
  return utcDay(lastModified) - 1;
}

export function daysInPeriod(days: HistoryDay[], period: Period, lastModified: number): HistoryDay[] {
  const end = lastHistoryDay(lastModified);
  return days.filter((d) => {
    const n = utcDay(Date.parse(d.date));
    return n > end - period && n <= end;
  });
}

export function periodStats(days: HistoryDay[], period: Period, lastModified: number): PeriodStats | null {
  const d = daysInPeriod(days, period, lastModified);
  if (d.length === 0) return null;
  const volume = d.reduce((s, x) => s + x.volume, 0);
  const value = d.reduce((s, x) => s + x.volume * x.average, 0);
  const averages = d.map((x) => x.average);
  const average = volume > 0 ? value / volume : averages.reduce((s, x) => s + x, 0) / d.length;
  const volumes = [...d.map((x) => x.volume), ...Array<number>(Math.max(0, period - d.length)).fill(0)];

  const changes: number[] = [];
  for (let i = 1; i < averages.length; i++) changes.push(Math.log(averages[i]! / averages[i - 1]!));
  let volatility: number | null = null;
  if (changes.length >= 3) {
    const m = changes.reduce((a, b) => a + b, 0) / changes.length;
    volatility = Math.sqrt(changes.reduce((a, b) => a + (b - m) ** 2, 0) / (changes.length - 1)) * 100;
  }

  return {
    period,
    activeDays: d.length,
    min: Math.min(...d.map((x) => x.lowest)),
    max: Math.max(...d.map((x) => x.highest)),
    average,
    typicalLow: median(d.map((x) => x.lowest)),
    typicalHigh: median(d.map((x) => x.highest)),
    avgDailyVolume: volume / period,
    medianDailyVolume: median(volumes),
    avgDailyValue: value / period,
    avgDailyTrades: d.reduce((s, x) => s + x.order_count, 0) / period,
    trend: trendPercent(d, average, period),
    volatility,
    priceSpike: Math.max(...averages) / median(averages),
    volumeSpike: Math.max(...d.map((x) => x.volume)) / Math.max(1, median(d.map((x) => x.volume))),
    lastAverage: averages.at(-1)!,
  };
}

function trendPercent(d: HistoryDay[], average: number, period: number): number {
  if (d.length < 3 || average <= 0) return 0;
  const x = d.map((r) => utcDay(Date.parse(r.date)));
  const mx = x.reduce((a, b) => a + b, 0) / x.length;
  const my = d.reduce((a, b) => a + b.average, 0) / d.length;
  let num = 0;
  let den = 0;
  d.forEach((r, i) => {
    num += (x[i]! - mx) * (r.average - my);
    den += (x[i]! - mx) ** 2;
  });
  return den === 0 ? 0 : (((num / den) * (period - 1)) / average) * 100;
}
