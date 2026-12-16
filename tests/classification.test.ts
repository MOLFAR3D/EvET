// Automatic classification and the trade lifecycle (VERITAS 0.8.0-beta.4). All wallet data here is made up.
import { describe, expect, it } from 'vitest';
import type { Asset, CharOrder, WalletEntry, WalletTransaction } from '../src/core/capsuleer';
import { lineValue, sumIsk, taxOn } from '../src/core/finance';
import type { Experiment } from '../src/core/journal';
import { buildLedger, classifyEntry, EMPTY_NOTES, moveKindOf, NO_TRADE, resultsByActivity, tradeKey, type LedgerInput, type LedgerNotes } from '../src/core/ledger';
import { emptyOperation } from '../src/core/operations';

const H = 3_600_000;
const DAY = 24 * H;
const T0 = Date.UTC(2026, 10, 1, 10);
const RATE = 3.37;
const ITEM = 31788;
const LOOT = 30_000;
const GAS = 25_268;
const ICE = 16_262;
const PI = 2_393;

/** A wallet built step by step; every sale gets its tax entry of the same second. */
function wallet() {
  let id = 1;
  const transactions: WalletTransaction[] = [];
  const journal: WalletEntry[] = [];
  const entry = (date: number, refType: string, amount: number): WalletEntry => {
    const e = { id: id++, date, refType, amount, balance: null, description: '', contextId: null, contextType: null, tax: null };
    journal.push(e);
    return e;
  };
  const tx = (date: number, isBuy: boolean, qty: number, price: number, typeId = ITEM, withTax = true): WalletTransaction => {
    const value = lineValue(price, qty);
    const ref = entry(date, 'market_transaction', isBuy ? -value : value);
    const t = { id: id++, date, typeId, qty, unitPrice: price, isBuy, locationId: 60003760, journalRefId: ref.id, isPersonal: true };
    transactions.push(t);
    if (!isBuy && withTax) entry(date, 'transaction_tax', -taxOn(value, RATE));
    return t;
  };
  return { transactions, journal, entry, tx };
}

const trade = (id: string, plannedQty: number, txIds: number[] = [], over: Partial<Experiment['trades'][number]> = {}): Experiment['trades'][number] => ({
  id, typeId: ITEM, name: 'Small Core Defense Field Extender I', plannedBuy: 220_700, plannedSell: 322_000, plannedQty, plannedProfit: 0,
  buyMode: 'passive', sellMode: 'passive', fees: { salesTax: RATE, buyBroker: 1.5, sellBroker: 1.5 }, fills: [], txIds, cancelled: false, closed: false, notes: '', ...over,
});
const experiment = (id: string, createdAt: number, trades: Experiment['trades']): Experiment => ({ id, name: id.toUpperCase(), createdAt, startingCapital: 20_000_000, notes: '', trades });
const order = (orderId: number, isBuy: boolean, issued: number, total: number, remain: number, state: CharOrder['state']): CharOrder => ({
  orderId, typeId: ITEM, isBuy, price: isBuy ? 220_700 : 322_000, volumeTotal: total, volumeRemain: remain, minVolume: 1, locationId: 60003760, regionId: 10000002, range: 'station', issued, durationDays: 90, escrow: null, state, isCorporation: false,
});
const ITEMS: Record<number, { group: string; category: string }> = {
  [GAS]: { group: 'Harvestable Cloud', category: 'Material' },
  [ICE]: { group: 'Ice', category: 'Asteroid' },
  [PI]: { group: 'Basic Commodities - Tier 1', category: 'Planetary Commodities' },
};
const base = (w: ReturnType<typeof wallet>, over: Partial<LedgerInput> = {}): LedgerInput => ({
  transactions: w.transactions, journal: w.journal, orders: [], experiments: [], notes: EMPTY_NOTES, method: 'fifo', salesTaxRate: RATE, item: (t) => ITEMS[t] ?? null, now: T0 + 20 * DAY, ...over,
});
const notes = (n: Partial<LedgerNotes>): LedgerNotes => ({ ...EMPTY_NOTES, ...n });

describe('default classification', () => {
  it('an ordinary sale is general item revenue, an ordinary purchase a general expense; nothing waits for the player', () => {
    const w = wallet();
    w.tx(T0, false, 3, 1_000_000.5, LOOT);
    w.tx(T0 + H, true, 1, 2_500_000.25, LOOT + 1);
    const l = buildLedger(base(w));
    expect(l.flows.map((f) => [f.side, f.classification.activity, f.classification.provenance])).toEqual([['purchase', 'personal', 'default'], ['sale', 'liquidation', 'default']]);
    expect(l.ambiguous).toEqual([]);
    const r = resultsByActivity(l, w.journal, EMPTY_NOTES, T0 - DAY, T0 + DAY, T0 - DAY);
    expect(r.unclassified).toEqual({ cycles: 0, flows: 0, entries: 0 });
    const loot = r.lines.find((x) => x.activity === 'liquidation')!;
    expect(loot).toMatchObject({ income: 3_000_001.5, isProfit: false });
    expect(loot.net).toBe(sumIsk([3_000_001.5, -taxOn(3_000_001.5, RATE)]));
    expect(r.lines.find((x) => x.activity === 'personal')).toMatchObject({ expenses: 2_500_000.25, isProfit: false });
    expect(r.lines.some((x) => x.isProfit)).toBe(false);
  });
  it('resource sales are classified by item and marked estimated', () => {
    const w = wallet();
    w.tx(T0, false, 100, 5000.5, GAS);
    w.tx(T0, false, 10, 90_000, ICE);
    w.tx(T0, false, 50, 400.01, PI);
    const l = buildLedger(base(w));
    const of = (t: number) => l.flows.find((f) => f.typeId === t)!.classification;
    expect(of(GAS)).toMatchObject({ activity: 'gas', provenance: 'itemType', confidence: 'estimated' });
    expect(of(ICE)).toMatchObject({ activity: 'ice', confidence: 'estimated' });
    expect(of(PI)).toMatchObject({ activity: 'planetary', confidence: 'estimated' });
  });
  it('an operation of the player dates the sale of what it could have produced', () => {
    const w = wallet();
    w.tx(T0 + 2 * H, false, 1, 15_000_000, LOOT);
    const ops = [{ ...emptyOperation('exploration', T0), end: T0 + H }];
    expect(buildLedger(base(w, { operations: ops })).flows[0]!.classification).toMatchObject({ activity: 'exploration', provenance: 'operation', confidence: 'estimated' });
    // An operation made from the wallet itself is not evidence.
    expect(buildLedger(base(w, { operations: [{ ...ops[0]!, syncKey: 'x' }] })).flows[0]!.classification.activity).toBe('liquidation');
  });
});

describe('wallet journal income', () => {
  const e = (refType: string, amount = 1): WalletEntry => ({ id: 1, date: T0, refType, amount, balance: null, description: '', contextId: null, contextType: null, tax: null });
  it('reads the ESI reference type', () => {
    expect(classifyEntry(e('bounty_prizes'))).toMatchObject({ activity: 'pve', provenance: 'walletType' });
    expect(classifyEntry(e('ess_escrow_transfer'))!.activity).toBe('pve');
    expect(classifyEntry(e('agent_mission_reward'))!.activity).toBe('missions');
    expect(classifyEntry(e('agent_mission_time_bonus_reward'))!.activity).toBe('missions');
    expect(classifyEntry(e('insurance'))!.activity).toBe('insurance');
    expect(classifyEntry(e('skill_purchase', -1))!.activity).toBe('personal');
    expect(classifyEntry(e('market_transaction'))).toBeNull();
  });
  it('transfers, corporation payments and contracts are capital moves, not income', () => {
    expect(classifyEntry(e('player_donation'))).toBeNull();
    expect(moveKindOf('player_donation')).toBe('players');
    expect(moveKindOf('corporation_account_withdrawal')).toBe('corporation');
    expect(moveKindOf('contract_price')).toBe('contracts');
    expect(moveKindOf('contract_brokers_fee')).toBeNull();
    const w = wallet();
    w.entry(T0, 'player_donation', 50_000_000);
    w.entry(T0, 'bounty_prizes', 1_234_567.89);
    w.entry(T0, 'agent_mission_reward', 300_000);
    w.entry(T0, 'agent_mission_time_bonus_reward', 150_000.5);
    w.entry(T0, 'insurance', 2_000_000);
    const r = resultsByActivity(buildLedger(base(w)), w.journal, EMPTY_NOTES, T0 - DAY, T0 + DAY, T0 - DAY);
    expect(r.capitalMoves).toMatchObject({ in: 50_000_000, out: 0, count: 1 });
    expect(r.lines.find((x) => x.activity === 'pve')!.income).toBe(1_234_567.89);
    expect(r.lines.find((x) => x.activity === 'missions')!.income).toBe(450_000.5);
    expect(r.lines.find((x) => x.activity === 'insurance')!.income).toBe(2_000_000);
    expect(r.net).toBe(sumIsk([1_234_567.89, 450_000.5, 2_000_000]));
  });
});

describe('player corrections', () => {
  it('a mark on one transaction wins over the item and the default, and is kept', () => {
    const w = wallet();
    const s = w.tx(T0, false, 100, 5000, GAS);
    const p = w.tx(T0 + H, true, 1, 1000, LOOT);
    const l = buildLedger(base(w, { notes: notes({ transactions: { [s.id]: 'pve', [p.id]: 'manufacturing' } }) }));
    expect(l.flows.find((f) => f.transactionId === s.id)!.classification).toMatchObject({ activity: 'pve', provenance: 'player', confidence: 'confirmed' });
    expect(l.flows.find((f) => f.transactionId === p.id)!.classification.activity).toBe('manufacturing');
  });
  it('an item rule covers all of its transactions (bulk correction)', () => {
    const w = wallet();
    w.tx(T0, false, 1, 100, LOOT);
    w.tx(T0 + DAY, false, 2, 100, LOOT);
    const l = buildLedger(base(w, { notes: notes({ typeRules: { [LOOT]: 'exploration' } }) }));
    expect(l.flows.every((f) => f.classification.activity === 'exploration' && f.classification.provenance === 'player')).toBe(true);
  });
  it('old notes stay: a group note gives its activity, a trading mark turns the group into a trade cycle', () => {
    const w = wallet();
    const b = w.tx(T0, true, 10, 100);
    w.tx(T0 + DAY, false, 10, 150);
    const group = `hist:${ITEM}:${b.id}`;
    expect(buildLedger(base(w, { notes: notes({ cycles: { [group]: 'pve' } }) })).flows.every((f) => f.classification.activity === 'pve')).toBe(true);
    const viaGroup = buildLedger(base(w, { notes: notes({ cycles: { [group]: 'trading' } }) }));
    expect(viaGroup.cycles).toHaveLength(1);
    expect(viaGroup.cycles[0]).toMatchObject({ key: group, link: 'player', boughtQty: 10, soldQty: 10 });
    const viaTx = buildLedger(base(w, { notes: notes({ transactions: { [b.id]: 'trading' } }) }));
    expect(viaTx.cycles).toHaveLength(1);
    expect(viaTx.flows).toEqual([]);
  });
  it('a trading mark on a sale with no purchase cannot make trading profit', () => {
    const w = wallet();
    const s = w.tx(T0, false, 5, 1000);
    const l = buildLedger(base(w, { notes: notes({ transactions: { [s.id]: 'trading' } }) }));
    expect(l.cycles).toEqual([]);
    expect(l.flows[0]!.classification).toMatchObject({ activity: 'unknown', suggested: 'trading' });
    const r = resultsByActivity(l, w.journal, EMPTY_NOTES, T0 - DAY, T0 + DAY, T0 - DAY);
    expect(r.lines.find((x) => x.activity === 'trading')).toBeUndefined();
    expect(r.unclassified.flows).toBe(1);
  });
});

describe('STATION TRADING #001 registered without picking transactions', () => {
  // Five older units, then the trade: 50 bought in three fills, sold in two.
  const w = wallet();
  w.tx(T0, true, 5, 311_700);
  const created = T0 + DAY;
  const fee = w.entry(created, 'brokers_fee', -37_183.95);
  const buys = [w.tx(created + H, true, 20, 220_700), w.tx(created + 2 * H, true, 20, 220_700), w.tx(created + 3 * H, true, 10, 220_700)];
  const sells = [w.tx(created + DAY, false, 30, 322_000), w.tx(created + 2 * DAY, false, 20, 322_050)];
  const ids = [...buys, ...sells].map((t) => t.id);
  const orders = [order(1, true, fee.date, 50, 0, 'expired')];

  it('matches the same transactions the player would pick, and gives the same result', () => {
    const auto = buildLedger(base(w, { orders, experiments: [experiment('st1', created, [trade('tr1', 50)])] }));
    const explicit = buildLedger(base(w, { orders, experiments: [experiment('st1', created, [trade('tr1', 50, ids)])] }));
    const a = auto.cycles.find((c) => c.source === 'experiment')!;
    const e = explicit.cycles.find((c) => c.source === 'experiment')!;
    expect(a.link).toBe('auto');
    expect(e.link).toBe('player');
    expect([...a.buyTransactionIds].sort()).toEqual(buys.map((t) => t.id).sort());
    expect(a.classification).toMatchObject({ activity: 'trading', confidence: 'confirmed' });
    expect({ ...a, link: 'player', classification: e.classification }).toEqual(e);
    expect(a.realizedNet).toBe(e.realizedNet);
    // The older five are not part of the trade: registration comes after them.
    expect(auto.flows.map((f) => f.qty)).toEqual([5]);
    expect(auto.trades[0]).toMatchObject({ status: 'completed', boughtQty: 50, soldQty: 50, link: 'auto' });
    expect(auto.ambiguous).toEqual([]);
  });
  it('general sales do not inflate trading, and trading purchases are capital, not expenses', () => {
    const l = buildLedger(base(w, { orders, experiments: [experiment('st1', created, [trade('tr1', 50)])] }));
    const r = resultsByActivity(l, w.journal, EMPTY_NOTES, T0 - DAY, T0 + 10 * DAY, T0 - DAY);
    const t = r.lines.find((x) => x.activity === 'trading')!;
    expect(t.isProfit).toBe(true);
    expect(t.net).toBe(l.cycles[0]!.realizedNet);
    // Purchases of the trade are capital put into goods, shown apart from expenses.
    expect(r.purchasesHeld).toBe(11_035_000);
    expect(r.lines.find((x) => x.activity === 'personal')!.expenses).toBe(1_558_500);
  });
});

describe('ambiguous matches and duplicates', () => {
  it('two open trades of one item: the transaction waits for the player, and the answer is applied', () => {
    const w = wallet();
    const b = w.tx(T0 + H, true, 10, 220_700);
    const exps = [experiment('a', T0, [trade('x', 10)]), experiment('b', T0, [trade('y', 10)])];
    const l = buildLedger(base(w, { experiments: exps }));
    expect(l.ambiguous).toHaveLength(1);
    expect(l.ambiguous[0]!.candidates.map((c) => c.key)).toEqual([tradeKey('a', 'x'), tradeKey('b', 'y')]);
    expect(l.trades.every((t) => t.status === 'attention')).toBe(true);
    expect(l.cycles).toEqual([]);
    // Until the player answers, the purchase counts once, as a general expense.
    expect(l.flows.map((f) => f.transactionId)).toEqual([b.id]);
    const chosen = buildLedger(base(w, { experiments: exps, notes: notes({ matches: { [b.id]: tradeKey('b', 'y') } }) }));
    expect(chosen.ambiguous).toEqual([]);
    expect(chosen.cycles.map((c) => c.experiment?.id)).toEqual(['b']);
    expect(chosen.trades.find((t) => t.experimentId === 'b')!.status).toBe('acquired');
    expect(chosen.trades.find((t) => t.experimentId === 'a')!.status).toBe('planned');
    const none = buildLedger(base(w, { experiments: exps, notes: notes({ matches: { [b.id]: NO_TRADE } }) }));
    expect(none.ambiguous).toEqual([]);
    expect(none.cycles).toEqual([]);
  });
  it('a purchase larger than what is left to buy is not taken silently', () => {
    const w = wallet();
    w.tx(T0 + H, true, 8, 220_700);
    const big = w.tx(T0 + 2 * H, true, 5, 220_700);
    const l = buildLedger(base(w, { experiments: [experiment('a', T0, [trade('x', 10)])] }));
    expect(l.cycles[0]!.boughtQty).toBe(8);
    expect(l.ambiguous.map((a) => a.transactionId)).toEqual([big.id]);
    expect(l.ambiguous[0]!.reason).toMatch(/більша/);
  });
  it('transactions before registration (minus clock slack) are not matched', () => {
    const w = wallet();
    w.tx(T0 - H, true, 10, 220_700);
    const l = buildLedger(base(w, { experiments: [experiment('a', T0, [trade('x', 10)])] }));
    expect(l.cycles).toEqual([]);
    expect(l.trades[0]!.status).toBe('planned');
  });
  it('a transaction picked by the player is never matched again elsewhere', () => {
    const w = wallet();
    const b = w.tx(T0 + H, true, 10, 220_700);
    const l = buildLedger(base(w, { experiments: [experiment('a', T0, [trade('x', 10, [b.id])]), experiment('b', T0, [trade('y', 10)])] }));
    expect(l.cycles).toHaveLength(1);
    expect(l.cycles[0]!.experiment!.id).toBe('a');
    expect(l.ambiguous).toEqual([]);
    const all = [...l.cycles.flatMap((c) => [...c.buyTransactionIds, ...c.sales.map((s) => s.transactionId)]), ...l.flows.map((f) => f.transactionId)];
    expect(all.filter((id) => id === b.id)).toHaveLength(1);
  });
});

describe('trade lifecycle', () => {
  const statusOf = (w: ReturnType<typeof wallet>, orders: CharOrder[], tr = trade('x', 10), assets: Asset[] | null = null) =>
    buildLedger(base(w, { orders, experiments: [experiment('a', T0, [tr])], assets })).trades[0]!;
  const asset = (qty: number): Asset => ({ itemId: 1, typeId: ITEM, qty, locationId: 60003760, locationType: 'station', locationFlag: 'Hangar', isSingleton: false, isBpc: false });

  it('follows the evidence from planned to completed', () => {
    const w = wallet();
    expect(statusOf(w, []).status).toBe('planned');
    expect(statusOf(w, [order(1, true, T0 + H, 10, 10, 'open')]).status).toBe('buyActive');
    w.tx(T0 + 2 * H, true, 4, 220_700);
    expect(statusOf(w, [order(1, true, T0 + H, 10, 6, 'open')]).status).toBe('partAcquired');
    w.tx(T0 + 3 * H, true, 6, 220_700);
    expect(statusOf(w, []).status).toBe('acquired');
    expect(statusOf(w, [], undefined, [asset(10)]).status).toBe('readyToSell');
    expect(statusOf(w, [order(2, false, T0 + 4 * H, 10, 10, 'open')]).status).toBe('sellActive');
    w.tx(T0 + 5 * H, false, 3, 322_000);
    expect(statusOf(w, [order(2, false, T0 + 4 * H, 10, 7, 'open')]).status).toBe('partSold');
    w.tx(T0 + 6 * H, false, 7, 322_000);
    const done = statusOf(w, [order(2, false, T0 + 4 * H, 10, 0, 'expired')]);
    expect(done).toMatchObject({ status: 'completed', boughtQty: 10, soldQty: 10, attention: [] });
  });
  it('an expired or cancelled order with units left is never completed', () => {
    const w = wallet();
    w.tx(T0 + H, true, 4, 220_700);
    const buy = statusOf(w, [order(1, true, T0, 10, 6, 'expired')]);
    expect(buy.status).toBe('attention');
    expect(buy.stage).toBe('partAcquired');
    expect(buy.attention.join(' ')).toMatch(/купівлі закінчився/);
    w.tx(T0 + 2 * H, true, 6, 220_700);
    w.tx(T0 + 3 * H, false, 2, 322_000);
    const sell = statusOf(w, [order(2, false, T0 + 2 * H, 10, 8, 'cancelled')]);
    expect(sell.status).toBe('attention');
    expect(sell.stage).toBe('partSold');
    expect(sell.attention.join(' ')).toMatch(/продажу закінчився/);
  });
  it('a cancelled trade stays cancelled and takes nothing', () => {
    const w = wallet();
    w.tx(T0 + H, true, 10, 220_700);
    const t = statusOf(w, [], trade('x', 10, [], { cancelled: true }));
    expect(t.status).toBe('cancelled');
    expect(t.boughtQty).toBe(0);
  });
  it('partial fills at fractional prices add up to the cent', () => {
    const w = wallet();
    w.tx(T0 + H, true, 3, 21_351_980.25);
    w.tx(T0 + 2 * H, true, 2, 21_351_980.25);
    w.tx(T0 + 3 * H, false, 4, 23_100_000.37);
    const l = buildLedger(base(w, { experiments: [experiment('a', T0, [trade('x', 5)])] }));
    const c = l.cycles[0]!;
    expect(c.acquisitionCost).toBe(106_759_901.25);
    expect(c.grossRevenue).toBe(92_400_001.48);
    expect(c.matchedCost).toBe(85_407_921);
    expect(c.remainingQty).toBe(1);
    expect(l.trades[0]!.status).toBe('partSold');
  });
});
