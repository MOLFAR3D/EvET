// VERITAS: NEXORA's financial engine. From the synchronized wallet (transactions and journal), the
// order history, the assets and what the player confirmed, it builds trade cycles, classifies what
// the money did and reconciles bookkeeping with what the character really owns.
//
// Rules it keeps:
// - Station trading is what the player registered in NEXORA (a trade of a trading experiment). Wallet
//   transactions are tied to it by the player or, when exactly one registered trade fits, automatically.
//   A transaction belongs to one trade at most.
// - Every other market sale is «Продаж луту та майна» and every other purchase «Загальні витрати», unless
//   stronger evidence (the player, the operations journal, the item category) says otherwise. Revenue of
//   such sales is not profit: what the item cost is not known.
// - A fee or tax is counted once. Missing data is never zero: a sale without a tax record is INCOMPLETE,
//   and an estimate (with its rate and reason) is shown beside the confirmed part, not mixed into it.
// Pure functions: time comes in as a parameter.

import { attributeBrokerFees, attributeTaxes, type BrokerFee, type TaxOfSale } from './fees';
import type { Asset, CharOrder, WalletEntry, WalletTransaction } from './capsuleer';
import { allocateIsk, diffIsk, lineValue, perUnit, prorate, ratioIsk, sumIsk, taxOn } from './finance';
import type { Experiment } from './journal';
import type { Operation } from './operations';
import type { CostMethod } from './reconcile';

// ---------- activities

export type Activity =
  | 'trading' | 'liquidation' | 'personal' | 'pve' | 'missions' | 'insurance' | 'exploration' | 'ore' | 'ice' | 'gas'
  | 'manufacturing' | 'planetary' | 'reactions' | 'plex' | 'other' | 'unknown';
export const ACTIVITY_LABELS: Record<Activity, string> = {
  trading: 'Станційна торгівля',
  liquidation: 'Продаж луту та майна',
  personal: 'Загальні витрати',
  pve: 'PvE: баунті',
  missions: 'Місії',
  insurance: 'Страховка',
  exploration: 'Дослідження космосу',
  ore: 'Видобуток руди',
  ice: 'Видобуток льоду',
  gas: 'Видобуток газу',
  manufacturing: 'Виробництво',
  planetary: 'Планетарна індустрія',
  reactions: 'Реакції',
  plex: 'Операції з PLEX',
  other: 'Інше',
  unknown: 'Невідомо',
};
export const ACTIVITIES = Object.keys(ACTIVITY_LABELS) as Activity[];

/** What the total of a line means. Only registered trading has a known cost of the goods sold. */
export const ACTIVITY_NOTES: Partial<Record<Activity, string>> = {
  trading: 'Реалізований прибуток зареєстрованих торгових угод: виручка мінус собівартість, податки й комісії.',
  liquidation: 'Продажі поза зареєстрованою торгівлею. Облікова категорія, а не доказ, що це лут. Собівартість невідома, тому це виручка мінус податки й комісії, а не прибуток.',
  personal: 'Купівлі поза зареєстрованою торгівлею та інші витрати (навички, клони, док). Купівля не стає торговим товаром лише тому, що вона є в гаманці.',
  ore: 'Виручка від продажу руди мінус податки. Походження визначено за категорією предмета, тобто оцінкою.',
  ice: 'Виручка від продажу льоду мінус податки. Походження визначено за категорією предмета.',
  gas: 'Виручка від продажу газу мінус податки. Походження визначено за категорією предмета.',
  planetary: 'Продажі продукції PI і податки митниць.',
  exploration: 'Продажі здобичі дослідження. Походження за категорією предмета або журналом операцій.',
  pve: 'Баунті NPC, ESS і податки з них.',
  missions: 'Нагороди й бонуси за час місій агентів, податки з них.',
};
/** Activities whose sales are revenue with an unknown or zero cost of goods, not profit. */
export const REVENUE_ONLY: ReadonlySet<Activity> = new Set(['liquidation', 'ore', 'ice', 'gas', 'planetary', 'exploration', 'other', 'unknown']);

export type Confidence = 'confirmed' | 'estimated' | 'incomplete';
export const CONFIDENCE_LABELS: Record<Confidence, string> = { confirmed: 'CONFIRMED', estimated: 'ESTIMATED', incomplete: 'INCOMPLETE' };
export const CONFIDENCE_HINTS: Record<Confidence, string> = {
  confirmed: 'З записів гаманця, усе зіставлено однозначно.',
  estimated: 'Частина сум розподілена, оцінена або походження визначено непрямо; метод указано.',
  incomplete: 'Бракує важливих даних: результат неповний.',
};
const worst = (...c: Confidence[]): Confidence => (c.includes('incomplete') ? 'incomplete' : c.includes('estimated') ? 'estimated' : 'confirmed');

export type Provenance = 'player' | 'experiment' | 'auto' | 'operation' | 'walletType' | 'itemType' | 'default' | 'none';
export const PROVENANCE_LABELS: Record<Provenance, string> = {
  player: 'вказав гравець',
  experiment: 'угоди прив\'язав гравець до торгової угоди NEXORA',
  auto: 'угоди автоматично зіставлено з торговою угодою NEXORA',
  operation: 'за журналом операцій',
  walletType: 'за типом запису гаманця ESI',
  itemType: 'за категорією предмета (SDE)',
  default: 'типова облікова категорія',
  none: 'доказів немає',
};

export interface Classification {
  activity: Activity;
  provenance: Provenance;
  /** How sure the classification is; the player and registered trades are confirmed, inferences estimated. */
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

/** What the item category says about the origin of a sold item; null when it says nothing. */
export function classifyByItem(typeId: number, item: ItemClass): Classification | null {
  if (PLEX_TYPE_IDS.has(typeId)) return { activity: 'plex', provenance: 'itemType', confidence: 'confirmed', reason: 'PLEX', suggested: null };
  const c = item(typeId);
  if (!c) return null;
  const by = (activity: Activity, reason: string): Classification => ({ activity, provenance: 'itemType', confidence: 'estimated', reason, suggested: null });
  if (c.category === 'Asteroid') return c.group === 'Ice' ? by('ice', 'Лід') : by('ore', 'Руда');
  if (c.group === 'Harvestable Cloud' || c.group === 'Compressed Gas') return by('gas', 'Газ');
  if (c.category === 'Planetary Commodities' || c.category === 'Planetary Resources') return by('planetary', 'Продукція PI');
  if (EXPLORATION_GROUPS.has(c.group)) return by('exploration', `${c.group}: здобич дослідження`);
  return null;
}

/** Kinds of money moved between owners: neither earned nor spent. */
export type MoveKind = 'players' | 'corporation' | 'trade' | 'contracts' | 'other';
export const MOVE_LABELS: Record<MoveKind, string> = {
  players: 'Перекази гравців і власних персонажів',
  corporation: 'Виплати з рахунку корпорації',
  trade: 'Прямий обмін між гравцями',
  contracts: 'Контракти й застави',
  other: 'Інші переміщення',
};

/** Capital moves: transfers, contracts, collateral. They change the wallet but are neither income nor cost. */
export function moveKindOf(refType: string): MoveKind | null {
  if (/fee|tax/.test(refType)) return null;
  if (refType === 'player_donation' || refType === 'agent_donation' || refType === 'gm_cash_transfer') return 'players';
  if (refType === 'corporation_account_withdrawal') return 'corporation';
  if (refType === 'player_trading') return 'trade';
  if (/^contract_|collateral|courier_mission_escrow/.test(refType)) return 'contracts';
  if (/account_withdrawal|cash_out|escrow_release/.test(refType)) return 'other';
  return null;
}

/** Wallet entries other than market trades, their fees and capital moves. Null for those. */
export function classifyEntry(e: WalletEntry): Classification | null {
  const r = e.refType;
  if (r === 'market_transaction' || r === 'market_escrow' || r === 'brokers_fee' || r === 'transaction_tax') return null;
  if (moveKindOf(r)) return null;
  const w = (activity: Activity, reason: string): Classification => ({ activity, provenance: 'walletType', confidence: 'confirmed', reason, suggested: null });
  if (/agent_mission_reward|agent_mission_time_bonus|^mission_|agent_mission_security_tax/.test(r)) return w('missions', r);
  if (/bounty|^ess_/.test(r)) return w('pve', r);
  if (/incursion|resource_wars|insurgency|campaign_objective|operation_bonus/.test(r)) return w('pve', r);
  if (/insurance/.test(r)) return w('insurance', r);
  if (/reaction/.test(r)) return w('reactions', r);
  if (/industry|manufactur|reprocessing|copying|researching|invention|reverse_engineering/.test(r)) return w('manufacturing', r);
  if (/^planetary_/.test(r)) return w('planetary', r);
  if (/skill_purchase|clone|docking_fee|kill_right_fee|security_processing_fee|lp_store|medical|asset_safety|structure_gate/.test(r)) return w('personal', r);
  return w('other', r);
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

/** Key of a trade of a trading experiment: `${experimentId}:${tradeId}`. */
export const tradeKey = (experimentId: string, tradeId: string): string => `${experimentId}:${tradeId}`;
/** Player decision for an ambiguous transaction: belongs to no registered trade. */
export const NO_TRADE = '-';

/** What the player confirmed. Stored apart from synchronized data, which stays untouched. */
export interface LedgerNotes {
  /** Activity of every transaction of an item, by type id (bulk correction). */
  typeRules: Record<string, Activity>;
  /** Activity of one group of transactions of an item, by cycle key. Wins over a type rule. */
  cycles: Record<string, Activity>;
  /** Activity of one wallet journal entry, by entry id. */
  entries: Record<string, Activity>;
  /** Activity of one wallet transaction, by transaction id. Wins over everything else. */
  transactions: Record<string, Activity>;
  /** Which registered trade an ambiguous transaction belongs to (tradeKey) or NO_TRADE, by transaction id. */
  matches: Record<string, string>;
  /** Where units missing from the assets went, by type id. */
  dispositions: Record<string, Disposition[]>;
}
export const EMPTY_NOTES: LedgerNotes = { typeRules: {}, cycles: {}, entries: {}, transactions: {}, matches: {}, dispositions: {} };

const isAct = (v: unknown): v is Activity => typeof v === 'string' && Object.hasOwn(ACTIVITY_LABELS, v);
const DISP = new Set<DispositionKind>(['consumed', 'transferred', 'lost', 'personal', 'sold']);
export function readLedgerNotes(v: unknown): LedgerNotes {
  const r = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  const obj = (x: unknown) => Object.entries(x && typeof x === 'object' ? (x as Record<string, unknown>) : {});
  const map = (x: unknown, key: (k: string) => boolean) =>
    Object.fromEntries(obj(x).filter(([k, a]) => key(k) && isAct(a)).slice(0, 20000)) as Record<string, Activity>;
  const id = (k: string) => /^\d{1,19}$/.test(k);
  const dispositions: Record<string, Disposition[]> = {};
  for (const [k, list] of obj(r.dispositions)) {
    if (!id(k) || !Array.isArray(list)) continue;
    const ok = list.flatMap((d): Disposition[] => {
      const x = d && typeof d === 'object' ? (d as Record<string, unknown>) : {};
      return Number.isSafeInteger(x.qty) && (x.qty as number) > 0 && DISP.has(x.kind as DispositionKind) && typeof x.at === 'number'
        ? [{ qty: x.qty as number, kind: x.kind as DispositionKind, at: x.at, note: typeof x.note === 'string' ? x.note.slice(0, 300) : '' }]
        : [];
    });
    if (ok.length) dispositions[k] = ok.slice(0, 100);
  }
  const matches = Object.fromEntries(obj(r.matches).filter(([k, m]) => id(k) && typeof m === 'string' && (m === NO_TRADE || /^[\w-]{1,80}:[\w-]{1,80}$/.test(m))).slice(0, 20000)) as Record<string, string>;
  return {
    typeRules: map(r.typeRules, id), cycles: map(r.cycles, (k) => /^(exp|hist):[\w:-]{1,200}$/.test(k)), entries: map(r.entries, id),
    transactions: map(r.transactions, id), matches, dispositions,
  };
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
  /** experiment: a registered NEXORA trade; history: transactions the player marked as trading. */
  source: 'experiment' | 'history';
  experiment: { id: string; name: string; tradeId: string; tradeName: string } | null;
  /** Who tied the transactions: the player (explicit links or a trading mark) or NEXORA automatically. */
  link: 'player' | 'auto';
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

/** A market transaction outside registered trading: revenue of a sale or cost of a purchase. */
export interface Flow {
  transactionId: number;
  typeId: number;
  date: number;
  side: 'sale' | 'purchase';
  qty: number;
  /** Proceeds of a sale or price paid for a purchase. */
  gross: number;
  /** Sale tax from the journal (sales only); null when the record is missing. */
  tax: TaxOfSale | null;
  /** Tax counted: the record, or an estimate at the settings rate when it is missing (labelled). */
  taxAmount: number;
  taxEstimated: boolean;
  /** Group of transactions of the item (from the first purchase until nothing is held), for bulk corrections. */
  groupKey: string;
  classification: Classification;
}

/** A broker fee outside registered trading, with the activity it is counted in. */
export interface FlowFee {
  entryId: number | null;
  date: number;
  amount: number;
  activity: Activity;
  label: string;
  /** Split by the day's turnover instead of tied to an order. */
  estimated: boolean;
}

export type TradeStatus = 'planned' | 'buyActive' | 'partAcquired' | 'acquired' | 'readyToSell' | 'sellActive' | 'partSold' | 'completed' | 'cancelled' | 'attention';
export const TRADE_STATUS_LABELS: Record<TradeStatus, string> = {
  planned: 'PLANNED', buyActive: 'BUY ORDER ACTIVE', partAcquired: 'PARTIALLY ACQUIRED', acquired: 'ACQUIRED', readyToSell: 'READY TO SELL',
  sellActive: 'SELL ORDER ACTIVE', partSold: 'PARTIALLY SOLD', completed: 'COMPLETED', cancelled: 'CANCELLED', attention: 'REQUIRES ATTENTION',
};
export const TRADE_STATUS_HINTS: Record<TradeStatus, string> = {
  planned: 'Заплановано, купівель і ордера купівлі ще немає.',
  buyActive: 'Ордер купівлі виставлено, купівель ще немає.',
  partAcquired: 'Куплено частину запланованої кількості.',
  acquired: 'Куплено все. Майно ESI не синхронізовано, тож не видно, де товар.',
  readyToSell: 'Куплено все, товар є в майні: можна виставляти на продаж.',
  sellActive: 'Ордер продажу виставлено, продажів ще немає.',
  partSold: 'Продано частину купленого.',
  completed: 'Усе куплене продано: результат реалізовано.',
  cancelled: 'Угоду скасував гравець.',
  attention: 'Потрібне ваше рішення: див. причину.',
};

/** Where a registered trade stands, derived from wallet transactions, orders and assets. */
export interface TradeLifecycle {
  key: string;
  experimentId: string;
  experimentName: string;
  tradeId: string;
  tradeName: string;
  typeId: number;
  plannedQty: number;
  boughtQty: number;
  soldQty: number;
  status: TradeStatus;
  /** The status the evidence gives before any attention reason. */
  stage: TradeStatus;
  link: 'player' | 'auto' | 'none';
  cycleKey: string | null;
  buyOrderOpen: boolean;
  sellOrderOpen: boolean;
  attention: string[];
}

/** A transaction that could belong to more than one registered trade, or does not fit the one that would take it. */
export interface AmbiguousMatch {
  transactionId: number;
  typeId: number;
  date: number;
  isBuy: boolean;
  qty: number;
  unitPrice: number;
  reason: string;
  candidates: { key: string; label: string }[];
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
  /** Player's operations journal: an exploration, ratting or mining operation dates sales of matching items. */
  operations?: readonly Operation[];
  /** Assets, to tell an acquired trade ready to sell; null or missing when not synchronized. */
  assets?: readonly Asset[] | null;
}

export interface Ledger {
  method: CostMethod;
  /** Trade cycles of registered trading (and of items the player marked as trading). */
  cycles: TradeCycle[];
  /** Every other market transaction, classified. */
  flows: Flow[];
  /** Status of every registered trade. */
  trades: TradeLifecycle[];
  /** Transactions waiting for the player's choice; nothing else needs one. */
  ambiguous: AmbiguousMatch[];
  brokerFees: BrokerFee[];
  /** Broker fees outside registered trading, each counted once in one activity. */
  flowFees: FlowFee[];
  /** Purchases of registered trading: capital put into goods, by date. */
  purchases: { transactionId: number; typeId: number; date: number; value: number }[];
  /** Transactions linked to more than one trade: only the first link counts. */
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
/** Clock difference between the game and the device that registered the trade. */
const CLOCK_SLACK = 10 * 60_000;

const player = (activity: Activity, reason: string): Classification => ({ activity, provenance: 'player', confidence: 'confirmed', reason, suggested: null });

// ---------- matching wallet transactions to registered trades

interface RegTrade {
  key: string;
  label: string;
  e: Experiment;
  tr: Experiment['trades'][number];
  start: number;
  link: 'player' | 'auto';
  txs: WalletTransaction[];
  bought: number;
  sold: number;
}

function matchTrades(x: LedgerInput, personal: readonly WalletTransaction[]) {
  const byId = new Map(personal.map((t) => [t.id, t]));
  const used = new Map<number, string>();
  const conflicts: Ledger['conflicts'] = [];
  const warnings: string[] = [];
  let staleLinks = 0;
  const regs: RegTrade[] = [];
  // 1. Explicit links of the player: exactly these transactions.
  for (const e of x.experiments) {
    for (const tr of e.trades) {
      const reg: RegTrade = { key: tradeKey(e.id, tr.id), label: `${e.name} / ${tr.name}`, e, tr, start: e.createdAt - CLOCK_SLACK, link: tr.txIds.length ? 'player' : 'auto', txs: [], bought: 0, sold: 0 };
      regs.push(reg);
      for (const id of tr.txIds) {
        const t = byId.get(id);
        if (!t) {
          staleLinks++;
          continue;
        }
        const prev = used.get(id);
        if (prev) {
          conflicts.push({ transactionId: id, kept: prev, ignored: reg.label });
          continue;
        }
        if (t.typeId !== tr.typeId) {
          warnings.push(`Угода ${id} іншого предмета, ніж «${tr.name}», і в угоду не зарахована.`);
          continue;
        }
        used.set(id, reg.label);
        reg.txs.push(t);
      }
    }
  }
  // 2. Trades without explicit links take what fits: same item, after registration, within the planned
  // quantity for purchases and within the units bought for sales. A transaction two trades could take,
  // or one that does not fit, waits for the player; their answers (notes.matches) are applied here.
  const auto = regs.filter((r) => r.link === 'auto' && !r.tr.cancelled);
  const byKey = new Map(auto.map((r) => [r.key, r]));
  const ambiguous: AmbiguousMatch[] = [];
  const take = (r: RegTrade, t: WalletTransaction) => {
    r.txs.push(t);
    if (t.isBuy) r.bought += t.qty;
    else r.sold += t.qty;
    used.set(t.id, r.label);
  };
  const candidates = [...personal].filter((t) => !used.has(t.id)).sort((a, b) => a.date - b.date || a.id - b.id);
  for (const t of candidates) {
    const forced = x.notes.matches[t.id];
    if (forced === NO_TRADE) continue;
    if (forced) {
      const r = byKey.get(forced);
      if (r && r.tr.typeId === t.typeId) {
        take(r, t);
        continue;
      }
    }
    const open = auto.filter((r) => r.tr.typeId === t.typeId && t.date >= r.start && (t.isBuy ? r.bought < r.tr.plannedQty : r.bought - r.sold > 0));
    if (!open.length) continue;
    const fits = open.filter((r) => (t.isBuy ? r.bought + t.qty <= r.tr.plannedQty : r.sold + t.qty <= r.bought));
    if (fits.length === 1) {
      take(fits[0]!, t);
      continue;
    }
    ambiguous.push({
      transactionId: t.id, typeId: t.typeId, date: t.date, isBuy: t.isBuy, qty: t.qty, unitPrice: t.unitPrice,
      reason: fits.length > 1
        ? 'Підходить кільком зареєстрованим угодам.'
        : t.isBuy ? 'Кількість більша, ніж лишилося купити за планом угоди.' : 'Продано більше, ніж угода має купленого товару.',
      candidates: (fits.length > 1 ? fits : open).map((r) => ({ key: r.key, label: r.label })),
    });
  }
  return { regs, used, conflicts, staleLinks, warnings, ambiguous };
}

export function buildLedger(x: LedgerInput): Ledger {
  const taxes = attributeTaxes(x.transactions, x.journal);
  const fees = attributeBrokerFees(x.journal, x.orders);
  const personal = x.transactions.filter((t) => t.isPersonal);
  const skippedCorporate = x.transactions.length - personal.length;
  const byId = new Map(personal.map((t) => [t.id, t]));
  const m = matchTrades(x, personal);
  const cycles: TradeCycle[] = [];
  const flows: Flow[] = [];
  const warnings = [...m.warnings];

  // 1. Cycles of registered trades.
  const cycleOf = new Map<string, TradeCycle>();
  for (const r of m.regs) {
    if (!r.txs.length) continue;
    const c = runCycle(`exp:${r.e.id}:${r.tr.id}`, r.tr.typeId, r.txs, taxes, x, 'experiment');
    c.experiment = { id: r.e.id, name: r.e.name, tradeId: r.tr.id, tradeName: r.tr.name };
    c.link = r.link;
    cycles.push(c);
    cycleOf.set(r.key, c);
  }

  // 2. Everything else, item by item, grouped from the first purchase until nothing is held. A group the
  // player marked as trading becomes a trade cycle; the rest are flows of their own activity.
  const rest = new Map<number, WalletTransaction[]>();
  for (const t of personal) if (!m.used.has(t.id)) rest.set(t.typeId, [...(rest.get(t.typeId) ?? []), t]);
  for (const [typeId, list] of rest) {
    list.sort((a, b) => a.date - b.date || a.id - b.id);
    const groups: { key: string; txs: Tx[] }[] = [];
    const loose: { t: WalletTransaction; qty: number }[] = [];
    let open: Tx[] = [];
    let held = 0;
    const close = () => {
      if (open.length) groups.push({ key: `hist:${typeId}:${open[0]!.id}`, txs: open });
      open = [];
    };
    for (const t of list) {
      if (t.isBuy) {
        open.push(t);
        held += t.qty;
        continue;
      }
      if (held === 0) {
        loose.push({ t, qty: t.qty });
        continue;
      }
      const part = Math.min(held, t.qty);
      // The part beyond what is held came from elsewhere; split the sale so each part is counted once.
      if (part < t.qty) {
        open.push({ ...t, qty: part, fullQty: t.qty });
        loose.push({ t, qty: t.qty - part });
      } else open.push(t);
      held -= part;
      if (held === 0) close();
    }
    close();
    for (const g of groups) {
      const groupNote = x.notes.cycles[g.key];
      // A trading mark on any transaction of the group, on the group or on the item makes it a trade cycle.
      if ((groupNote ?? x.notes.typeRules[typeId]) === 'trading' || g.txs.some((t) => x.notes.transactions[t.id] === 'trading')) {
        const c = runCycle(g.key, typeId, g.txs, taxes, x, 'history');
        c.link = 'player';
        cycles.push(c);
        continue;
      }
      for (const t of g.txs) flows.push(flowOf(t, t.qty, t.fullQty ?? t.qty, g.key, groupNote, taxes, x));
    }
    for (const s of loose) flows.push(flowOf(s.t, s.qty, s.t.qty, `sale:${s.t.id}`, undefined, taxes, x));
  }

  // 3. Broker fees: tied ones go to a cycle of their item or to the activity of the item's flows; the
  // rest are split by the day's turnover over cycles and flows.
  const flowFees: FlowFee[] = [];
  const byType = new Map<number, TradeCycle[]>();
  for (const c of cycles) byType.set(c.typeId, [...(byType.get(c.typeId) ?? []), c]);
  for (const list of byType.values()) list.sort((a, b) => Number(b.source === 'experiment') - Number(a.source === 'experiment') || a.start - b.start);
  const pending = new Map<TradeCycle, { buy: number[]; sell: number[]; allocated: number[] }>();
  const bucket = (c: TradeCycle) => {
    let b = pending.get(c);
    if (!b) pending.set(c, (b = { buy: [], sell: [], allocated: [] }));
    return b;
  };
  const flowsOfType = new Map<number, Flow[]>();
  for (const f of flows) flowsOfType.set(f.typeId, [...(flowsOfType.get(f.typeId) ?? []), f]);
  const loose: BrokerFee[] = [];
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
    if (hit) {
      (f.isBuy ? bucket(hit).buy : bucket(hit).sell).push(f.amount);
      if (f.orderId !== null && !hit.orderIds.includes(f.orderId)) hit.orderIds.push(f.orderId);
      continue;
    }
    // The order's own transactions come after its fee; their activity is the fee's.
    const side = f.isBuy ? 'purchase' : 'sale';
    const own = (flowsOfType.get(f.typeId) ?? []).filter((x2) => x2.side === side && x2.date >= f.date - 1000).sort((a, b) => a.date - b.date)[0];
    const rule = x.notes.typeRules[f.typeId];
    const activity = own?.classification.activity ?? (rule && rule !== 'trading' ? rule : f.isBuy ? 'personal' : 'liquidation');
    flowFees.push({ entryId: f.entryId, date: f.date, amount: f.amount, activity, label: `Брокерська комісія ордера ${f.isBuy ? 'купівлі' : 'продажу'}`, estimated: false });
  }
  const turnover = new Map<number, { cycles: Map<TradeCycle, number[]>; flows: Map<Activity, number[]> }>();
  const day = (t: number) => {
    let d = turnover.get(dayOf(t));
    if (!d) turnover.set(dayOf(t), (d = { cycles: new Map(), flows: new Map() }));
    return d;
  };
  for (const c of cycles) {
    for (const id of [...c.buyTransactionIds, ...c.sellTransactionIds]) {
      const t = byId.get(id);
      if (!t) continue;
      const d = day(t.date);
      d.cycles.set(c, [...(d.cycles.get(c) ?? []), lineValue(t.unitPrice, t.qty)]);
    }
  }
  for (const f of flows) {
    const d = day(f.date);
    d.flows.set(f.classification.activity, [...(d.flows.get(f.classification.activity) ?? []), f.gross]);
  }
  const looseByDay = new Map<number, BrokerFee[]>();
  for (const f of loose) looseByDay.set(dayOf(f.date), [...(looseByDay.get(dayOf(f.date)) ?? []), f]);
  for (const [d0, list] of looseByDay) {
    const d = turnover.get(d0);
    const date = Math.min(...list.map((f) => f.date));
    const cs = d ? [...d.cycles.keys()] : [];
    const as = d ? [...d.flows.keys()] : [];
    if (!cs.length && !as.length) {
      for (const f of list) flowFees.push({ entryId: f.entryId, date: f.date, amount: f.amount, activity: 'other', label: 'Брокерська комісія без прив\'язки, того дня угод не було', estimated: false });
      continue;
    }
    const parts = allocateIsk(sumIsk(list.map((f) => f.amount)), [...cs.map((c) => sumIsk(d!.cycles.get(c)!)), ...as.map((a) => sumIsk(d!.flows.get(a)!))]);
    cs.forEach((c, i) => bucket(c).allocated.push(parts[i]!));
    as.forEach((a, i) => {
      const amount = parts[cs.length + i]!;
      if (amount) flowFees.push({ entryId: null, date, amount, activity: a, label: 'Частка брокерських комісій без прив\'язки, за оборотом дня', estimated: true });
    });
  }
  for (const c of cycles) finishCycle(c, pending.get(c) ?? { buy: [], sell: [], allocated: [] }, x);

  // 4. Classification of cycles and the status of every registered trade.
  for (const c of cycles) c.classification = classifyCycle(c, x.notes);
  const trades = m.regs.map((r) => lifecycleOf(r, cycleOf.get(r.key) ?? null, m.ambiguous, x));
  if (m.conflicts.length) warnings.push(`${m.conflicts.length} угод прив'язано до кількох торгових угод; враховано лише перший зв'язок.`);
  if (m.staleLinks) warnings.push(`${m.staleLinks} прив'язаних угод уже немає в гаманці ESI (він зберігає близько 30 днів): ці угоди рахуються без них.`);
  cycles.sort((a, b) => b.start - a.start);
  return {
    method: x.method, cycles, flows: flows.sort((a, b) => b.date - a.date), trades, ambiguous: m.ambiguous, brokerFees: fees, flowFees,
    purchases: cycles.flatMap((c) => c.buyTransactionIds.map((id) => byId.get(id)!).filter(Boolean).map((t) => ({ transactionId: t.id, typeId: t.typeId, date: t.date, value: lineValue(t.unitPrice, t.qty) }))),
    conflicts: m.conflicts, staleLinks: m.staleLinks, skippedCorporate, warnings,
  };
}

/** The operation of the player that a sale falls in, as an activity; only for items it could have produced. */
function operationOf(t: WalletTransaction, x: LedgerInput, byItem: Classification | null): Classification | null {
  for (const o of x.operations ?? []) {
    if (o.syncKey) continue; // made from the wallet itself, not evidence
    const end = (o.end ?? x.now) + DAY;
    if (t.date < o.start || t.date > end) continue;
    const label = `Операція ${new Date(o.start).toISOString().slice(0, 10)}`;
    const op = (activity: Activity): Classification => ({ activity, provenance: 'operation', confidence: 'estimated', reason: `${label}: продаж під час операції або впродовж доби після неї`, suggested: null });
    if (o.kind === 'exploration' && (!byItem || byItem.activity === 'exploration')) return op('exploration');
    if (o.kind === 'ratting' && !byItem) return op('pve');
    if (o.kind === 'ore' && (byItem?.activity === 'ore' || byItem?.activity === 'ice')) return op(byItem.activity);
    if (o.kind === 'gas' && byItem?.activity === 'gas') return op('gas');
    if (o.kind === 'planetary' && byItem?.activity === 'planetary') return op('planetary');
  }
  return null;
}

/** Classification of a market transaction outside registered trading, by the priority of the evidence. */
function classifyFlow(t: WalletTransaction, groupNote: Activity | undefined, x: LedgerInput): Classification {
  // Trading needs a purchase to match: a trading mark that reaches a flow (a sale with no known purchase)
  // cannot give a trading profit, so it waits for the player instead of inflating trading.
  const noCost = (why: string): Classification => ({ activity: 'unknown', provenance: 'player', confidence: 'incomplete', reason: `${why} позначено як торгівлю, але купівлі в гаманці не знайдено`, suggested: 'trading' });
  const own = x.notes.transactions[t.id];
  if (own) return own === 'trading' ? noCost('Угоду') : player(own, 'Гравець позначив цю угоду');
  if (groupNote) return groupNote === 'trading' ? noCost('Угоди') : player(groupNote, 'Гравець позначив ці угоди предмета');
  const rule = x.notes.typeRules[t.typeId];
  if (rule) return rule === 'trading' ? noCost('Предмет') : player(rule, 'Правило гравця для предмета');
  const byItem = classifyByItem(t.typeId, x.item);
  if (byItem?.activity === 'plex') return byItem;
  if (!t.isBuy) {
    const op = operationOf(t, x, byItem);
    if (op) return op;
    if (byItem) return byItem;
    return { activity: 'liquidation', provenance: 'default', confidence: 'confirmed', reason: 'Продаж поза зареєстрованою торгівлею', suggested: null };
  }
  return { activity: 'personal', provenance: 'default', confidence: 'confirmed', reason: 'Купівля поза зареєстрованою торгівлею', suggested: null };
}

function flowOf(t: WalletTransaction, qty: number, fullQty: number, groupKey: string, groupNote: Activity | undefined, taxes: Map<number, TaxOfSale>, x: LedgerInput): Flow {
  const whole = lineValue(t.unitPrice, fullQty);
  const gross = qty === fullQty ? whole : prorate(whole, qty, fullQty);
  const record = t.isBuy ? null : taxes.get(t.id) ?? null;
  const tax = record && qty < fullQty ? { ...record, amount: prorate(record.amount, qty, fullQty) } : record;
  return {
    transactionId: t.id, typeId: t.typeId, date: t.date, side: t.isBuy ? 'purchase' : 'sale', qty, gross, tax,
    taxAmount: t.isBuy ? 0 : tax ? tax.amount : taxOn(gross, x.salesTaxRate), taxEstimated: !t.isBuy && !tax,
    groupKey, classification: classifyFlow(t, groupNote, x),
  };
}

const FITTED_SLOT = /^(HiSlot|MedSlot|LoSlot|RigSlot|SubSystemSlot)/;

function lifecycleOf(r: RegTrade, c: TradeCycle | null, ambiguous: readonly AmbiguousMatch[], x: LedgerInput): TradeLifecycle {
  const bought = c?.boughtQty ?? 0;
  const sold = c?.soldQty ?? 0;
  const planned = r.tr.plannedQty;
  const orders = x.orders.filter((o) => !o.isCorporation && o.typeId === r.tr.typeId && o.issued >= r.start);
  const openOf = (buy: boolean) => orders.some((o) => o.isBuy === buy && o.state === 'open');
  const closedUnfilled = (buy: boolean) => orders.some((o) => o.isBuy === buy && o.state !== 'open' && o.volumeRemain > 0);
  const buyOrderOpen = openOf(true);
  const sellOrderOpen = openOf(false);
  const allBought = bought > 0 && (bought >= planned || r.tr.closed);
  const held = bought - sold;
  let stage: TradeStatus;
  if (r.tr.cancelled) stage = 'cancelled';
  else if (bought === 0) stage = buyOrderOpen ? 'buyActive' : 'planned';
  else if (sold > 0) stage = sold >= bought && allBought ? 'completed' : 'partSold';
  else if (!allBought) stage = 'partAcquired';
  else if (sellOrderOpen) stage = 'sellActive';
  else if (x.assets) {
    const inHangar = x.assets.filter((a) => a.typeId === r.tr.typeId && !FITTED_SLOT.test(a.locationFlag)).reduce((s, a) => s + a.qty, 0);
    stage = inHangar >= held ? 'readyToSell' : 'acquired';
  } else stage = 'acquired';
  const attention: string[] = [];
  if (!r.tr.cancelled) {
    const waiting = ambiguous.filter((a) => a.candidates.some((k) => k.key === r.key)).length;
    if (waiting) attention.push(`${waiting} угод гаманця можуть належати цій угоді: підтвердьте.`);
    if (!allBought && !buyOrderOpen && closedUnfilled(true)) attention.push(`Ордер купівлі закінчився або скасований, куплено ${bought} з ${planned}. Виставте знову або закрийте закупівлю.`);
    if (held > 0 && allBought && !sellOrderOpen && closedUnfilled(false)) attention.push(`Ордер продажу закінчився або скасований, лишилося ${held} од.`);
    if (c?.unmatchedQty) attention.push(`${c.unmatchedQty} од. продано понад куплене в цій угоді: їхня собівартість невідома.`);
    if (c?.missing.some((s) => s.includes('податку'))) attention.push('Для частини продажів немає запису податку в журналі гаманця.');
  }
  return {
    key: r.key, experimentId: r.e.id, experimentName: r.e.name, tradeId: r.tr.id, tradeName: r.tr.name, typeId: r.tr.typeId,
    plannedQty: planned, boughtQty: bought, soldQty: sold, status: attention.length ? 'attention' : stage, stage,
    link: c ? r.link : 'none', cycleKey: c?.key ?? null, buyOrderOpen, sellOrderOpen, attention,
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
    key, typeId, source, experiment: null, link: 'player', start, end, durationMs: Math.max(0, (end ?? x.now) - start),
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
  const manual = notes.cycles[c.key] ?? (c.source === 'history' ? notes.typeRules[c.typeId] : undefined);
  if (manual) return player(manual, notes.cycles[c.key] ? 'Гравець позначив цей цикл' : 'Правило гравця для предмета');
  return c.link === 'auto'
    ? { activity: 'trading', provenance: 'auto', confidence: 'confirmed', reason: `Угода «${c.experiment?.name ?? ''} / ${c.experiment?.tradeName ?? ''}» зареєстрована в NEXORA; угоди гаманця зіставлено за предметом, часом і кількістю`, suggested: null }
    : { activity: 'trading', provenance: 'experiment', confidence: 'confirmed', reason: `Угода «${c.experiment?.name ?? ''}» зареєстрована в NEXORA`, suggested: null };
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
  /** True only for trading: its net is realized profit. Other lines are money in and out, not profit. */
  isProfit: boolean;
  confidence: Confidence;
  /** What the line is made of, for the player and the AI export. */
  parts: { label: string; amount: number; confidence: Confidence }[];
}

export interface PeriodResult {
  from: number;
  to: number;
  lines: ActivityLine[];
  /** Results no evidence or default could place; never added to trading. */
  unclassified: { cycles: number; flows: number; entries: number };
  /** Transfers, corporation payments, contracts: money moved, nothing earned or spent. */
  capitalMoves: { in: number; out: number; count: number; kinds: { kind: MoveKind; in: number; out: number; count: number }[] };
  /** Purchases of registered trading in the period: capital put into goods, not an expense. Their cost counts when sold or used up. */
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
  const unclassified = { cycles: 0, flows: 0, entries: 0 };
  for (const c of l.cycles) {
    const r = cycleResultBetween(c, from, to);
    if (!r) continue;
    const a = c.classification.activity;
    if (a === 'unknown') unclassified.cycles++;
    const v = line(a);
    v.inc.push(r.gross);
    v.exp.push(r.cost, r.tax, r.fees);
    v.parts.push({ label: `Цикл ${c.key}`, amount: r.net, confidence: c.confidence });
    v.conf.push(c.confidence);
  }
  for (const f of l.flows.filter((x) => inside(x.date))) {
    const a = f.classification.activity;
    if (a === 'unknown') unclassified.flows++;
    const v = line(a);
    if (f.side === 'purchase') {
      v.exp.push(f.gross);
      v.parts.push({ label: `Купівля ${f.transactionId}`, amount: -f.gross, confidence: 'confirmed' });
      v.conf.push('confirmed');
      continue;
    }
    v.inc.push(f.gross);
    v.exp.push(f.taxAmount);
    const conf = worst(f.taxEstimated ? 'incomplete' : 'confirmed', f.classification.confidence);
    v.parts.push({ label: `Продаж ${f.transactionId}${f.taxEstimated ? ', податок оцінено' : ''}`, amount: diffIsk(f.gross, f.taxAmount), confidence: conf });
    v.conf.push(conf);
  }
  const moves = new Map<MoveKind, { in: number[]; out: number[]; count: number }>();
  for (const e of journal.filter((x) => inside(x.date))) {
    const manual = notes.entries[e.id];
    const kind = manual ? null : moveKindOf(e.refType);
    if (kind) {
      const mv = moves.get(kind) ?? { in: [], out: [], count: 0 };
      (e.amount >= 0 ? mv.in : mv.out).push(Math.abs(e.amount));
      mv.count++;
      moves.set(kind, mv);
      continue;
    }
    const c = manual ? player(manual, '') : classifyEntry(e);
    if (!c) continue;
    if (c.activity === 'unknown') unclassified.entries++;
    const v = line(c.activity);
    (e.amount >= 0 ? v.inc : v.exp).push(Math.abs(e.amount));
    v.parts.push({ label: e.refType, amount: e.amount, confidence: 'confirmed' });
    v.conf.push('confirmed');
  }
  for (const f of l.flowFees.filter((x) => inside(x.date))) {
    const v = line(f.activity);
    v.exp.push(f.amount);
    v.parts.push({ label: f.label, amount: -f.amount, confidence: f.estimated ? 'estimated' : 'confirmed' });
    v.conf.push(f.estimated ? 'estimated' : 'confirmed');
  }
  // Units of registered trading the player marked as used up are an expense of the day they were marked.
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
    return [{ activity: a, income, expenses, net: diffIsk(income, expenses), isProfit: a === 'trading', confidence: worst(...v.conf), parts: v.parts }];
  });
  const partial = oldestKnown === null || oldestKnown > from;
  const kinds = [...moves.entries()].map(([kind, mv]) => ({ kind, in: sumIsk(mv.in), out: sumIsk(mv.out), count: mv.count }));
  return {
    from, to, lines: out, unclassified,
    capitalMoves: { in: sumIsk(kinds.map((k) => k.in)), out: sumIsk(kinds.map((k) => k.out)), count: kinds.reduce((s, k) => s + k.count, 0), kinds },
    purchasesHeld, net: sumIsk(out.map((x) => x.net)), confidence: worst(...out.map((x) => x.confidence), partial ? 'incomplete' : 'confirmed'), partial,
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

/** Realized result of registered trading in a period, summed over its trade cycles; null without sales in it. */
export interface TradingResult { gross: number; cost: number; tax: number; fees: number; net: number; cycles: number; confidence: Confidence }
export function tradingBetween(l: Ledger, from: number, to: number): TradingResult | null {
  const parts = l.cycles.flatMap((c) => {
    const r = cycleResultBetween(c, from, to);
    return r ? [{ r, conf: c.confidence }] : [];
  });
  if (!parts.length) return null;
  const sum = (f: (x: { gross: number; cost: number; tax: number; fees: number; net: number }) => number) => sumIsk(parts.map((p) => f(p.r)));
  const confidence: Confidence = parts.some((p) => p.conf === 'incomplete') ? 'incomplete' : parts.some((p) => p.conf === 'estimated') ? 'estimated' : 'confirmed';
  return { gross: sum((x) => x.gross), cost: sum((x) => x.cost), tax: sum((x) => x.tax), fees: sum((x) => x.fees), net: sum((x) => x.net), cycles: parts.length, confidence };
}

/** Cost per unit of trading goods still held, by item. Goods outside registered trading have no cost basis. */
export function heldUnitCosts(l: Ledger): Map<number, number> {
  const by = new Map<number, { qty: number; cost: number[] }>();
  for (const c of l.cycles) {
    if (c.remainingQty <= 0) continue;
    const v = by.get(c.typeId) ?? { qty: 0, cost: [] };
    v.qty += c.remainingQty;
    v.cost.push(c.remainingCost);
    by.set(c.typeId, v);
  }
  return new Map([...by].map(([t, v]) => [t, perUnit(sumIsk(v.cost), v.qty)]));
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
