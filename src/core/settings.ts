import type { BudgetMode } from './capital';
import type { Fees, RelistPlan } from './finance';
import type { Period } from './stats';

export type RiskProfile = 'conservative' | 'balanced' | 'aggressive';

export type ScoreKey = 'roi' | 'volume' | 'depth' | 'stability' | 'competition' | 'capital' | 'freshness' | 'integrity';
export type ScoreWeights = Record<ScoreKey, number>;

export interface Settings {
  profileName: string;
  totalCapital: number;
  /** Typed by the player. In the wallet modes it is the fallback while the wallet is unknown. */
  budget: number;
  budgetMode: BudgetMode;
  /** Percent of the wallet balance, for budgetMode 'walletPercent'. */
  budgetPercent: number;
  /** ISK kept aside, for budgetMode 'walletReserve'. */
  budgetReserve: number;
  orderSlots: number;
  fees: Fees;
  relist: RelistPlan;
  /** Percent. */
  minRoi: number;
  preferredRoi: number;
  /** Percent of the trading budget. */
  maxAllocation: number;
  /** ISK. Smaller positions are not worth an order slot. */
  minAllocation: number;
  riskProfile: RiskProfile;
  stationId: number;
  period: Period;
  weights: ScoreWeights;
  historyPerMinute: number;
  historyBatch: number;
  cacheDays: number;
  staleMinutes: number;
  fullNumbers: boolean;
  reduceMotion: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  profileName: 'ALPHA — NEXORA',
  // Neutral placeholders: the site is public, every player enters their own amounts.
  totalCapital: 100_000_000,
  budget: 50_000_000,
  budgetMode: 'manual',
  budgetPercent: 50,
  budgetReserve: 0,
  // 5 base orders plus 4 for each level of Trade III.
  orderSlots: 17,
  fees: { salesTax: 7.5, buyBroker: 2.4, sellBroker: 2.4 },
  relist: { buyTimes: 0, sellTimes: 0, discount: 50 },
  minRoi: 5,
  preferredRoi: 10,
  maxAllocation: 20,
  minAllocation: 500_000,
  riskProfile: 'balanced',
  stationId: 60003760,
  period: 30,
  weights: { roi: 25, volume: 20, depth: 10, stability: 15, competition: 10, capital: 5, freshness: 5, integrity: 10 },
  historyPerMinute: 60,
  historyBatch: 150,
  cacheDays: 14,
  staleMinutes: 30,
  fullNumbers: false,
  reduceMotion: false,
};

/** How each profile treats queues, volume and price swings. */
export const PROFILES: Record<RiskProfile, {
  label: string;
  about: string;
  /** Units allowed ahead of an order, as a share of regional daily volume. */
  queueShare: number;
  /** Position size, as a share of regional daily volume. */
  volumeShare: number;
  /** How far from the best price an order may stand, percent. */
  maxOffset: number;
  /** Daily price change above which an item is flagged, percent. */
  maxVolatility: number;
  /** Spread above which an item is flagged, percent. */
  maxSpread: number;
}> = {
  conservative: {
    label: 'Обережний', about: 'Ліквідність і стабільна ціна понад усе, малі частки капіталу.',
    queueShare: 0.1, volumeShare: 0.05, maxOffset: 1, maxVolatility: 4, maxSpread: 35,
  },
  balanced: {
    label: 'Збалансований', about: 'Прибуток, ліквідність і ризик мають однакову вагу.',
    queueShare: 0.25, volumeShare: 0.1, maxOffset: 2, maxVolatility: 8, maxSpread: 50,
  },
  aggressive: {
    label: 'Агресивний', about: 'Допускає сильні коливання й широкі спреди, попередження лишаються.',
    queueShare: 0.5, volumeShare: 0.2, maxOffset: 4, maxVolatility: 15, maxSpread: 90,
  },
};

export const WEIGHT_LABELS: Record<ScoreKey, string> = {
  roi: 'Чистий ROI',
  volume: 'Обсяг торгів',
  depth: 'Глибина ринку',
  stability: 'Стабільність ціни',
  competition: 'Конкуренція',
  capital: 'Ефективність капіталу',
  freshness: 'Свіжість даних',
  integrity: 'Достовірність цін',
};

type Range = [min: number, max: number, whole?: boolean];
const RANGES: Record<string, Range> = {
  totalCapital: [0, 1e15], budget: [0, 1e15], budgetPercent: [1, 100], budgetReserve: [0, 1e15], orderSlots: [1, 305, true], minRoi: [0, 1000], preferredRoi: [0, 1000],
  maxAllocation: [1, 100], minAllocation: [0, 1e15], historyPerMinute: [5, 90, true], historyBatch: [10, 1000, true],
  cacheDays: [1, 120, true], staleMinutes: [5, 1440, true],
};

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

function bounded(v: unknown, fallback: number, [min, max, whole]: Range): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  const n = Math.min(max, Math.max(min, v));
  return whole ? Math.round(n) : n;
}

/** Accepts anything (old versions, imported files) and returns complete valid settings. */
export function sanitizeSettings(input: unknown): Settings {
  const s = obj(input);
  const d = DEFAULT_SETTINGS;
  const out = structuredClone(d);
  for (const [k, range] of Object.entries(RANGES)) (out as unknown as Record<string, number>)[k] = bounded(s[k], d[k as 'budget'], range);
  const fees = obj(s.fees);
  for (const k of ['salesTax', 'buyBroker', 'sellBroker'] as const) out.fees[k] = bounded(fees[k], d.fees[k], [0, 50]);
  const relist = obj(s.relist);
  out.relist = {
    buyTimes: bounded(relist.buyTimes, 0, [0, 100, true]),
    sellTimes: bounded(relist.sellTimes, 0, [0, 100, true]),
    discount: bounded(relist.discount, 50, [0, 100]),
  };
  const weights = obj(s.weights);
  for (const k of Object.keys(d.weights) as ScoreKey[]) out.weights[k] = bounded(weights[k], d.weights[k], [0, 100]);
  if (Object.values(out.weights).every((w) => w === 0)) out.weights = { ...d.weights };
  // The old automatic name follows the new brand, a name typed by the player stays.
  if (typeof s.profileName === 'string' && s.profileName.trim() && s.profileName !== 'ALPHA — MOLFAR') out.profileName = s.profileName.trim().slice(0, 60);
  if (s.riskProfile === 'conservative' || s.riskProfile === 'balanced' || s.riskProfile === 'aggressive') out.riskProfile = s.riskProfile;
  if (s.budgetMode === 'walletPercent' || s.budgetMode === 'walletReserve') out.budgetMode = s.budgetMode;
  if (s.period === 7 || s.period === 30 || s.period === 90) out.period = s.period;
  if (typeof s.stationId === 'number') out.stationId = s.stationId;
  out.fullNumbers = s.fullNumbers === true;
  out.reduceMotion = s.reduceMotion === true;
  return out;
}

/** ISK limit for one item. */
export const itemCap = (s: Settings) => (s.budget * s.maxAllocation) / 100;
