// VERITAS financial engine. All wallet data here is made up for the tests; the STATION TRADING #001
// case rebuilds the player's reported numbers (50 bought at 220,700, 16,101,000 gross, 55 bought in
// total for 12,593,500) so the engine can be checked against them without hardcoding a final profit.
import { describe, expect, it } from 'vitest';
import type { Asset, CharOrder, WalletEntry, WalletTransaction } from '../src/core/capsuleer';
import { attributeBrokerFees, attributeTaxes } from '../src/core/fees';
import { allocateIsk, diffIsk, lineValue, sumIsk, taxOn } from '../src/core/finance';
import type { Experiment } from '../src/core/journal';
import { buildLedger, EMPTY_NOTES, readLedgerNotes, reconcileInventory, resultsByActivity, type LedgerInput, type LedgerNotes } from '../src/core/ledger';
import { reconcile } from '../src/core/reconcile';

const H = 3_600_000;
const DAY = 24 * H;
const T0 = Date.UTC(2026, 10, 20, 10);
const ITEM = 31788; // Small Core Defense Field Extender I in the player's report; only the id matters here
const RATE = 3.37;

let nextId = 1000;
const journal: WalletEntry[] = [];
const transactions: WalletTransaction[] = [];
const je = (date: number, refType: string, amount: number, context: [number, string] | null = null): WalletEntry => {
  const e = { id: nextId++, date, refType, amount, balance: null, description: '', contextId: context?.[0] ?? null, contextType: context?.[1] ?? null, tax: null };
  journal.push(e);
  return e;
};
/** A market trade with its journal entry and, for a sale, a tax entry of the same second without a context. */
const trade = (date: number, isBuy: boolean, qty: number, price: number, typeId = ITEM, withTax = true): WalletTransaction => {
  const value = lineValue(price, qty);
  const ref = je(date, 'market_transaction', isBuy ? -value : value);
  const t = { id: nextId++, date, typeId, qty, unitPrice: price, isBuy, locationId: 60003760, journalRefId: ref.id, isPersonal: true };
  transactions.push(t);
  if (!isBuy && withTax) je(date, 'transaction_tax', -taxOn(value, RATE));
  return t;
};
const order = (orderId: number, isBuy: boolean, issued: number, price: number, volume: number, typeId = ITEM): CharOrder => ({
  orderId, typeId, isBuy, price, volumeTotal: volume, volumeRemain: 0, minVolume: 1, locationId: 60003760, regionId: 10000002, range: 'station', issued, durationDays: 90, escrow: null, state: 'expired', isCorporation: false,
});

// Five older units bought before the experiment, at a higher price.
const old = trade(T0, true, 5, 311_700);
// The experiment: a buy order for 50 at 220,700 filled in three parts.
const buyFee = je(T0 + DAY, 'brokers_fee', -37_183.95);
const b1 = trade(T0 + DAY + H, true, 20, 220_700);
const b2 = trade(T0 + DAY + 2 * H, true, 20, 220_700);
const b3 = trade(T0 + DAY + 3 * H, true, 10, 220_700);
// A sell order placed on day 2 (its fee cannot be tied: the order was changed later) and relisted on day 3.
const s1 = trade(T0 + 2 * DAY + 5 * H, false, 30, 322_000);
const firstSellFee = je(T0 + 2 * DAY + H, 'brokers_fee', -54_000);
const relistFee = je(T0 + 3 * DAY, 'brokers_fee', -27_000);
const s2 = trade(T0 + 3 * DAY + 2 * H, false, 20, 322_050);
const orders = [order(1, true, buyFee.date, 220_700, 50), order(2, false, relistFee.date, 322_050, 50)];
const experiment: Experiment = {
  id: 'st1', name: 'STATION TRADING #001', createdAt: T0 + DAY, startingCapital: 20_000_000, notes: '',
  trades: [{ id: 'tr1', typeId: ITEM, name: 'Small Core Defense Field Extender I', plannedBuy: 220_700, plannedSell: 322_000, plannedQty: 50, plannedProfit: 0, buyMode: 'passive', sellMode: 'passive', fees: { salesTax: RATE, buyBroker: 1.5, sellBroker: 1.5 }, fills: [], txIds: [b1.id, b2.id, b3.id, s1.id, s2.id], cancelled: false, closed: false, notes: '' }],
};

const input = (over: Partial<LedgerInput> = {}): LedgerInput => ({
  transactions, journal, orders, experiments: [experiment], notes: EMPTY_NOTES, method: 'fifo', salesTaxRate: RATE, item: () => null, now: T0 + 10 * DAY, ...over,
});

describe('fee attribution', () => {
  it('ties a tax without context to the sale of the same second', () => {
    const taxes = attributeTaxes(transactions, journal);
    expect(taxes.get(s1.id)).toEqual({ amount: taxOn(9_660_000, RATE), link: 'time' });
    expect(taxes.get(s2.id)).toEqual({ amount: taxOn(6_441_000, RATE), link: 'time' });
  });
  it('prefers the context id when ESI gives one', () => {
    const t = attributeTaxes([s1], [{ ...journal.find((e) => e.refType === 'transaction_tax')!, date: 0, contextId: s1.id, contextType: 'market_transaction_id' }]);
    expect(t.get(s1.id)!.link).toBe('context');
  });
  it('ties a broker fee to the order placed or changed at that second, and only then', () => {
    const f = attributeBrokerFees(journal, orders);
    expect(f.find((x) => x.entryId === buyFee.id)).toMatchObject({ orderId: 1, isBuy: true, link: 'time' });
    expect(f.find((x) => x.entryId === relistFee.id)).toMatchObject({ orderId: 2, isBuy: false });
    expect(f.find((x) => x.entryId === firstSellFee.id)).toMatchObject({ orderId: null, link: null });
  });
  it('splits a sum exactly', () => {
    const parts = allocateIsk(100, [1, 1, 1]);
    expect(sumIsk(parts)).toBe(100);
    expect(parts).toEqual([33.34, 33.33, 33.33]);
    expect(allocateIsk(10, [0, 0])).toEqual([5, 5]);
  });
});

describe('STATION TRADING #001', () => {
  it('reproduces the old report: FIFO over everything mixes in older units and found no tax', () => {
    const noTax = journal.filter((e) => e.refType !== 'transaction_tax');
    const r = reconcile(transactions, noTax, 'fifo');
    const t = r.types.find((x) => x.typeId === ITEM)!;
    expect(t.boughtQty).toBe(55);
    expect(t.boughtValue).toBe(12_593_500);
    expect(t.soldValue).toBe(16_101_000);
    expect(t.openQty).toBe(5);
    expect(t.openCost).toBe(1_103_500);
    // 16,101,000 − (5 × 311,700 + 45 × 220,700): the 4,611,000 of the report, with tax treated as zero.
    expect(t.realized).toBe(4_611_000);
    expect(r.salesWithoutTax).toBe(2);
  });
  it('now finds the tax even when the journal entries carry no context', () => {
    const r = reconcile(transactions, journal, 'fifo');
    expect(r.salesWithoutTax).toBe(0);
    expect(r.types.find((x) => x.typeId === ITEM)!.realized).toBe(diffIsk(4_611_000, sumIsk([taxOn(9_660_000, RATE), taxOn(6_441_000, RATE)])));
  });
  it('counts only the linked transactions in the experiment cycle', () => {
    const l = buildLedger(input());
    const c = l.cycles.find((x) => x.source === 'experiment')!;
    expect(c.experiment).toMatchObject({ name: 'STATION TRADING #001' });
    expect(c.boughtQty).toBe(50);
    expect(c.acquisitionCost).toBe(11_035_000);
    expect(c.soldQty).toBe(50);
    expect(c.grossRevenue).toBe(16_101_000);
    expect(c.matchedCost).toBe(11_035_000);
    expect(c.remainingQty).toBe(0);
    const tax = sumIsk([taxOn(9_660_000, RATE), taxOn(6_441_000, RATE)]);
    expect(c.salesTax).toMatchObject({ recorded: tax, estimated: 0, missingSales: 0 });
    expect(c.brokerFees.buy).toBe(37_183.95);
    expect(c.brokerFees.buyApplicable).toBe(37_183.95);
    expect(c.brokerFees.sell).toBe(27_000);
    // The fee of the first sell order could not be tied; it is the only trade of its day, so it is
    // allocated to this cycle by turnover and the result is an estimate.
    expect(c.brokerFees.allocated).toBe(54_000);
    expect(c.confirmedSubtotal).toBe(diffIsk(16_101_000, sumIsk([11_035_000, tax, 37_183.95, 27_000])));
    expect(c.realizedNet).toBe(diffIsk(c.confirmedSubtotal, 54_000));
    expect(c.confidence).toBe('estimated');
    expect(c.investedCapital).toBe(sumIsk([11_035_000, 37_183.95]));
    expect(c.roi).toBeCloseTo((c.realizedNet / c.investedCapital) * 100, 10);
    expect(c.classification).toMatchObject({ activity: 'trading', provenance: 'experiment', confidence: 'confirmed' });
    expect(c.orderIds.sort()).toEqual([1, 2]);
  });
  it('keeps the five older units apart: bought outside the experiment, they are a general purchase', () => {
    const l = buildLedger(input());
    expect(l.cycles).toHaveLength(1);
    const f = l.flows.find((x) => x.transactionId === old.id)!;
    expect(f).toMatchObject({ side: 'purchase', qty: 5, gross: 1_558_500 });
    expect(f.classification).toMatchObject({ activity: 'personal', provenance: 'default' });
    expect(l.purchases.map((p) => p.transactionId).sort()).toEqual([b1.id, b2.id, b3.id].sort());
  });
  it('a missing tax is INCOMPLETE, with the estimate shown apart', () => {
    const l = buildLedger(input({ journal: journal.filter((e) => e.refType !== 'transaction_tax') }));
    const c = l.cycles.find((x) => x.source === 'experiment')!;
    expect(c.confidence).toBe('incomplete');
    expect(c.salesTax.missingSales).toBe(2);
    expect(c.salesTax.estimated).toBe(sumIsk([taxOn(9_660_000, RATE), taxOn(6_441_000, RATE)]));
    expect(c.confirmedSubtotal).toBe(diffIsk(16_101_000, sumIsk([11_035_000, 37_183.95, 27_000])));
    expect(c.estimates.join(' ')).toMatch(/3.37%/);
  });
  it('never counts one transaction in two experiments', () => {
    const twin: Experiment = { ...experiment, id: 'st2', name: 'Copy', trades: [{ ...experiment.trades[0]!, id: 'tr2', txIds: [b1.id] }] };
    const l = buildLedger(input({ experiments: [experiment, twin] }));
    expect(l.conflicts).toEqual([{ transactionId: b1.id, kept: 'STATION TRADING #001 / Small Core Defense Field Extender I', ignored: 'Copy / Small Core Defense Field Extender I' }]);
    expect(l.cycles.filter((c) => c.buyTransactionIds.includes(b1.id))).toHaveLength(1);
  });
  it('without registration the same trades are general sales and purchases, never trading profit', () => {
    const l = buildLedger(input({ experiments: [] }));
    expect(l.cycles).toEqual([]);
    expect(l.flows.filter((f) => f.side === 'sale').every((f) => f.classification.activity === 'liquidation')).toBe(true);
    expect(l.flows.filter((f) => f.side === 'purchase').every((f) => f.classification.activity === 'personal')).toBe(true);
    const r = resultsByActivity(l, journal, EMPTY_NOTES, T0, T0 + 10 * DAY, T0 - DAY);
    expect(r.lines.find((x) => x.activity === 'trading')).toBeUndefined();
    expect(r.unclassified).toEqual({ cycles: 0, flows: 0, entries: 0 });
    const loot = r.lines.find((x) => x.activity === 'liquidation')!;
    expect(loot.isProfit).toBe(false);
    expect(loot.income).toBe(16_101_000);
    // Marking the item as trading (old notes keep working) turns its history into trade cycles again.
    const confirmed = buildLedger(input({ experiments: [], notes: { ...EMPTY_NOTES, typeRules: { [ITEM]: 'trading' } } }));
    expect(confirmed.cycles.find((x) => x.typeId === ITEM)!.classification.provenance).toBe('player');
    expect(confirmed.flows).toEqual([]);
  });
});

describe('activities and inventory', () => {
  const INJ = 40520;
  const ORE = 1230;
  const local: { t: WalletTransaction[]; j: WalletEntry[] } = { t: [], j: [] };
  let id = 50_000;
  const add = (date: number, typeId: number, isBuy: boolean, qty: number, price: number) => {
    const value = lineValue(price, qty);
    const e: WalletEntry = { id: id++, date, refType: 'market_transaction', amount: isBuy ? -value : value, balance: null, description: '', contextId: null, contextType: null, tax: null };
    local.j.push(e);
    local.t.push({ id: id++, date, typeId, qty, unitPrice: price, isBuy, locationId: 1, journalRefId: e.id, isPersonal: true });
    if (!isBuy) local.j.push({ ...e, id: id++, refType: 'transaction_tax', amount: -taxOn(value, RATE) });
  };
  add(T0, INJ, true, 7, 720_000_000);
  add(T0 + H, ORE, false, 1000, 100);
  local.j.push({ id: id++, date: T0 + 2 * H, refType: 'bounty_prizes', amount: 1_500_000, balance: null, description: '', contextId: null, contextType: null, tax: null });
  const item = (t: number) => (t === ORE ? { group: 'Veldspar', category: 'Asteroid' } : t === INJ ? { group: 'Skill Injectors', category: 'Accessories' } : null);
  const base = (notes: LedgerNotes = EMPTY_NOTES): LedgerInput => ({ transactions: local.t, journal: local.j, orders: [], experiments: [], notes, method: 'fifo', salesTaxRate: RATE, item, now: T0 + DAY });

  it('classifies by evidence: ore sale estimated by item, bounties by journal type, purchases as expenses', () => {
    const l = buildLedger(base());
    expect(l.flows.find((f) => f.typeId === ORE)!.classification).toMatchObject({ activity: 'ore', provenance: 'itemType', confidence: 'estimated' });
    const r = resultsByActivity(l, local.j, EMPTY_NOTES, T0, T0 + DAY, T0);
    expect(r.lines.find((x) => x.activity === 'pve')!.income).toBe(1_500_000);
    expect(r.lines.find((x) => x.activity === 'ore')!.net).toBe(diffIsk(100_000, taxOn(100_000, RATE)));
    expect(r.lines.find((x) => x.activity === 'personal')!.expenses).toBe(5_040_000_000);
    expect(r.purchasesHeld).toBe(0);
    expect(l.cycles).toEqual([]);
    expect(reconcileInventory(l, [], [], EMPTY_NOTES)).toEqual([]);
  });
  const asTrading = (n: LedgerNotes = EMPTY_NOTES): LedgerNotes => ({ ...n, typeRules: { ...n.typeRules, [INJ]: 'trading' } });
  it('finds phantom inventory of trading goods and never decides its fate alone', () => {
    const l = buildLedger(base(asTrading()));
    expect(resultsByActivity(l, local.j, asTrading(), T0, T0 + DAY, T0).purchasesHeld).toBe(5_040_000_000);
    const rows = reconcileInventory(l, [], [], EMPTY_NOTES);
    expect(rows[0]).toMatchObject({ typeId: INJ, accountingQty: 7, physicalQty: 0, unexplainedQty: 7, phantomCost: 5_040_000_000, backedCost: 0, status: 'phantom' });
    expect(reconcileInventory(l, null, [], EMPTY_NOTES)[0]!.status).toBe('nodata');
  });
  it('a disposition from the player explains the gap and becomes an expense', () => {
    const notes = readLedgerNotes({ typeRules: { [INJ]: 'trading' }, dispositions: { [INJ]: [{ qty: 7, kind: 'consumed', at: T0 + 3 * H, note: '' }] } });
    const l = buildLedger(base(notes));
    expect(reconcileInventory(l, [], [], notes)[0]).toMatchObject({ unexplainedQty: 0, status: 'ok' });
    const r = resultsByActivity(l, local.j, notes, T0, T0 + DAY, T0);
    expect(r.lines.find((x) => x.activity === 'personal')!.expenses).toBe(5_040_000_000);
  });
  it('counts assets by where they are, and listed units', () => {
    const l = buildLedger(base(asTrading()));
    const a = (flag: string, qty: number, type: 'station' | 'item' = 'station'): Asset => ({ itemId: id++, typeId: INJ, qty, locationId: 1, locationType: type, locationFlag: flag, isSingleton: false, isBpc: false });
    const rows = reconcileInventory(l, [a('Hangar', 2), a('Cargo', 1, 'item')], [{ ...order(9, false, T0, 1, 3, INJ), volumeRemain: 3, state: 'open' }], EMPTY_NOTES);
    expect(rows[0]).toMatchObject({ physical: { available: 2, cargo: 1, listed: 3 }, physicalQty: 6, unexplainedQty: 1 });
  });
  it('reads player notes defensively', () => {
    expect(readLedgerNotes({ typeRules: { 1: 'trading', x: 'trading', 2: 'bogus' }, cycles: { 'hist:1:2': 'pve', 'bad key': 'pve' }, dispositions: { 3: [{ qty: -1, kind: 'consumed', at: 1 }] }, transactions: { 5: 'liquidation', 6: 'bogus' }, matches: { 7: 'st1:tr1', 8: '-', 9: 'no colon here' } })).toEqual({ typeRules: { 1: 'trading' }, cycles: { 'hist:1:2': 'pve' }, entries: {}, transactions: { 5: 'liquidation' }, matches: { 7: 'st1:tr1', 8: '-' }, dispositions: {} });
  });
});

describe('formula audit against the EVE University wiki (Trading, checked 2026-12-16)', async () => {
  const { relistFee, brokerFee } = await import('../src/core/finance');
  const { toCents, toIsk } = await import('../src/core/money');
  it('relist fee: 26% of the broker fee on the new value plus the full fee on the raise', () => {
    // Wiki example: 1.88% broker fee, Advanced Broker Relations IV (discount 50 + 6 × 4 = 74%).
    expect(toIsk(relistFee(toCents(70_000), toCents(60_000), 1.88, 74))).toBe(530.16);
    expect(toIsk(relistFee(toCents(50_000), toCents(60_000), 1.88, 74))).toBe(244.4);
  });
  it('broker fee has a 100 ISK minimum and none on instant trades', () => {
    expect(toIsk(brokerFee(toCents(1000), 3, 'passive'))).toBe(100);
    expect(toIsk(brokerFee(toCents(1_000_000), 1.5, 'passive'))).toBe(15_000);
    expect(toIsk(brokerFee(toCents(1_000_000), 1.5, 'immediate'))).toBe(0);
  });
  it('sales tax at Accounting V: 7.5% × (1 − 0.55)', () => {
    expect(taxOn(1_000_000, 7.5 * (1 - 0.11 * 5))).toBe(33_750);
  });
});
