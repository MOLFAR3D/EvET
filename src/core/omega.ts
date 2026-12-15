// Saving ISK for Omega time paid in PLEX. The PLEX price of Omega depends on the package and offers,
// so the player enters it; NEXORA only supplies the market price of PLEX.

import { diffIsk, lineValue, ratioIsk, sumIsk } from './finance';
import type { BalancePoint } from './wallet';

/** PLEX trades in one market for the whole cluster, not in regional markets. */
export const PLEX_TYPE_ID = 44992;
export const PLEX_REGION_ID = 19000001;

export interface OmegaGoal {
  /** PLEX needed for the chosen Omega package, typed by the player. Null until set. */
  plexNeeded: number | null;
  /** ISK set aside for Omega, typed by the player. */
  saved: number;
  /** Count the synchronized wallet balance as available too. */
  useWallet: boolean;
  /** PLEX already owned, typed by the player. */
  plexOwned: number;
}

export const DEFAULT_GOAL: OmegaGoal = { plexNeeded: null, saved: 0, useWallet: false, plexOwned: 0 };

export function readGoal(v: unknown): OmegaGoal {
  const r = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : null);
  const plex = n(r.plexNeeded);
  return {
    plexNeeded: plex !== null && Number.isSafeInteger(plex) && plex > 0 ? plex : null,
    saved: n(r.saved) ?? 0,
    useWallet: r.useWallet === true,
    plexOwned: Math.floor(n(r.plexOwned) ?? 0),
  };
}

export interface OmegaProgress {
  targetIsk: number | null;
  available: number;
  remaining: number | null;
  share: number | null;
  /** ISK per day the wallet grew on average, from the journal balance. Null without enough history. */
  dailyRate: number | null;
  /** Days left at that rate. An estimate, never a promise. */
  daysLeft: number | null;
  missing: string[];
}

export function omegaProgress(goal: OmegaGoal, plexPrice: number | null, walletBalance: number | null, history: readonly BalancePoint[], now: number): OmegaProgress {
  const missing: string[] = [];
  if (goal.plexNeeded === null) missing.push('Вкажіть, скільки PLEX коштує ваш пакет Omega. Ціну видно в магазині NES у грі.');
  if (plexPrice === null) missing.push('Немає ціни PLEX: оновіть ринок PLEX.');
  if (goal.useWallet && walletBalance === null) missing.push('Баланс гаманця не синхронізовано.');
  const toBuy = goal.plexNeeded === null ? null : Math.max(0, goal.plexNeeded - goal.plexOwned);
  const targetIsk = toBuy === null || plexPrice === null ? null : lineValue(plexPrice, toBuy);
  const available = sumIsk([goal.saved, goal.useWallet ? walletBalance : null]);
  const remaining = targetIsk === null ? null : Math.max(0, diffIsk(targetIsk, available));
  const share = targetIsk === null ? null : targetIsk === 0 ? 1 : Math.min(1, ratioIsk(available, targetIsk) ?? 0);
  const dailyRate = savingRate(history, now);
  const daysLeft = remaining === null ? null : remaining === 0 ? 0 : dailyRate !== null && dailyRate > 0 ? remaining / dailyRate : null;
  return { targetIsk, available, remaining, share, dailyRate, daysLeft, missing };
}

/** Average daily change of the balance over the last 30 days, if the journal covers at least 3 days. */
export function savingRate(history: readonly BalancePoint[], now: number, days = 30): number | null {
  const from = now - days * 86_400_000;
  const inside = history.filter((p) => p.time >= from && p.time <= now);
  if (inside.length < 2) return null;
  const first = inside[0]!;
  const last = inside.at(-1)!;
  const span = (last.time - first.time) / 86_400_000;
  if (span < 3) return null;
  return diffIsk(last.balance, first.balance) / span;
}
