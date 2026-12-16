// Trading budget and capital breakdown. The budget can be typed by the player or follow the wallet of
// the active character; every market page reads the result through one function, effectiveBudget().

import type { CharOrder, WalletEntry, WalletTransaction } from './capsuleer';
import { sumIsk } from './finance';
import { realizedBetween, reconcile, type CostMethod } from './reconcile';
import { fmtIsk } from './format';
import type { Settings } from './settings';

export type BudgetMode = 'manual' | 'walletPercent' | 'walletReserve';
export const BUDGET_MODES: readonly (readonly [BudgetMode, string])[] = [
  ['manual', 'Вручну'],
  ['walletPercent', 'Відсоток гаманця'],
  ['walletReserve', 'Гаманець мінус резерв'],
];

/** Wallet balance of the active character as ESI reported it. */
export interface WalletBalance { balance: number; fetchedAt: number; character: string }

export interface BudgetResult {
  budget: number;
  mode: BudgetMode;
  /** Where the number came from: typed by the player, computed from the wallet, or the typed value because the wallet is unknown. */
  source: 'user' | 'wallet' | 'fallback';
  balance: number | null;
  fetchedAt: number | null;
  /** One sentence for the player. */
  note: string;
}

const isk = (n: number) => fmtIsk(Math.round(n));

/** The trading budget every market page uses. Never negative; the wallet is never guessed. */
export function effectiveBudget(s: Pick<Settings, 'budget' | 'budgetMode' | 'budgetPercent' | 'budgetReserve'>, wallet: WalletBalance | null): BudgetResult {
  const manual = Math.max(0, s.budget);
  if (s.budgetMode === 'manual') return { budget: manual, mode: 'manual', source: 'user', balance: wallet?.balance ?? null, fetchedAt: wallet?.fetchedAt ?? null, note: 'Бюджет введено вручну.' };
  if (!wallet || !Number.isFinite(wallet.balance)) {
    return { budget: manual, mode: s.budgetMode, source: 'fallback', balance: null, fetchedAt: null, note: 'Баланс гаманця невідомий: підключіть персонажа й синхронізуйте гаманець. Поки що взято бюджет, введений вручну.' };
  }
  const balance = Math.max(0, wallet.balance);
  const budget = s.budgetMode === 'walletPercent' ? Math.floor((balance * s.budgetPercent) / 100) : Math.max(0, Math.floor(balance - s.budgetReserve));
  const note = s.budgetMode === 'walletPercent'
    ? `${s.budgetPercent}% від балансу ${wallet.character} (${isk(balance)} ISK).`
    : `Баланс ${wallet.character} (${isk(balance)} ISK) мінус резерв ${isk(s.budgetReserve)} ISK.`;
  return { budget, mode: s.budgetMode, source: 'wallet', balance, fetchedAt: wallet.fetchedAt, note };
}

/** Settings as the market pages see them: the budget replaced by the effective one. */
export const withBudget = <T extends Settings>(s: T, b: BudgetResult): T => (b.budget === s.budget ? s : { ...s, budget: b.budget });

export interface CapitalBreakdown {
  balance: number | null;
  reserve: number;
  budget: number;
  /** ISK held by open buy orders. It has left the wallet already. */
  escrow: number;
  /** ISK still to pay for open buy orders above the escrow. */
  buyOutstanding: number;
  /** Open sell orders at their own prices, before tax. Goods, not ISK. */
  sellListed: number;
  sellOrders: number;
  buyOrders: number;
  /** Units still held from known purchases, at what they cost, per the transaction ledger. Null when not reconciled. */
  inventoryAtCost: number | null;
  /** Budget not yet tied up in buy orders or (for a typed budget) in held goods. */
  available: number;
  /** How `available` was worked out, for the player. */
  availableNote: string;
  /** Realized trading profit of the last 30 days from the reconciliation. Null when not reconciled. */
  realized30: number | null;
  /** Balance + escrow + listed sell orders. Assets outside orders are not counted. */
  total: number | null;
}

/**
 * Character orders count only when personal: corporation orders do not use the character's wallet.
 * A budget from the wallet is free ISK: escrow and goods already bought have left the wallet, so only what is
 * still to pay for buy orders is taken off. A typed budget is the whole trading allocation, so escrow, what is
 * still to pay and held goods at cost are all taken off. Nothing is counted twice.
 */
export function capitalBreakdown(balance: number | null, orders: readonly CharOrder[], budget: BudgetResult, reserve: number, ledger: { inventoryAtCost: number; realized30: number } | null = null): CapitalBreakdown {
  const own = orders.filter((o) => o.state === 'open' && !o.isCorporation);
  const buys = own.filter((o) => o.isBuy);
  const sells = own.filter((o) => !o.isBuy);
  const escrow = buys.reduce((a, o) => a + (o.escrow ?? 0), 0);
  const buyTotal = buys.reduce((a, o) => a + o.price * o.volumeRemain, 0);
  const sellListed = sells.reduce((a, o) => a + o.price * o.volumeRemain, 0);
  const buyOutstanding = Math.max(0, buyTotal - escrow);
  const fromWallet = budget.source === 'wallet';
  const inventory = ledger?.inventoryAtCost ?? null;
  const available = Math.max(0, fromWallet ? budget.budget - buyOutstanding : budget.budget - escrow - buyOutstanding - (inventory ?? 0));
  const availableNote = fromWallet
    ? 'Бюджет із гаманця мінус те, що ще доплатити за ордери купівлі. Ескроу й куплений товар уже не в гаманці.'
    : `Бюджет мінус ескроу, доплата за ордери купівлі${inventory === null ? '' : ' і товар за собівартістю'}.${inventory === null ? ' Товар не звірено: синхронізуйте угоди.' : ''}`;
  return {
    balance, reserve: budget.mode === 'walletReserve' ? reserve : 0, budget: budget.budget, escrow, buyOutstanding, sellListed,
    sellOrders: sells.length, buyOrders: buys.length, inventoryAtCost: inventory, available, availableNote, realized30: ledger?.realized30 ?? null,
    total: balance === null ? null : balance + escrow + sellListed,
  };
}

/** Goods still held at cost and realized profit of the last 30 days, from the same reconciliation the journal page shows. */
export function tradingLedger(transactions: readonly WalletTransaction[] | undefined, journal: readonly WalletEntry[] | undefined, method: CostMethod, now: number): { inventoryAtCost: number; realized30: number } | null {
  if (!transactions || !journal) return null;
  const r = reconcile(transactions, journal, method);
  return { inventoryAtCost: sumIsk(r.types.map((t) => t.openCost)), realized30: realizedBetween(r, now - 30 * 86_400_000, now).realized };
}
