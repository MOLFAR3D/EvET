import type { BasketItem } from './basket';
import type { Fees, Mode } from './finance';
import { newId, type Experiment, type Fill, type Trade } from './journal';
import { OPERATION_LABELS, type Operation, type OperationKind } from './operations';
import { STATUS_LABELS, type OrderStatus, type PlannedOrder } from './orderGen';
import { DEFAULT_SETTINGS, sanitizeSettings, type Settings } from './settings';
import { readLedgerNotes, type LedgerNotes } from './ledger';
import type { WatchItem } from './watch';

export const BACKUP_FORMAT = 'nexora';
export const BACKUP_VERSION = 2;
/** Files saved by version 0.2, before the product was renamed. */
const LEGACY_FORMAT = 'molfar-market-terminal';

export interface Backup {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  exportedAt: string;
  settings: Settings;
  basket: BasketItem[];
  queue: PlannedOrder[];
  journal: Experiment[];
  watchlist: WatchItem[];
  /** Since 0.8.0-beta.2. Older files have none and leave the current notes alone. */
  ledgerNotes?: LedgerNotes;
  operations: Operation[];
}

// Stored and imported data is checked field by field: a broken file must not break the application.

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown, fallback = 0, min = 0): number => (typeof v === 'number' && Number.isFinite(v) && v >= min ? v : fallback);
const int = (v: unknown, fallback = 0): number => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : fallback);
const str = (v: unknown, max = 2000): string => (typeof v === 'string' ? v.slice(0, max) : '');
const price = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
const mode = (v: unknown): Mode => (v === 'immediate' ? 'immediate' : 'passive');
const any = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const fees = (v: unknown): Fees => sanitizeSettings({ fees: v }).fees;

function list<T>(v: unknown, read: (r: Rec) => T | null): T[] {
  return Array.isArray(v) ? v.flatMap((x) => (isRec(x) ? (read(x) ?? []) : []) as T[]) : [];
}

function unique<T>(items: T[], key: (x: T) => string | number): T[] {
  return [...new Map(items.map((x) => [key(x), x])).values()];
}

const named = (r: Rec): { typeId: number; name: string } | null => {
  const typeId = int(r.typeId);
  const name = str(r.name, 200);
  return typeId > 0 && name ? { typeId, name } : null;
};

export const readBasket = (v: unknown): BasketItem[] =>
  unique(list(v, (r): BasketItem | null => {
    const id = named(r);
    const buyPrice = price(r.buyPrice);
    const sellPrice = price(r.sellPrice);
    if (!id || !buyPrice || !sellPrice) return null;
    const p = isRec(r.planned) ? r.planned : {};
    return {
      ...id, buyPrice, sellPrice, qty: int(r.qty, 1), buyMode: mode(r.buyMode), sellMode: mode(r.sellMode), fees: fees(r.fees),
      additionalCosts: num(r.additionalCosts), addedAt: num(r.addedAt),
      planned: { bestBuy: price(p.bestBuy), bestSell: price(p.bestSell), roi: any(p.roi) ?? 0, score: any(p.score), dataFrom: any(p.dataFrom) },
    };
  }), (i) => i.typeId);

export const readQueue = (v: unknown): PlannedOrder[] =>
  unique(list(v, (r): PlannedOrder | null => {
    const id = named(r);
    const p = price(r.price);
    if (!id || !p || (r.side !== 'buy' && r.side !== 'sell')) return null;
    const qty = int(r.qty);
    return {
      ...id, id: `${r.side}:${id.typeId}`, side: r.side, immediate: r.immediate === true, qty, price: p, brokerFee: num(r.brokerFee), salesTax: num(r.salesTax),
      capital: num(r.capital), targetSell: num(r.targetSell), potentialProfit: any(r.potentialProfit) ?? 0,
      status: typeof r.status === 'string' && r.status in STATUS_LABELS ? (r.status as OrderStatus) : 'planned', filledQty: Math.min(qty, int(r.filledQty)),
    };
  }), (o) => o.id);

const readFill = (r: Rec): Fill | null => {
  const kind = r.kind;
  if (kind !== 'buy' && kind !== 'sell' && kind !== 'cost') return null;
  const f: Fill = { id: str(r.id, 80) || newId(), kind, at: num(r.at), qty: kind === 'cost' ? 0 : int(r.qty), price: kind === 'cost' ? 0 : num(r.price), fees: num(r.fees) };
  return kind === 'cost' || (f.qty > 0 && f.price > 0) ? f : null;
};

const readTrade = (r: Rec): Trade | null => {
  const id = named(r);
  if (!id) return null;
  return {
    ...id, id: str(r.id, 80) || newId(), plannedBuy: num(r.plannedBuy), plannedSell: num(r.plannedSell), plannedQty: int(r.plannedQty), plannedProfit: any(r.plannedProfit) ?? 0,
    buyMode: mode(r.buyMode), sellMode: mode(r.sellMode), fees: fees(r.fees), fills: unique(list(r.fills, readFill), (f) => f.id),
    txIds: Array.isArray(r.txIds) ? [...new Set(r.txIds.filter((n): n is number => Number.isSafeInteger(n) && (n as number) > 0))].slice(0, 2000) : [],
    cancelled: r.cancelled === true, closed: r.closed === true, notes: str(r.notes),
  };
};

export const readJournal = (v: unknown): Experiment[] =>
  unique(list(v, (r): Experiment | null => ({
    id: str(r.id, 80) || newId(), name: str(r.name, 200) || 'Без назви', createdAt: num(r.createdAt), startingCapital: num(r.startingCapital), notes: str(r.notes),
    trades: unique(list(r.trades, readTrade), (t) => t.id),
  })), (e) => e.id);

export const readWatchlist = (v: unknown): WatchItem[] =>
  unique(list(v, (r): WatchItem | null => {
    const id = named(r);
    return id && { ...id, targetBuy: price(r.targetBuy), targetSell: price(r.targetSell), note: str(r.note), addedAt: num(r.addedAt) };
  }), (w) => w.typeId);

const rating = (v: unknown): number | null => (typeof v === 'number' && v >= 0 && v <= 10 ? v : null);

export const readOperations = (v: unknown): Operation[] =>
  unique(list(v, (r): Operation | null => {
    const start = num(r.start);
    if (start === 0) return null;
    const end = num(r.end);
    return {
      id: str(r.id, 80) || newId(), kind: typeof r.kind === 'string' && Object.hasOwn(OPERATION_LABELS, r.kind) ? (r.kind as OperationKind) : 'other',
      ship: str(r.ship, 120), location: str(r.location, 120), start, end: end > start ? end : null,
      grossRevenue: num(r.grossRevenue), expenses: num(r.expenses), marketFees: num(r.marketFees), losses: num(r.losses), capital: num(r.capital),
      attention: rating(r.attention), danger: rating(r.danger), enjoyment: rating(r.enjoyment), notes: str(r.notes), experimentId: str(r.experimentId, 80) || null,
      materials: num(r.materials), output: str(r.output, 300), syncKey: str(r.syncKey, 120) || null,
    };
  }), (o) => o.id);

export function makeBackup(d: Omit<Backup, 'format' | 'version' | 'exportedAt'>, now: number): Backup {
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: new Date(now).toISOString(), ...d };
}

function parse(text: string): Rec {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new Error('Файл не є правильним JSON.');
  }
  if (!isRec(v) || (v.format !== BACKUP_FORMAT && v.format !== LEGACY_FORMAT)) throw new Error('Це не файл NEXORA.');
  if (v.version !== (v.format === BACKUP_FORMAT ? BACKUP_VERSION : 1)) throw new Error('Файл створено іншою версією програми.');
  return v;
}

export function readBackup(text: string): Omit<Backup, 'format' | 'version' | 'exportedAt'> {
  const v = parse(text);
  if (!('journal' in v) && !('basket' in v) && !('operations' in v)) throw new Error('У файлі лише налаштування. Скористайтеся імпортом налаштувань.');
  return { settings: sanitizeSettings(v.settings ?? DEFAULT_SETTINGS), basket: readBasket(v.basket), queue: readQueue(v.queue), journal: readJournal(v.journal), watchlist: readWatchlist(v.watchlist), operations: readOperations(v.operations), ...(v.ledgerNotes ? { ledgerNotes: readLedgerNotes(v.ledgerNotes) } : {}) };
}

export function readSettingsFile(text: string): Settings {
  const v = parse(text);
  if (!isRec(v.settings)) throw new Error('У файлі немає налаштувань.');
  return sanitizeSettings(v.settings);
}
