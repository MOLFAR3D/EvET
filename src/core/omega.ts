// Saving ISK for Omega time paid in PLEX. The PLEX price of Omega depends on the package and offers,
// so the player enters it; NEXORA only supplies the market price of PLEX. ESI reports neither the PLEX
// Vault nor the end of Omega (checked against the ESI OpenAPI description), so both are typed by the player
// and marked as such. No ISK is counted twice: savings in the wallet are part of the balance, and the
// trading budget is a share of the same wallet.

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
  /** The ISK set aside lies in this character's wallet, so it is part of the balance, not extra money. */
  savedInWallet: boolean;
  /** Count the synchronized wallet balance as available too. */
  useWallet: boolean;
  /** Leave the trading budget out of the wallet: it is an allocation of the same ISK. */
  excludeTrading: boolean;
  /** PLEX in the PLEX Vault, typed by the player. ESI does not report the vault, so this stays unverified. */
  plexOwned: number;
}

export const DEFAULT_GOAL: OmegaGoal = { plexNeeded: null, saved: 0, savedInWallet: true, useWallet: false, excludeTrading: true, plexOwned: 0 };

export function readGoal(v: unknown): OmegaGoal {
  const r = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : null);
  const plex = n(r.plexNeeded);
  return {
    plexNeeded: plex !== null && Number.isSafeInteger(plex) && plex > 0 ? plex : null,
    saved: n(r.saved) ?? 0,
    // Older goals had no such fields: savings were meant as money in the wallet.
    savedInWallet: r.savedInWallet !== false,
    useWallet: r.useWallet === true,
    excludeTrading: r.excludeTrading !== false,
    plexOwned: Math.floor(n(r.plexOwned) ?? 0),
  };
}

/** Inputs NEXORA has besides the goal, each with where it came from. */
export interface OmegaInputs {
  /** Cheapest PLEX sell order on the global market. */
  plexPrice: number | null;
  /** Wallet balance from ESI. */
  balance: number | null;
  /** Trading budget in effect (typed or from the wallet). */
  tradingBudget: number;
  /** PLEX items in the character's assets (ESI). Not the PLEX Vault. Null when assets are not synced. */
  plexInAssets: number | null;
  /** Omega end date typed by the player. ESI does not report it. */
  omegaUntil: number | null;
}

export interface OmegaProgress {
  /** PLEX still to buy after vault (typed) and assets (ESI). */
  plexToBuy: number | null;
  /** Cost of the whole package at today's PLEX price. */
  renewalCost: number | null;
  targetIsk: number | null;
  /** Money counted for Omega, without counting any ISK twice. */
  available: number;
  /** How `available` was put together, line by line. */
  parts: { label: string; value: number; origin: 'esi' | 'user' | 'calculated' }[];
  remaining: number | null;
  share: number | null;
  /** ISK per day the wallet grew on average, from the journal balance. Null without enough history. */
  dailyRate: number | null;
  /** Days left at that rate. An estimate, never a promise. */
  daysLeft: number | null;
  /** Milliseconds until the Omega end date the player entered; negative once it has passed. */
  omegaLeft: number | null;
  missing: string[];
  warnings: string[];
}

export function omegaProgress(goal: OmegaGoal, x: OmegaInputs, history: readonly BalancePoint[], now: number): OmegaProgress {
  const missing: string[] = [];
  const warnings: string[] = [];
  if (goal.plexNeeded === null) missing.push('Вкажіть, скільки PLEX коштує ваш пакет Omega. Ціну видно в магазині NES у грі.');
  if (x.plexPrice === null) missing.push('Немає ціни PLEX: оновіть ринок PLEX.');
  if ((goal.useWallet || goal.savedInWallet) && x.balance === null) missing.push('Баланс гаманця не синхронізовано.');
  if (x.omegaUntil === null) missing.push('Дату кінця Omega ESI не повідомляє: вкажіть її вручну, щоб бачити відлік.');
  const owned = goal.plexOwned + (x.plexInAssets ?? 0);
  const plexToBuy = goal.plexNeeded === null ? null : Math.max(0, goal.plexNeeded - owned);
  const renewalCost = goal.plexNeeded === null || x.plexPrice === null ? null : lineValue(x.plexPrice, goal.plexNeeded);
  const targetIsk = plexToBuy === null || x.plexPrice === null ? null : lineValue(x.plexPrice, plexToBuy);
  const parts: OmegaProgress['parts'] = [];
  if (goal.useWallet && x.balance !== null) {
    const trading = goal.excludeTrading ? Math.min(Math.max(0, x.tradingBudget), Math.max(0, x.balance)) : 0;
    parts.push({ label: 'Баланс гаманця (ESI)', value: Math.max(0, x.balance), origin: 'esi' });
    if (trading) parts.push({ label: 'Мінус торговий бюджет: ті самі ISK, розподілені на торгівлю', value: -trading, origin: 'calculated' });
    if (goal.saved > 0 && goal.savedInWallet) warnings.push('Відкладені ISK уже лежать у гаманці, тому окремо не додаються.');
  } else if (goal.saved > 0 && goal.savedInWallet) {
    const capped = x.balance === null ? goal.saved : Math.min(goal.saved, Math.max(0, x.balance));
    if (x.balance !== null && goal.saved > x.balance) warnings.push(`Відкладено більше, ніж є в гаманці: враховано лише баланс ${Math.round(x.balance)} ISK.`);
    parts.push({ label: 'Відкладено в гаманці (введено вручну)', value: capped, origin: 'user' });
  }
  if (goal.saved > 0 && !goal.savedInWallet) parts.push({ label: 'Відкладено поза гаманцем (введено вручну)', value: goal.saved, origin: 'user' });
  const available = Math.max(0, sumIsk(parts.map((p) => p.value)));
  const remaining = targetIsk === null ? null : Math.max(0, diffIsk(targetIsk, available));
  const share = targetIsk === null ? null : targetIsk === 0 ? 1 : Math.min(1, ratioIsk(available, targetIsk) ?? 0);
  const dailyRate = savingRate(history, now);
  const daysLeft = remaining === null ? null : remaining === 0 ? 0 : dailyRate !== null && dailyRate > 0 ? remaining / dailyRate : null;
  if (goal.plexOwned > 0) warnings.push('PLEX у сховищі введено вручну: ESI його не показує, тож NEXORA не може це перевірити.');
  return { plexToBuy, renewalCost, targetIsk, available, parts, remaining, share, dailyRate, daysLeft, omegaLeft: x.omegaUntil === null ? null : x.omegaUntil - now, missing, warnings };
}

/** PLEX items among the character's assets. These are items in hangars or cargo, not the PLEX Vault. */
export const plexInAssets = (assets: readonly { typeId: number; qty: number }[] | null): number | null =>
  assets === null ? null : assets.filter((a) => a.typeId === PLEX_TYPE_ID).reduce((n, a) => n + a.qty, 0);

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
