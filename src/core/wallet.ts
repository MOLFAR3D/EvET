// Wallet journal grouped into what the money did. Income is not profit: a sale returns capital that
// was spent on a purchase earlier, so purchases and sales stay apart from fees, taxes and other income.

import { diffIsk, sumIsk } from './finance';
import type { WalletEntry } from './capsuleer';

export type FlowKind = 'sale' | 'purchase' | 'escrow' | 'broker' | 'tax' | 'income' | 'industry' | 'planetary' | 'transfer' | 'contract' | 'other';

export const FLOW_LABELS: Record<FlowKind, string> = {
  sale: 'Продажі на ринку',
  purchase: 'Купівлі на ринку',
  escrow: 'Ескроу ордерів на купівлю',
  broker: 'Брокерська комісія',
  tax: 'Податок з продажу',
  income: 'Нагороди й виплати',
  industry: 'Виробництво й переробка',
  planetary: 'Податки на планетах',
  transfer: 'Перекази',
  contract: 'Контракти',
  other: 'Інше',
};

/** Capital moves: they change the wallet, but are neither earnings nor losses. */
export const CAPITAL_KINDS: ReadonlySet<FlowKind> = new Set(['purchase', 'sale', 'escrow', 'transfer', 'contract']);

const EARNINGS = /bounty|ess_|agent_mission_reward|agent_mission_time_bonus|mission_reward|project_discovery|insurance|daily_goal|reward|incursion|corporate_reward|milestone/;

export function flowKind(refType: string, amount: number): FlowKind {
  if (refType === 'market_transaction') return amount >= 0 ? 'sale' : 'purchase';
  if (refType === 'market_escrow') return 'escrow';
  if (refType === 'brokers_fee') return 'broker';
  if (refType === 'transaction_tax') return 'tax';
  if (/^planetary_/.test(refType)) return 'planetary';
  if (/industry|manufactur|reprocessing|copying|researching|reaction|invention/.test(refType)) return 'industry';
  if (/^contract_/.test(refType)) return 'contract';
  if (/donation|player_trading|corporation_account_withdrawal|account_withdrawal|cash_out|structure_gate_jump/.test(refType) && !/fee/.test(refType)) return 'transfer';
  if (EARNINGS.test(refType) && amount > 0) return 'income';
  return 'other';
}

export interface FlowLine { kind: FlowKind; label: string; in: number; out: number; count: number }

export interface WalletSummary {
  from: number;
  to: number;
  entries: number;
  lines: FlowLine[];
  /** Every ISK in minus every ISK out: the change of the wallet. */
  netCashFlow: number;
  /** Earnings and costs that are not capital moves. */
  operatingIn: number;
  operatingOut: number;
  /** Market fees and taxes. */
  marketCosts: number;
  balanceStart: number | null;
  balanceEnd: number | null;
  /** True when the journal ESI returned does not reach back to `from`. */
  partial: boolean;
}

/** Summary of the entries in [from, to). `oldestKnown` is the earliest journal entry ESI still returns. */
export function summarizeWallet(entries: readonly WalletEntry[], from: number, to: number, oldestKnown: number | null): WalletSummary {
  const inside = entries.filter((e) => e.date >= from && e.date < to).sort((a, b) => a.date - b.date || a.id - b.id);
  const byKind = new Map<FlowKind, { ins: number[]; outs: number[] }>();
  for (const e of inside) {
    const k = flowKind(e.refType, e.amount);
    const b = byKind.get(k) ?? { ins: [], outs: [] };
    (e.amount >= 0 ? b.ins : b.outs).push(Math.abs(e.amount));
    byKind.set(k, b);
  }
  const lines: FlowLine[] = (Object.keys(FLOW_LABELS) as FlowKind[]).flatMap((kind) => {
    const b = byKind.get(kind);
    return b ? [{ kind, label: FLOW_LABELS[kind], in: sumIsk(b.ins), out: sumIsk(b.outs), count: b.ins.length + b.outs.length }] : [];
  });
  const operating = lines.filter((l) => !CAPITAL_KINDS.has(l.kind));
  const first = inside[0];
  const last = inside.at(-1);
  return {
    from, to, entries: inside.length, lines,
    netCashFlow: sumIsk(inside.map((e) => e.amount)),
    operatingIn: sumIsk(operating.map((l) => l.in)),
    operatingOut: sumIsk(operating.map((l) => l.out)),
    marketCosts: sumIsk(lines.filter((l) => l.kind === 'broker' || l.kind === 'tax').map((l) => diffIsk(l.out, l.in))),
    balanceStart: first?.balance != null ? diffIsk(first.balance, first.amount) : null,
    balanceEnd: last?.balance ?? null,
    partial: oldestKnown === null || oldestKnown > from,
  };
}

export interface BalancePoint { time: number; balance: number }

/** Balance after every entry, as ESI reports it. Entries without a balance are skipped, not guessed. */
export const balanceSeries = (entries: readonly WalletEntry[]): BalancePoint[] =>
  entries.filter((e) => e.balance !== null).sort((a, b) => a.date - b.date || a.id - b.id).map((e) => ({ time: e.date, balance: e.balance! }));

export type PeriodId = 'today' | '24h' | '7d' | '30d' | 'custom';

export const PERIOD_LABELS: Record<PeriodId, string> = { today: 'Сьогодні (UTC)', '24h': '24 години', '7d': '7 днів', '30d': '30 днів', custom: 'Свій період' };

/** EVE time is UTC, so "today" starts at UTC midnight. */
export function periodRange(id: Exclude<PeriodId, 'custom'>, now: number): { from: number; to: number } {
  if (id === 'today') {
    const d = new Date(now);
    return { from: Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()), to: now + 1 };
  }
  const days = id === '24h' ? 1 : id === '7d' ? 7 : 30;
  return { from: now - days * 86_400_000, to: now + 1 };
}

/** Plain-language names of the most common ESI wallet journal ref_type values. */
const REF_TYPE_LABELS: Record<string, string> = {
  market_transaction: 'Угода на ринку',
  market_escrow: 'Ескроу ордера на купівлю',
  brokers_fee: 'Брокерська комісія',
  transaction_tax: 'Податок з продажу',
  bounty_prizes: 'Нагорода за піратів',
  bounty_prize: 'Нагорода за пірата',
  ess_escrow_transfer: 'Виплата ESS',
  agent_mission_reward: 'Нагорода за місію',
  agent_mission_time_bonus_reward: 'Бонус за швидку місію',
  insurance: 'Страхова виплата',
  daily_goal_payouts: 'Щоденна мета',
  player_donation: 'Переказ від гравця',
  player_trading: 'Обмін з гравцем',
  corporation_account_withdrawal: 'Виплата з корпорації',
  contract_price: 'Ціна контракту',
  contract_reward: 'Винагорода за контракт',
  contract_collateral: 'Застава контракту',
  contract_brokers_fee: 'Комісія контракту',
  contract_sales_tax: 'Податок контракту',
  industry_job_tax: 'Податок на виробництво',
  manufacturing: 'Виробництво',
  reprocessing_tax: 'Податок переробки',
  planetary_import_tax: 'Імпорт на планету',
  planetary_export_tax: 'Експорт з планети',
  planetary_construction: 'Будівництво на планеті',
  jump_clone_installation_fee: 'Встановлення стрибкового клона',
  jump_clone_activation_fee: 'Стрибок у клон',
  skill_purchase: 'Купівля навички',
  structure_gate_jump: 'Стрибок через Ansiblex',
  project_discovery_reward: 'Project Discovery',
};

/** What a journal entry is, in words; unknown types fall back to their group. */
export function refTypeLabel(refType: string, amount: number): string {
  if (refType === 'market_transaction') return amount >= 0 ? 'Продаж на ринку' : 'Купівля на ринку';
  return REF_TYPE_LABELS[refType] ?? FLOW_LABELS[flowKind(refType, amount)];
}
