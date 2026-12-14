import { newId, summarizeTrade, type Experiment } from './journal';

export type OperationKind = 'trading' | 'exploration' | 'ore' | 'gas' | 'ratting' | 'other';

export const OPERATION_LABELS: Record<OperationKind, string> = {
  trading: 'Станційна торгівля',
  exploration: 'Дослідження космосу',
  ore: 'Видобуток руди',
  gas: 'Видобуток газу',
  ratting: 'Ретинг дронами',
  other: 'Інше',
};
export const OPERATION_KINDS = Object.keys(OPERATION_LABELS) as OperationKind[];

/** One finished or running activity, typed in by the player. All amounts are ISK. */
export interface Operation {
  id: string;
  kind: OperationKind;
  ship: string;
  location: string;
  start: number;
  /** Null while the operation is still running. */
  end: number | null;
  grossRevenue: number;
  expenses: number;
  marketFees: number;
  losses: number;
  /** Money tied up or put at risk: ship with fit and cargo, or trading capital. */
  capital: number;
  /** Personal ratings from 0 to 10. Null means not rated, which is not the same as 0. */
  attention: number | null;
  danger: number | null;
  enjoyment: number | null;
  notes: string;
  /** Trading experiment this record was made from, so that it is not added twice. */
  experimentId: string | null;
}

export const emptyOperation = (kind: OperationKind, now: number): Operation => ({
  id: newId(), kind, ship: '', location: '', start: now, end: null, grossRevenue: 0, expenses: 0, marketFees: 0, losses: 0, capital: 0,
  attention: null, danger: null, enjoyment: null, notes: '', experimentId: null,
});

export interface OperationResult {
  hours: number | null;
  net: number;
  netPerHour: number | null;
}

export function operationResult(o: Operation): OperationResult {
  const hours = o.end !== null && o.end > o.start ? (o.end - o.start) / 3_600_000 : null;
  const net = o.grossRevenue - o.expenses - o.marketFees - o.losses;
  return { hours, net, netPerHour: hours ? net / hours : null };
}

/** Why a record cannot be saved, or null when it is fine. */
export function operationError(o: Operation): string | null {
  if (!Number.isFinite(o.start) || o.start <= 0) return 'Вкажіть час початку.';
  if (o.end !== null && !(o.end > o.start)) return 'Кінець має бути пізніше за початок.';
  if ([o.grossRevenue, o.expenses, o.marketFees, o.losses, o.capital].some((v) => !Number.isFinite(v) || v < 0)) return 'Суми мають бути нулем або більшими.';
  if ([o.attention, o.danger, o.enjoyment].some((v) => v !== null && !(v >= 0 && v <= 10))) return 'Оцінки мають бути від 0 до 10.';
  return null;
}

export interface KindSummary {
  kind: OperationKind;
  /** Finished operations. Running ones have no result to compare yet. */
  count: number;
  hours: number;
  gross: number;
  net: number;
  losses: number;
  /** All profit against all time, so one lucky short run does not dominate. */
  netPerHour: number | null;
  avgCapital: number | null;
  attention: number | null;
  danger: number | null;
  enjoyment: number | null;
}

const mean = (list: (number | null)[]): number | null => {
  const known = list.filter((v): v is number => v !== null);
  return known.length ? known.reduce((a, b) => a + b, 0) / known.length : null;
};

function summarize(kind: OperationKind, list: Operation[]): KindSummary {
  const results = list.map(operationResult);
  const sum = (f: (o: Operation, i: number) => number) => list.reduce((a, o, i) => a + f(o, i), 0);
  const hours = sum((_, i) => results[i]!.hours ?? 0);
  const net = sum((_, i) => results[i]!.net);
  return {
    kind, count: list.length, hours, gross: sum((o) => o.grossRevenue), net, losses: sum((o) => o.losses), netPerHour: hours > 0 ? net / hours : null,
    avgCapital: mean(list.map((o) => (o.capital > 0 ? o.capital : null))),
    attention: mean(list.map((o) => o.attention)), danger: mean(list.map((o) => o.danger)), enjoyment: mean(list.map((o) => o.enjoyment)),
  };
}

export function summarizeOperations(list: Operation[]): { total: KindSummary; kinds: KindSummary[]; running: number } {
  const done = list.filter((o) => o.end !== null);
  return {
    total: summarize('other', done),
    kinds: OPERATION_KINDS.map((k) => summarize(k, done.filter((o) => o.kind === k))).filter((s) => s.count > 0).sort((a, b) => (b.netPerHour ?? -Infinity) - (a.netPerHour ?? -Infinity)),
    running: list.length - done.length,
  };
}

/** Realized part of a trading experiment as one operation. Null while nothing has been sold. */
export function operationFromExperiment(e: Experiment): Operation | null {
  const fills = e.trades.flatMap((t) => t.fills);
  const sells = fills.filter((f) => f.kind === 'sell');
  if (sells.length === 0) return null;
  const times = fills.map((f) => f.at);
  const start = Math.min(...times);
  const gross = sells.reduce((a, f) => a + f.qty * f.price, 0);
  const fees = sells.reduce((a, f) => a + f.fees, 0);
  const realized = e.trades.reduce((a, t) => a + summarizeTrade(t).realized, 0);
  return {
    ...emptyOperation('trading', start), end: Math.max(start + 60_000, ...times), grossRevenue: gross, marketFees: fees,
    // What remains is the cost of the goods sold with their purchase fees and separate costs.
    expenses: Math.max(0, gross - fees - realized), capital: e.startingCapital, notes: `З торгового журналу: ${e.name}`, experimentId: e.id,
  };
}
