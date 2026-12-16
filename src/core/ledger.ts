// VERITAS: NEXORA's financial engine. From the synchronized wallet (transactions and journal), the
// order history, the assets and what the player confirmed, it builds trade cycles, classifies what
// the money did and reconciles bookkeeping with what the character really owns.
//
// Rules it keeps:
// - A transaction the player linked to a trading experiment belongs to that experiment only. FIFO or
//   the average cost are used for the rest and never override such a link.
// - A fee or tax is counted once. What cannot be tied to an item stays visible as unattributed.
// - Missing data is never zero: a sale without a tax record is INCOMPLETE, and an estimate (with its
//   rate and reason) is shown beside the confirmed part, not mixed into it.
// - How a trade was executed (order or instant) says nothing about why: activities come from evidence
//   (wallet reference type, item category, an experiment link) or from the player.
// Pure functions: time comes in as a parameter.

import { attributeBrokerFees, attributeTaxes, type BrokerFee, type TaxOfSale } from './fees';
import type { Asset, CharOrder, WalletEntry, WalletTransaction } from './capsuleer';
import { allocateIsk, diffIsk, lineValue, prorate, ratioIsk, sumIsk, taxOn } from './finance';
import type { Experiment } from './journal';
import type { CostMethod } from './reconcile';

// ---------- activities

export type Activity = 'trading' | 'pve' | 'exploration' | 'ore' | 'ice' | 'gas' | 'manufacturing' | 'planetary' | 'reactions' | 'liquidation' | 'personal' | 'plex' | 'other' | 'unknown';
export const ACTIVITY_LABELS: Record<Activity, string> = {
  trading: 'Станційна торгівля',
  pve: 'PvE',
  exploration: 'Дослідження космосу',
  ore: 'Видобуток руди',
  ice: 'Видобуток льоду',
  gas: 'Видобуток газу',
  manufacturing: 'Виробництво',
  planetary: 'Планетарна індустрія',
  reactions: 'Реакції',
  liquidation: 'Розпродаж майна',
  personal: 'Особисті витрати',
  plex: 'Операції з PLEX',
  other: 'Інше',
  unknown: 'Невідомо',
};
export const ACTIVITIES = Object.keys(ACTIVITY_LABELS) as Activity[];

export type Confidence = 'confirmed' | 'estimated' | 'incomplete';
export const CONFIDENCE_LABELS: Record<Confidence, string> = { confirmed: 'CONFIRMED', estimated: 'ESTIMATED', incomplete: 'INCOMPLETE' };
export const CONFIDENCE_HINTS: Record<Confidence, string> = {
  confirmed: 'З записів гаманця, усе зіставлено однозначно.',
  estimated: 'Частина сум розподілена або зіставлена непрямо; метод указано.',
  incomplete: 'Бракує важливих даних: результат неповний.',
};
const worst = (...c: Confidence[]): Confidence => (c.includes('incomplete') ? 'incomplete' : c.includes('estimated') ? 'estimated' : 'confirmed');

export type Provenance = 'player' | 'experiment' | 'walletType' | 'itemType' | 'none';
export const PROVENANCE_LABELS: Record<Provenance, string> = {
  player: 'вказав гравець',
  experiment: 'угоди прив\'язані до торгового експерименту',
  walletType: 'за типом запису гаманця ESI',
  itemType: 'за категорією предмета (SDE)',
  none: 'доказів немає',
};

export interface Classification {
  activity: Activity;
  provenance: Provenance;
  /** How sure the classification is; manual and experiment links are confirmed. */
  confidence: Confidence;
  reason: string;
  /** What the evidence suggests when it is not enough to decide. Never counted as decided. */
  suggested: Activity | null;
}

/** Item category and group from static data; null when unknown. */
export type ItemClass = (typeId: number) => { group: string; category: string } | null;

export const PLEX_TYPE_IDS: ReadonlySet<number> = new Set([44992]);
/** Large and Small Skill Injector, Skill Extractor (checked in public/sde.json). */
export const NES_ITEM_TYPE_IDS: ReadonlySet<number> = new Set([40520, 45635, 40519]);

const EXPLORATION_GROUPS = new Set(['Decryptors', 'Datacores', 'Ancient Salvage', 'Sleeper Components']);

/** What a sale of an item with no known purchase most likely came from. */
export function classifyAcquired(typeId: number, item: ItemClass): Classification {
  if (PLEX_TYPE_IDS.has(typeId)) return { activity: 'plex', provenance: 'itemType', confidence: 'confirmed', reason: 'PLEX', suggested: null };
  const c = item(typeId);
  if (!c) return { activity: 'unknown', provenance: 'none', confidence: 'incomplete', reason: 'Предмета немає в статичних даних.', suggested: null };
  const by = (activity: Activity, reason: string): Classification => ({ activity, provenance: 'itemType', confidence: 'estimated', reason, suggested: null });
  if (c.category === 'Asteroid') return c.group === 'Ice' ? by('ice', 'Лід без відомої купівлі') : by('ore', 'Руда без відомої купівлі');
  if (c.group === 'Harvestable Cloud' || c.group === 'Compressed Gas') return by('gas', 'Газ без відомої купівлі');
  if (c.category === 'Planetary Commodities' || c.category === 'Planetary Resources') return by('planetary', 'Планетарна продукція без відомої купівлі');
  if (EXPLORATION_GROUPS.has(c.group)) return by('exploration', `${c.group}: здобич дослідження`);
  return { activity: 'unknown', provenance: 'none', confidence: 'incomplete', reason: 'Купівлі в історії гаманця немає: походження невідоме.', suggested: 'liquidation' };
}

/** Wallet entries other than market trades and their fees. Capital moves get null: they are neither income nor cost. */
export function classifyEntry(e: WalletEntry): Classification | null {
  const r = e.refType;
  const w = (activity: Activity, reason: string): Classification => ({ activity, provenance: 'walletType', confidence: 'confirmed', reason, suggested: null });
  if (r === 'market_transaction' || r === 'market_escrow' || r === 'brokers_fee' || r === 'transaction_tax') return null;
  if (/^contract_|donation|player_trading|corporation_account_withdrawal|account_withdrawal|cash_out/.test(r) && !/fee|tax/.test(r)) return null;
  if (/bounty|ess_|agent_mission|mission_reward|incursion|corporate_reward/.test(r)) return w('pve', r);
  if (/reaction/.test(r)) return w('reactions', r);
  if (/industry|manufactur|reprocessing|copying|researching|invention|reverse_engineering/.test(r)) return w('manufacturing', r);
  if (/^planetary_/.test(r)) return w('planetary', r);
  if (/insurance/.test(r)) return w('other', r);
  return { activity: 'other', provenance: 'walletType', confidence: 'confirmed', reason: r, suggested: null };
}

// ---------- player notes

export type DispositionKind = 'consumed' | 'transferred' | 'lost' | 'personal' | 'sold';
export const DISPOSITION_LABELS: Record<DispositionKind | 'available' | 'fitted' | 'cargo' | 'listed' | 'other' | 'unknown', string> = {
  available: 'В ангарі',
  fitted: 'Встановлено на корабель',
  cargo: 'У трюмі',
  listed: 'Виставлено на продаж',
  other: 'В інших відсіках і контейнерах',
  personal: 'Для власного використання',
  consumed: 'Використано',
  transferred: 'Передано',
  lost: 'Втрачено або знищено',
  sold: 'Продано поза ринком (контракт)',
  unknown: 'Невідомо куди поділося',
};
export interface Disposition { qty: number; kind: DispositionKind; at: number; note: string }

/** What the player confirmed. Stored apart from synchronized data, which stays untouched. */
export interface LedgerNotes {
  /** Activity of every trade cycle of an item, by type id. */
  typeRules: Record<string, Activity>;
  /** Activity of one cycle, by cycle key. Wins over a type rule. */
  cycles: Record<string, Activity>;
  /** Activity of one wallet journal entry, by entry id. */
  entries: Record<string, Activity>;
  /** Where units missing from the assets went, by type id. */
  dispositions: Record<string, Disposition[]>;
}
export const EMPTY_NOTES: LedgerNotes = { typeRules: {}, cycles: {}, entries: {}, dispositions: {} };

const isAct = (v: unknown): v is Activity => typeof v === 'string' && Object.hasOwn(ACTIVITY_LABELS, v);
const DISP = new Set<DispositionKind>(['consumed', 'transferred', 'lost', 'personal', 'sold']);
export function readLedgerNotes(v: unknown): LedgerNotes {
  const r = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  const map = (x: unknown, key: (k: string) => boolean) =>
    Object.fromEntries(Object.entries(x && typeof x === 'object' ? (x as Record<string, unknown>) : {}).filter(([k, a]) => key(k) && isAct(a)).slice(0, 5000)) as Record<string, Activity>;
  const id = (k: string) => /^\d{1,19}$/.test(k);
  const dispositions: Record<string, Disposition[]> = {};
  for (const [k, list] of Object.entries(r.dispositions && typeof r.dispositions === 'object' ? (r.dispositions as Record<string, unknown>) : {})) {
    if (!id(k) || !Array.isArray(list)) continue;
    const ok = list.flatMap((d): Disposition[] => {
      const x = d && typeof d === 'object' ? (d as Record<string, unknown>) : {};
      return Number.isSafeInteger(x.qty) && (x.qty as number) > 0 && DISP.has(x.kind as DispositionKind) && typeof x.at === 'number'
        ? [{ qty: x.qty as number, kind: x.kind as DispositionKind, at: x.at, note: typeof x.note === 'string' ? x.note.slice(0, 300) : '' }]
        : [];
    });
    if (ok.length) dispositions[k] = ok.slice(0, 100);
  }
  return { typeRules: map(r.typeRules, id), cycles: map(r.cycles, (k) => /^(exp|hist):[\w:-]{1,200}$/.test(k)), entries: map(r.entries, id), dispositions };
}

// ---------- trade cycles

export interface CycleSale {
  transactionId: number;
  date: number;
  qty: number;
  /** Units sold from purchases of this cycle. */
  matchedQty: number;
  /** Proceeds of the matched units. */
  gross: number;
  cost: number;
  /** Tax record of the whole sale; null when the journal has none. */
  tax: TaxOfSale | null;
  /** Tax share of the matched units: from the record, or estimated at the rate when the record is missing. */
  taxOfMatched: number;
  taxEstimated: boolean;
}

export interface TradeCycle {
  key: string;
  typeId: number;
  source: 'experiment' | 'history';
  experiment: { id: string; name: string; tradeId: string; tradeName: string } | null;
  start: number;
  /** Null while units of the cycle are still held. */
  end: number | null;
  durationMs: number;
  buyTransactionIds: number[];
  sellTransactionIds: number[];
  /** Orders whose broker fee was tied to this cycle. */
  orderIds: number[];
  boughtQty: number;
  acquisitionCost: number;
  soldQty: number;
  matchedQty: number;
  /** Units sold beyond the purchases of the cycle: their cost is unknown. Only in experiment cycles. */
  unmatchedQty: number;
  sales: CycleSale[];
  grossRevenue: number;
  matchedCost: number;
  salesTax: { recorded: number; estimated: number; missingSales: number; rate: number };
  brokerFees: {
    /** Fees tied to an order of this item at the second it was placed or changed. Placing and relisting are not told apart by ESI. */
    buy: number;
    sell: number;
    /** Share of the buy-side fees that falls on sold units (the rest stays with the inventory). */
    buyApplicable: number;
    /** Share of broker fees that could not be tied to any item, split by the turnover of each day. */
    allocated: number;
  };
  /** Every cost already paid in this cycle: purchases, all fees and taxes. */
  expensesIncurred: number;
  totalTradingCosts: number;
  /** Gross − cost of sold units − recorded tax − tied broker fees (applicable share). */
  confirmedSubtotal: number;
  /** Estimated tax for sales without a record and the allocated unattributed broker fees, negative. */
  estimatedAdjustment: number;
  realizedNet: number;
  netPerUnit: number | null;
  /** Cost of sold units plus the buy-side broker fees that fall on them. */
  investedCapital: number;
  roi: number | null;
  /** ROI divided by the days the cycle ran (at least one hour counted). */
  roiPerDay: number | null;
  remainingQty: number;
  remainingCost: number;
  confidence: Confidence;
  missing: string[];
  estimates: string[];
  classification: Classification;
}

export interface AcquiredSale {
  transactionId: number;
  typeId: number;
  date: number;
  qty: number;
  gross: number;
  tax: TaxOfSale | null;
  classification: Classification;
}

export interface LedgerInput {
  transactions: readonly WalletTransaction[];
  journal: readonly WalletEntry[];
  /** Open orders and order history. */
  orders: readonly CharOrder[];
  experiments: readonly Experiment[];
  notes: LedgerNotes;
  method: CostMethod;
  /** Percent, used only to estimate a missing tax; the estimate is labelled. */
  salesTaxRate: number;
  item: ItemClass;
  now: number;
}

export interface Ledger {
  method: CostMethod;
  cycles: TradeCycle[];
  acquired: AcquiredSale[];
  brokerFees: BrokerFee[];
  /** Broker fees tied to an item but to none of its cycles (for example an order of units bought before the history). */
  itemFees: { typeId: number; amount: number; entryIds: number[] }[];
  /** Broker fees that could not be tied to anything and fell on a day without trades. */
  unallocatedFees: number;
  /** Fees of `itemFees` and `unallocatedFees`, each once, for results by period. */
  looseFees: BrokerFee[];
  /** Every personal market purchase: capital put into goods, by date. */
  purchases: { transactionId: number; typeId: number; date: number; value: number }[];
  /** Transactions linked to more than one experiment trade: only the first link counts. */
  conflicts: { transactionId: number; kept: string; ignored: string }[];
  /** Links to transactions the wallet no longer has (ESI keeps about 30 days). */
  staleLinks: number;
  skippedCorporate: number;
  warnings: string[];
}

interface Lot { txId: number; qty: number; cost: number }
/** A sale split between a cycle and an acquired part keeps the size of the whole transaction. */
type Tx = WalletTransaction & { fullQty?: number };

const DAY = 86_400_000;
const dayOf = (t: number) => Math.floor(t / DAY);

export function buildLedger(x: LedgerInput): Ledger {
  const taxes = attributeTaxes(x.transactions, x.journal);
  const fees = attributeBrokerFees(x.journal, x.orders);
  const personal = x.transactions.filter((t) => t.isPersonal);
  const skippedCorporate = x.transactions.length - personal.length;
  const byId = new Map(personal.map((t) => [t.id, t]));
  const used = new Map<number, string>();
  const conflicts: Ledger['conflicts'] = [];
  let staleLinks = 0;
  const cycles: TradeCycle[] = [];
  const acquired: AcquiredSale[] = [];
  const warnings: string[] = [];

  // 1. Cycles of trading experiments: exactly the transactions the player linked.
  for (const e of x.experiments) {
    for (const tr of e.trades) {
      const label = `${e.name} / ${tr.name}`;
      const own: WalletTransaction[] = [];
      for (const id of tr.txIds) {
        const t = byId.get(id);
        if (!t) {
          staleLinks++;
          continue;
        }
        const prev = used.get(id);
        if (prev) {
          conflicts.push({ transactionId: id, kept: prev, ignored: label });
          continue;
        }
        if (t.typeId !== tr.typeId) {
          warnings.push(`Угода ${id} іншого предмета, ніж «${tr.name}», і в експеримент не зарахована.`);
          continue;
        }
        used.set(id, label);
        own.push(t);
      }
      if (!own.length) continue;
      const c = runCycle(`exp:${e.id}:${tr.id}`, tr.typeId, own, taxes, x, 'experiment');
      c.experiment = { id: e.id, name: e.name, tradeId: tr.id, tradeName: tr.name };
      cycles.push(c);
    }
  }

  // 2. Everything else, item by item: a cycle runs from the first purchase until nothing is held.
  const rest = new Map<number, WalletTransaction[]>();
  for (const t of personal) if (!used.has(t.id)) rest.set(t.typeId, [...(rest.get(t.typeId) ?? []), t]);
  for (const [typeId, list] of rest) {
    list.sort((a, b) => a.date - b.date || a.id - b.id);
    let open: Tx[] = [];
    let held = 0;
    const close = () => {
      if (open.length) cycles.push(runCycle(`hist:${typeId}:${open[0]!.id}`, typeId, open, taxes, x, 'history'));
      open = [];
    };
    for (const t of list) {
      if (t.isBuy) {
        open.push(t);
        held += t.qty;
        continue;
      }
      if (held === 0) {
        acquired.push(acquiredSale(t, t.qty, taxes, x));
        continue;
      }
      const take = Math.min(held, t.qty);
      // The part beyond what is held came from elsewhere; split the sale so each part is counted once.
      if (take < t.qty) {
        open.push({ ...t, qty: take, fullQty: t.qty });
        acquired.push(acquiredSale(t, t.qty - take, taxes, x));
      } else open.push(t);
      held -= take;
      if (held === 0) close();
    }
    close();
  }

  // 3. Broker fees: tied ones go to a cycle of their item, the rest are split by the day's turnover.
  const itemFees = new Map<number, { amount: number[]; ids: number[] }>();
  const loose: BrokerFee[] = [];
  const byType = new Map<number, TradeCycle[]>();
  for (const c of cycles) byType.set(c.typeId, [...(byType.get(c.typeId) ?? []), c]);
  for (const list of byType.values()) list.sort((a, b) => Number(b.source === 'experiment') - Number(a.source === 'experiment') || a.start - b.start);
  const pending = new Map<TradeCycle, { buy: number[]; sell: number[]; allocated: number[] }>();
  const bucket = (c: TradeCycle) => {
    let b = pending.get(c);
    if (!b) pending.set(c, (b = { buy: [], sell: [], allocated: [] }));
    return b;
  };
  for (const f of fees) {
    if (f.typeId === null) {
      loose.push(f);
      continue;
    }
    const list = byType.get(f.typeId) ?? [];
    const until = (c: TradeCycle) => c.end ?? Number.POSITIVE_INFINITY;
    const hit = f.isBuy
      ? list.find((c) => until(c) >= f.date && c.buyTransactionIds.some((id) => (byId.get(id)?.date ?? 0) >= f.date - 1000))
      : list.find((c) => c.start <= f.date + 1000 && until(c) >= f.date) ?? [...list].reverse().find((c) => c.start <= f.date);
    if (!hit) {
      const g = itemFees.get(f.typeId) ?? { amount: [], ids: [] };
      g.amount.push(f.amount);
      g.ids.push(f.entryId);
      itemFees.set(f.typeId, g);
      continue;
    }
    (f.isBuy ? bucket(hit).buy : bucket(hit).sell).push(f.amount);
    if (f.orderId !== null && !hit.orderIds.includes(f.orderId)) hit.orderIds.push(f.orderId);
  }
  let unallocated: number[] = [];
  const looseFees: BrokerFee[] = fees.filter((f) => f.typeId !== null && itemFees.get(f.typeId)?.ids.includes(f.entryId));
  const turnover = new Map<number, Map<TradeCycle, number[]>>();
  for (const c of cycles) {
    for (const id of [...c.buyTransactionIds, ...c.sellTransactionIds]) {
      const t = byId.get(id);
      if (!t) continue;
      const d = turnover.get(dayOf(t.date)) ?? new Map<TradeCycle, number[]>();
      d.set(c, [...(d.get(c) ?? []), lineValue(t.unitPrice, t.qty)]);
      turnover.set(dayOf(t.date), d);
    }
  }
  const looseByDay = new Map<number, number[]>();
  for (const f of loose) looseByDay.set(dayOf(f.date), [...(looseByDay.get(dayOf(f.date)) ?? []), f.amount]);
  for (const [day, amounts] of looseByDay) {
    const d = turnover.get(day);
    if (!d || !d.size) {
      unallocated = [...unallocated, ...amounts];
      looseFees.push(...loose.filter((f) => dayOf(f.date) === day));
      continue;
    }
    const list = [...d.keys()];
    const parts = allocateIsk(sumIsk(amounts), list.map((c) => sumIsk(d.get(c)!)));
    list.forEach((c, i) => bucket(c).allocated.push(parts[i]!));
  }
  for (const c of cycles) finishCycle(c, pending.get(c) ?? { buy: [], sell: [], allocated: [] }, x);

  // 4. Classification of every cycle.
  for (const c of cycles) c.classification = classifyCycle(c, x.notes);
  for (const a of acquired) {
    const manual = x.notes.typeRules[a.typeId];
    if (manual) a.classification = { activity: manual, provenance: 'player', confidence: 'confirmed', reason: 'Правило гравця для предмета', suggested: null };
  }
  if (conflicts.length) warnings.push(`${conflicts.length} угод прив'язано до кількох експериментів; враховано лише перший зв'язок.`);
  if (staleLinks) warnings.push(`${staleLinks} прив'язаних угод уже немає в гаманці ESI (він зберігає близько 30 днів): ці експерименти рахуються без них.`);
  cycles.sort((a, b) => b.start - a.start);
  return {
    method: x.method, cycles, acquired: acquired.sort((a, b) => b.date - a.date), brokerFees: fees,
    itemFees: [...itemFees.entries()].map(([typeId, g]) => ({ typeId, amount: sumIsk(g.amount), entryIds: g.ids })),
    unallocatedFees: sumIsk(unallocated), looseFees,
    purchases: personal.filter((t) => t.isBuy).map((t) => ({ transactionId: t.id, typeId: t.typeId, date: t.date, value: lineValue(t.unitPrice, t.qty) })), conflicts, staleLinks, skippedCorporate, warnings,
  };
}

function acquiredSale(t: WalletTransaction, qty: number, taxes: Map<number, TaxOfSale>, x: LedgerInput): AcquiredSale {
  const whole = lineValue(t.unitPrice, t.qty);
  const tax = taxes.get(t.id) ?? null;
  return {
    transactionId: t.id, typeId: t.typeId, date: t.date, qty, gross: prorate(whole, qty, t.qty),
    tax: tax && qty < t.qty ? { ...tax, amount: prorate(tax.amount, qty, t.qty) } : tax,
    classification: classifyAcquired(t.typeId, x.item),
  };
}

/** Matches sales with purchases inside one cycle (FIFO or average cost). Fees are added later. */
function runCycle(key: string, typeId: number, txs: readonly Tx[], taxes: Map<number, TaxOfSale>, x: LedgerInput, source: TradeCycle['source']): TradeCycle {
  const list = [...txs].sort((a, b) => a.date - b.date || a.id - b.id);
  const lots: Lot[] = [];
  const sales: CycleSale[] = [];
  let unmatched = 0;
  for (const t of list) {
    const value = lineValue(t.unitPrice, t.qty);
    if (t.isBuy) {
      if (x.method === 'wac' && lots.length) {
        lots[0]!.qty += t.qty;
        lots[0]!.cost = sumIsk([lots[0]!.cost, value]);
      } else lots.push({ txId: t.id, qty: t.qty, cost: value });
      continue;
    }
    let left = t.qty;
    let cost = 0;
    while (left > 0 && lots.length) {
      const lot = lots[0]!;
      const take = Math.min(left, lot.qty);
      const part = prorate(lot.cost, take, lot.qty);
      cost = sumIsk([cost, part]);
      lot.cost = diffIsk(lot.cost, part);
      lot.qty -= take;
      left -= take;
      if (lot.qty === 0) lots.shift();
    }
    unmatched += left;
    // The whole transaction, even when only a part of it is in this cycle, carries the tax record.
    const full = t.fullQty ?? t.qty;
    const tax = taxes.get(t.id) ?? null;
    const matched = t.qty - left;
    const grossMatched = matched > 0 ? prorate(value, matched, t.qty) : 0;
    const taxOfMatched = matched === 0 ? 0 : tax ? prorate(tax.amount, matched, full) : taxOn(grossMatched, x.salesTaxRate);
    sales.push({ transactionId: t.id, date: t.date, qty: t.qty, matchedQty: matched, gross: grossMatched, cost, tax, taxOfMatched, taxEstimated: matched > 0 && !tax });
  }
  const buys = list.filter((t) => t.isBuy);
  const sells = list.filter((t) => !t.isBuy);
  const boughtQty = buys.reduce((s, t) => s + t.qty, 0);
  const soldQty = sells.reduce((s, t) => s + t.qty, 0);
  const remainingQty = lots.reduce((s, l) => s + l.qty, 0);
  const start = list[0]!.date;
  const end = remainingQty === 0 ? list.at(-1)!.date : null;
  return {
    key, typeId, source, experiment: null, start, end, durationMs: Math.max(0, (end ?? x.now) - start),
    buyTransactionIds: buys.map((t) => t.id), sellTransactionIds: sells.map((t) => t.id), orderIds: [],
    boughtQty, acquisitionCost: sumIsk(buys.map((t) => lineValue(t.unitPrice, t.qty))), soldQty, matchedQty: soldQty - unmatched, unmatchedQty: unmatched, sales,
    grossRevenue: sumIsk(sales.map((s) => s.gross)), matchedCost: sumIsk(sales.map((s) => s.cost)),
    salesTax: { recorded: 0, estimated: 0, missingSales: 0, rate: x.salesTaxRate },
    brokerFees: { buy: 0, sell: 0, buyApplicable: 0, allocated: 0 },
    expensesIncurred: 0, totalTradingCosts: 0, confirmedSubtotal: 0, estimatedAdjustment: 0, realizedNet: 0, netPerUnit: null, investedCapital: 0, roi: null, roiPerDay: null,
    remainingQty, remainingCost: sumIsk(lots.map((l) => l.cost)), confidence: 'confirmed', missing: [], estimates: [],
    classification: { activity: 'unknown', provenance: 'none', confidence: 'incomplete', reason: '', suggested: null },
  };
}

function finishCycle(c: TradeCycle, f: { buy: number[]; sell: number[]; allocated: number[] }, x: LedgerInput): void {
  const recorded = sumIsk(c.sales.filter((s) => !s.taxEstimated).map((s) => s.taxOfMatched));
  const estimated = sumIsk(c.sales.filter((s) => s.taxEstimated).map((s) => s.taxOfMatched));
  const missingSales = c.sales.filter((s) => s.taxEstimated).length;
  const buy = sumIsk(f.buy);
  const sell = sumIsk(f.sell);
  const allocated = sumIsk(f.allocated);
  const buyApplicable = c.boughtQty > 0 && c.matchedQty > 0 ? prorate(buy, Math.min(c.matchedQty, c.boughtQty), c.boughtQty) : 0;
  c.salesTax = { recorded, estimated, missingSales, rate: x.salesTaxRate };
  c.brokerFees = { buy, sell, buyApplicable, allocated };
  c.expensesIncurred = sumIsk([c.acquisitionCost, buy, sell, allocated, recorded]);
  c.confirmedSubtotal = diffIsk(c.grossRevenue, sumIsk([c.matchedCost, recorded, buyApplicable, sell]));
  c.estimatedAdjustment = -sumIsk([estimated, allocated]);
  c.realizedNet = sumIsk([c.confirmedSubtotal, c.estimatedAdjustment]);
  c.totalTradingCosts = sumIsk([recorded, estimated, buyApplicable, sell, allocated]);
  c.netPerUnit = c.matchedQty > 0 ? prorate(c.realizedNet, 1, c.matchedQty) : null;
  c.investedCapital = sumIsk([c.matchedCost, buyApplicable]);
  const roi = ratioIsk(c.realizedNet, c.investedCapital);
  c.roi = roi === null || c.matchedQty === 0 ? null : roi * 100;
  c.roiPerDay = c.roi === null ? null : c.roi / Math.max(1 / 24, c.durationMs / DAY);
  const missing: string[] = [];
  const estimates: string[] = [];
  if (missingSales) missing.push(`${missingSales} продажів без запису податку в журналі гаманця.`);
  if (missingSales) estimates.push(`Податок для них оцінено за ставкою ${x.salesTaxRate}% з налаштувань: ${estimated} ISK.`);
  if (c.unmatchedQty) missing.push(`${c.unmatchedQty} од. продано понад прив'язані купівлі: їхня собівартість невідома.`);
  if (allocated) estimates.push(`Брокерські комісії без прив'язки до предмета розподілено пропорційно обороту дня: ${allocated} ISK.`);
  if (c.sales.some((s) => s.tax?.link === 'shared')) estimates.push('Податок кількох угод однієї секунди поділено пропорційно сумі угоди.');
  if (c.sellTransactionIds.length && !c.orderIds.length && !allocated) missing.push('Жодної брокерської комісії не прив\'язано: якщо торгували ордерами, комісії могли не потрапити в розрахунок.');
  c.missing = missing;
  c.estimates = estimates;
  c.confidence = worst(
    missingSales || c.unmatchedQty ? 'incomplete' : 'confirmed',
    allocated || c.sales.some((s) => s.tax?.link === 'shared') ? 'estimated' : 'confirmed',
  );
}

function classifyCycle(c: TradeCycle, notes: LedgerNotes): Classification {
  const manual = notes.cycles[c.key] ?? notes.typeRules[c.typeId];
  if (manual) return { activity: manual, provenance: 'player', confidence: 'confirmed', reason: notes.cycles[c.key] ? 'Гравець позначив цей цикл' : 'Правило гравця для предмета', suggested: null };
  if (c.source === 'experiment') return { activity: 'trading', provenance: 'experiment', confidence: 'confirmed', reason: `Експеримент «${c.experiment?.name ?? ''}»`, suggested: null };
  if (PLEX_TYPE_IDS.has(c.typeId)) return { activity: 'plex', provenance: 'itemType', confidence: 'confirmed', reason: 'PLEX', suggested: null };
  if (NES_ITEM_TYPE_IDS.has(c.typeId)) return { activity: 'unknown', provenance: 'itemType', confidence: 'incomplete', reason: 'Інжектор або екстрактор навичок: купують і для себе, і на перепродаж.', suggested: c.soldQty ? 'trading' : 'personal' };
  if (c.soldQty === 0) return { activity: 'unknown', provenance: 'none', confidence: 'incomplete', reason: 'Куплено, ще не продано.', suggested: null };
  return { activity: 'unknown', provenance: 'none', confidence: 'incomplete', reason: 'Куплено й продано на ринку. Це ще не доказ торгівлі: підтвердьте.', suggested: 'trading' };
}

// ---------- inventory reconciliation

export interface InventoryRow {
  typeId: number;
  /** Units still held according to known purchases and sales. */
  accountingQty: number;
  accountingCost: number;
  /** Where the units physically are; null when assets were not synchronized. */
  physical: { available: number; fitted: number; cargo: number; other: number; listed: number } | null;
  physicalQty: number | null;
  /** Units the player said went elsewhere. */
  disposed: { kind: DispositionKind; qty: number }[];
  /** Accounting units neither in the assets nor explained. Never assigned a fate by NEXORA. */
  unexplainedQty: number | null;
  /** Cost of the units really present, from the newest purchases. */
  backedCost: number | null;
  /** Cost of unexplained units. */
  phantomCost: number | null;
  status: 'ok' | 'phantom' | 'more' | 'nodata';
}

const FITTED = /^(HiSlot|MedSlot|LoSlot|RigSlot|SubSystemSlot)/;

/** Compares bookkeeping inventory with ESI assets and sell orders. Nothing is changed or guessed. */
export function reconcileInventory(ledger: Ledger, assets: readonly Asset[] | null, openOrders: readonly CharOrder[], notes: LedgerNotes): InventoryRow[] {
  const acc = new Map<number, { qty: number; cost: number[] }>();
  for (const c of ledger.cycles) {
    if (!c.remainingQty) continue;
    const a = acc.get(c.typeId) ?? { qty: 0, cost: [] };
    a.qty += c.remainingQty;
    a.cost.push(c.remainingCost);
    acc.set(c.typeId, a);
  }
  const phys = new Map<number, { available: number; fitted: number; cargo: number; other: number; listed: number }>();
  const p = (id: number) => {
    let v = phys.get(id);
    if (!v) phys.set(id, (v = { available: 0, fitted: 0, cargo: 0, other: 0, listed: 0 }));
    return v;
  };
  for (const a of assets ?? []) {
    if (!acc.has(a.typeId)) continue;
    const v = p(a.typeId);
    if (a.locationFlag === 'Hangar' && a.locationType !== 'item') v.available += a.qty;
    else if (FITTED.test(a.locationFlag)) v.fitted += a.qty;
    else if (a.locationFlag === 'Cargo') v.cargo += a.qty;
    else v.other += a.qty;
  }
  for (const o of openOrders) if (!o.isBuy && !o.isCorporation && o.state === 'open' && acc.has(o.typeId)) p(o.typeId).listed += o.volumeRemain;
  return [...acc.entries()].map(([typeId, a]): InventoryRow => {
    const accountingCost = sumIsk(a.cost);
    const disposedList = notes.dispositions[typeId] ?? [];
    const disposed = (['consumed', 'transferred', 'lost', 'personal', 'sold'] as DispositionKind[]).map((kind) => ({ kind, qty: disposedList.filter((d) => d.kind === kind).reduce((s, d) => s + d.qty, 0) })).filter((d) => d.qty > 0);
    const disposedQty = disposed.filter((d) => d.kind !== 'personal').reduce((s, d) => s + d.qty, 0);
    if (!assets) return { typeId, accountingQty: a.qty, accountingCost, physical: null, physicalQty: null, disposed, unexplainedQty: null, backedCost: null, phantomCost: null, status: 'nodata' };
    const v = phys.get(typeId) ?? { available: 0, fitted: 0, cargo: 0, other: 0, listed: 0 };
    const physicalQty = v.available + v.fitted + v.cargo + v.other + v.listed;
    const present = Math.min(a.qty, physicalQty);
    const unexplained = Math.max(0, a.qty - physicalQty - disposedQty);
    return {
      typeId, accountingQty: a.qty, accountingCost, physical: v, physicalQty, disposed, unexplainedQty: unexplained,
      backedCost: a.qty ? prorate(accountingCost, present, a.qty) : 0,
      phantomCost: a.qty ? prorate(accountingCost, Math.min(unexplained, a.qty), a.qty) : 0,
      status: unexplained > 0 ? 'phantom' : physicalQty > a.qty ? 'more' : 'ok',
    };
  }).sort((x, y) => (y.phantomCost ?? 0) - (x.phantomCost ?? 0) || y.accountingCost - x.accountingCost);
}

// ---------- results by activity

export interface ActivityLine {
  activity: Activity;
  income: number;
  expenses: number;
  net: number;
  confidence: Confidence;
  /** What the line is made of, for the player and the AI export. */
  parts: { label: string; amount: number; confidence: Confidence }[];
}

export interface PeriodResult {
  from: number;
  to: number;
  lines: ActivityLine[];
  /** Results whose activity is not decided; never added to trading. */
  unclassified: { cycles: number; acquiredSales: number; entries: number };
  /** Contracts, transfers, donations: money moved, nothing earned or spent. */
  capitalMoves: { in: number; out: number; count: number };
  /** Market purchases made in the period: capital put into goods, not an expense. Their cost counts when sold or used up. */
  purchasesHeld: number;
  net: number;
  confidence: Confidence;
  partial: boolean;
}

/**
 * Income and expenses of [from, to) by activity. Trade results fall on the day of each sale; fees on
 * the day they were paid. Player notes on wallet entries win over the reference type.
 */
export function resultsByActivity(l: Ledger, journal: readonly WalletEntry[], notes: LedgerNotes, from: number, to: number, oldestKnown: number | null): PeriodResult {
  const lines = new Map<Activity, { inc: number[]; exp: number[]; parts: ActivityLine['parts']; conf: Confidence[] }>();
  const line = (a: Activity) => {
    let v = lines.get(a);
    if (!v) lines.set(a, (v = { inc: [], exp: [], parts: [], conf: [] }));
    return v;
  };
  const inside = (t: number) => t >= from && t < to;
  const unclassified = { cycles: 0, acquiredSales: 0, entries: 0 };
  for (const c of l.cycles) {
    const r = cycleResultBetween(c, from, to);
    if (!r) continue;
    const a = c.classification.activity;
    if (a === 'unknown') unclassified.cycles++;
    const v = line(a);
    v.inc.push(r.gross);
    v.exp.push(r.cost, r.tax, r.fees);
    const conf = worst(c.confidence, c.classification.confidence === 'confirmed' ? 'confirmed' : 'estimated');
    v.parts.push({ label: `Цикл ${c.key}`, amount: r.net, confidence: conf });
    v.conf.push(conf);
  }
  for (const s of l.acquired.filter((x) => inside(x.date))) {
    const a = s.classification.activity;
    if (a === 'unknown' || a === 'liquidation') unclassified.acquiredSales += a === 'unknown' ? 1 : 0;
    const v = line(a);
    const tax = s.tax?.amount ?? null;
    v.inc.push(s.gross);
    if (tax !== null) v.exp.push(tax);
    // Mined, harvested or looted goods cost nothing in ISK; for anything else the cost is unknown.
    const free = ['ore', 'ice', 'gas', 'exploration', 'pve', 'planetary'].includes(a);
    const conf = worst(tax === null ? 'incomplete' : 'confirmed', free ? s.classification.confidence : 'incomplete');
    v.parts.push({ label: `Продаж ${s.transactionId} без відомої купівлі`, amount: diffIsk(s.gross, tax ?? 0), confidence: conf });
    v.conf.push(conf);
  }
  const capitalMoves = { in: [] as number[], out: [] as number[], count: 0 };
  for (const e of journal.filter((x) => inside(x.date))) {
    const manual = notes.entries[e.id];
    const c = manual ? { activity: manual, provenance: 'player' as const, confidence: 'confirmed' as const, reason: '', suggested: null } : classifyEntry(e);
    if (!c) {
      if (e.refType !== 'market_transaction' && e.refType !== 'market_escrow' && e.refType !== 'brokers_fee' && e.refType !== 'transaction_tax') {
        (e.amount >= 0 ? capitalMoves.in : capitalMoves.out).push(Math.abs(e.amount));
        capitalMoves.count++;
      }
      continue;
    }
    if (c.activity === 'other' && !manual) unclassified.entries++;
    const v = line(c.activity);
    (e.amount >= 0 ? v.inc : v.exp).push(Math.abs(e.amount));
    v.parts.push({ label: e.refType, amount: e.amount, confidence: 'confirmed' });
    v.conf.push('confirmed');
  }
  // Broker fees that fit no cycle: a market cost, but of no known activity unless the item has a rule.
  for (const f of l.looseFees.filter((x) => inside(x.date))) {
    const rule = f.typeId === null ? undefined : notes.typeRules[f.typeId];
    const v = line(rule ?? 'unknown');
    v.exp.push(f.amount);
    v.parts.push({ label: f.typeId === null ? 'Брокерська комісія без прив\'язки' : `Брокерська комісія ордера типу ${f.typeId} поза циклами`, amount: -f.amount, confidence: 'estimated' });
    v.conf.push('estimated');
  }
  // Units the player marked as used up are an expense of the day they were marked.
  for (const [typeId, list] of Object.entries(notes.dispositions)) {
    for (const d of list.filter((x) => inside(x.at) && (x.kind === 'consumed' || x.kind === 'lost'))) {
      const cost = unitCostOf(l, Number(typeId), d.qty);
      const a: Activity = PLEX_TYPE_IDS.has(Number(typeId)) ? 'plex' : 'personal';
      const v = line(a);
      if (cost === null) {
        v.parts.push({ label: `${d.qty} од. типу ${typeId}: ${DISPOSITION_LABELS[d.kind]}, собівартість невідома`, amount: 0, confidence: 'incomplete' });
        v.conf.push('incomplete');
        continue;
      }
      v.exp.push(cost);
      v.parts.push({ label: `${d.qty} од. типу ${typeId}: ${DISPOSITION_LABELS[d.kind]}`, amount: -cost, confidence: 'confirmed' });
      v.conf.push('confirmed');
    }
  }
  const purchasesHeld = sumIsk(l.purchases.filter((x) => inside(x.date)).map((x) => x.value));
  const out: ActivityLine[] = ACTIVITIES.flatMap((a) => {
    const v = lines.get(a);
    if (!v) return [];
    const income = sumIsk(v.inc);
    const expenses = sumIsk(v.exp);
    return [{ activity: a, income, expenses, net: diffIsk(income, expenses), confidence: worst(...v.conf), parts: v.parts }];
  });
  const partial = oldestKnown === null || oldestKnown > from;
  return {
    from, to, lines: out, unclassified, capitalMoves: { in: sumIsk(capitalMoves.in), out: sumIsk(capitalMoves.out), count: capitalMoves.count }, purchasesHeld,
    net: sumIsk(out.map((x) => x.net)), confidence: worst(...out.map((x) => x.confidence), partial ? 'incomplete' : 'confirmed'), partial,
  };
}

/**
 * Sales of a cycle inside [from, to): proceeds, cost, tax and the cycle's fees in proportion to the
 * units sold in the window. Null when the cycle sold nothing then.
 */
export function cycleResultBetween(c: TradeCycle, from: number, to: number): { gross: number; cost: number; tax: number; fees: number; net: number } | null {
  const sales = c.sales.filter((s) => s.date >= from && s.date < to && s.matchedQty > 0);
  if (!sales.length) return null;
  const gross = sumIsk(sales.map((s) => s.gross));
  const cost = sumIsk(sales.map((s) => s.cost));
  const tax = sumIsk(sales.map((s) => s.taxOfMatched));
  const units = sales.reduce((s, x) => s + x.matchedQty, 0);
  const fees = c.matchedQty ? prorate(sumIsk([c.brokerFees.buyApplicable, c.brokerFees.sell, c.brokerFees.allocated]), units, c.matchedQty) : 0;
  return { gross, cost, tax, fees, net: diffIsk(gross, sumIsk([cost, tax, fees])) };
}

/** What the capital breakdown needs: goods the assets confirm, at cost, and the cycles' net of 30 days. */
export function ledgerCapital(l: Ledger, inventory: readonly InventoryRow[], now: number): { inventoryAtCost: number; realized30: number; phantomCost: number; inventoryConfirmed: boolean } {
  const backed = backedInventoryCost(inventory);
  return {
    inventoryAtCost: backed ?? sumIsk(inventory.map((r) => r.accountingCost)),
    inventoryConfirmed: backed !== null,
    phantomCost: sumIsk(inventory.map((r) => r.phantomCost)),
    realized30: sumIsk(l.cycles.map((c) => cycleResultBetween(c, now - 30 * DAY, now + 1)?.net ?? null)),
  };
}

/** Cost of `qty` units of an item from the newest purchases still held; null when not enough are known. */
function unitCostOf(l: Ledger, typeId: number, qty: number): number | null {
  const held = l.cycles.filter((c) => c.typeId === typeId && c.remainingQty > 0);
  const units = held.reduce((s, c) => s + c.remainingQty, 0);
  if (units < qty || units === 0) return null;
  return prorate(sumIsk(held.map((c) => c.remainingCost)), qty, units);
}

/** Inventory at cost for the capital breakdown: only units the assets confirm. Null without assets. */
export function backedInventoryCost(rows: readonly InventoryRow[]): number | null {
  if (rows.some((r) => r.backedCost === null)) return null;
  return sumIsk(rows.map((r) => r.backedCost));
}
