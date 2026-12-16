// Fractional ISK across the money path. The 0.8.0-beta.2 fixtures used whole-ISK prices only, so a split of a
// shared sales tax by ISK turnover (prorate with a fractional "part") never ran; real ESI amounts have cents
// and the finance page crashed with "21351980.25 cannot be converted to a BigInt". All data here is made up.
import { describe, expect, it, vi } from 'vitest';
import type { CharacterData, CharOrder, WalletEntry, WalletTransaction } from '../src/core/capsuleer';
import { attributeBrokerFees, attributeTaxes } from '../src/core/fees';
import { allocateIsk, diffIsk, lineValue, perUnit, prorate, sumIsk, taxOn } from '../src/core/finance';
import { buildLedger, EMPTY_NOTES, ledgerCapital, reconcileInventory, resultsByActivity } from '../src/core/ledger';
import { toCents, toIsk } from '../src/core/money';
import { buildReport, reportJson } from '../src/core/report';
import { readFileSync } from 'node:fs';
import { Sde, type SdeFile } from '../src/core/sde';
import { financeReport } from '../src/ui/reports/finance';

const sdeFixture = new Sde(JSON.parse(readFileSync('public/sde.json', 'utf8')) as SdeFile);
vi.mock('../src/state/app', () => ({ sde: () => sdeFixture }));

const H = 3_600_000;
const DAY = 24 * H;
const T0 = Date.UTC(2026, 11, 1, 10);
const ITEM = 31788;
const BIG = 21_351_980.25;

describe('stores', () => {
  it('start() hydrates every persistent store of the app, so player decisions are saved', () => {
    const src = readFileSync('src/state/app.ts', 'utf8');
    const names = [...src.matchAll(/(?:export )?const (\w+) = persistentStore/g)].map((m) => m[1]!);
    const list = /await Promise\.all\(\[([^\]]+)\]\.map\(\(s\) => s\.hydrate\(\)\)\)/.exec(src)![1]!.split(',').map((x) => x.trim());
    expect(names.length).toBeGreaterThan(5);
    for (const n of names) expect(list).toContain(n);
  });
});

describe('money representation', () => {
  it('holds hundredths of ISK exactly', () => {
    expect(toCents(BIG)).toBe(2_135_198_025n);
    expect(toIsk(toCents(BIG))).toBe(BIG);
    expect(toCents(0.01)).toBe(1n);
    expect(toCents(-0.01)).toBe(-1n);
    expect(toCents(-1234.56)).toBe(-123_456n);
    // Floating noise from ESI sums (0.1 + 0.2) lands on the right cent.
    expect(toCents(0.1 + 0.2)).toBe(30n);
  });
  it('rejects missing and invalid amounts instead of turning them into zero', () => {
    expect(() => toCents(Number.NaN)).toThrow(RangeError);
    expect(() => toCents(Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => lineValue(BIG, 1.5)).toThrow(/whole number/);
    expect(() => lineValue(BIG, -1)).toThrow(/whole number/);
  });
  it('multiplies, sums and subtracts fractional amounts without drift', () => {
    expect(lineValue(BIG, 1)).toBe(BIG);
    expect(lineValue(BIG, 3)).toBe(64_055_940.75);
    expect(lineValue(0.01, 1)).toBe(0.01);
    expect(sumIsk(Array(1000).fill(0.01))).toBe(10);
    expect(sumIsk([BIG, -0.25, -21_351_980])).toBe(0);
    expect(diffIsk(BIG, 0.26)).toBe(21_351_979.99);
  });
  it('keeps large wallet balances to the cent up to the documented bound', () => {
    // A double holds every cent up to about 70 trillion ISK (2^46); 10 trillion is checked here.
    expect(sumIsk([9_999_999_999_999.99, 0.01])).toBe(10_000_000_000_000);
    expect(toCents(9_999_999_999_999.99)).toBe(999_999_999_999_999n);
    expect(lineValue(4_999_999.99, 1_000_000)).toBe(4_999_999_990_000);
  });
  it('prorate takes whole units only and says what to use instead', () => {
    expect(prorate(BIG, 1, 4)).toBe(5_337_995.06);
    expect(perUnit(-0.03, 2)).toBe(-0.02);
    expect(() => prorate(1000, BIG, BIG * 2)).toThrow(/allocateIsk/);
  });
  it('allocateIsk splits by fractional ISK weights and never loses a cent', () => {
    const parts = allocateIsk(-1_234_567.89, [BIG, 0.01, 7_000_000.37]);
    expect(sumIsk(parts)).toBe(-1_234_567.89);
    expect(parts[1] === 0).toBe(true);
    expect(parts[0]! < parts[2]!).toBe(true);
    expect(allocateIsk(0.01, [BIG, BIG])).toEqual([0.01, 0]);
  });
});

// A buy order filled in three parts, two sales of one second sharing one tax entry (the path that crashed),
// a sale with its own context-linked tax and fractional broker fees.
let id = 5000;
const journal: WalletEntry[] = [];
const transactions: WalletTransaction[] = [];
const je = (date: number, refType: string, amount: number, context: number | null = null): WalletEntry => {
  const e = { id: id++, date, refType, amount, balance: null, description: '', contextId: context, contextType: context ? 'market_transaction_id' : null, tax: null };
  journal.push(e);
  return e;
};
const tx = (date: number, isBuy: boolean, qty: number, price: number): WalletTransaction => {
  const ref = je(date, 'market_transaction', isBuy ? -lineValue(price, qty) : lineValue(price, qty));
  const t = { id: id++, date, typeId: ITEM, qty, unitPrice: price, isBuy, locationId: 60003760, journalRefId: ref.id, isPersonal: true };
  transactions.push(t);
  return t;
};
const buyFee = je(T0, 'brokers_fee', -320_279.7);
tx(T0 + H, true, 7, BIG);
tx(T0 + 2 * H, true, 5, BIG);
tx(T0 + 3 * H, true, 1, 21_351_980.24);
const second = T0 + DAY;
const a = tx(second, false, 4, 23_100_000.37);
const b = tx(second, false, 6, 23_100_000.37);
const sharedTax = je(second, 'transaction_tax', -7_785_000.12);
const c = tx(T0 + 2 * DAY, false, 2, 23_500_000.5);
const ownTax = je(T0 + 2 * DAY, 'transaction_tax', -1_583_900.03, c.id);
const sellFee = je(T0 + DAY - H, 'brokers_fee', -2_310_000.04);
const orders: CharOrder[] = [
  { orderId: 1, typeId: ITEM, isBuy: true, price: BIG, volumeTotal: 13, volumeRemain: 0, minVolume: 1, locationId: 60003760, regionId: 10000002, range: 'station', issued: buyFee.date, durationDays: 90, escrow: null, state: 'expired', isCorporation: false },
  { orderId: 2, typeId: ITEM, isBuy: false, price: 23_100_000.37, volumeTotal: 13, volumeRemain: 1, minVolume: 1, locationId: 60003760, regionId: 10000002, range: 'station', issued: sellFee.date, durationDays: 90, escrow: null, state: 'open', isCorporation: false },
];
// The player marked this item as trading, so its history forms one trade cycle (the migration path).
const ledgerInput = { transactions, journal, orders, experiments: [], notes: { ...EMPTY_NOTES, typeRules: { [ITEM]: 'trading' as const } }, method: 'fifo' as const, salesTaxRate: 3.37, item: () => null, now: T0 + 5 * DAY };

/** The same sums done by hand in cents, independently of the engine. */
const cents = (x: number) => Math.round(x * 100);

describe('fractional ESI amounts through the financial engine', () => {
  it('splits a shared tax of one second by turnover, exact to the cent', () => {
    const taxes = attributeTaxes(transactions, journal);
    const ta = taxes.get(a.id)!;
    const tb = taxes.get(b.id)!;
    expect(ta.link).toBe('shared');
    expect(cents(ta.amount) + cents(tb.amount)).toBe(cents(-sharedTax.amount));
    expect(Math.abs(ta.amount / tb.amount - 4 / 6)).toBeLessThan(1e-6);
    expect(taxes.get(c.id)).toEqual({ amount: -ownTax.amount, link: 'context' });
  });
  it('ties fractional broker fees to orders by time', () => {
    const fees = attributeBrokerFees(journal, orders);
    expect(fees.map((f) => [f.amount, f.orderId])).toEqual([[320_279.7, 1], [2_310_000.04, 2]]);
  });
  it('builds the cycle with every amount to the cent', () => {
    const l = buildLedger(ledgerInput);
    expect(l.cycles).toHaveLength(1);
    const cy = l.cycles[0]!;
    const buyCost = 12 * cents(BIG) + cents(21_351_980.24);
    const gross = 10 * cents(23_100_000.37) + 2 * cents(23_500_000.5);
    // FIFO: 12 units at BIG are sold first.
    const soldCost = 12 * cents(BIG);
    const buyShare = Math.round((cents(320_279.7) * 12) / 13);
    const tax = cents(7_785_000.12) + cents(1_583_900.03);
    expect(cents(cy.acquisitionCost)).toBe(buyCost);
    expect(cents(cy.grossRevenue)).toBe(gross);
    expect(cents(cy.matchedCost)).toBe(soldCost);
    expect(cents(cy.salesTax.recorded)).toBe(tax);
    expect(cents(cy.brokerFees.buyApplicable)).toBe(buyShare);
    expect(cents(cy.brokerFees.sell)).toBe(cents(2_310_000.04));
    expect(cents(cy.realizedNet)).toBe(gross - soldCost - tax - buyShare - cents(2_310_000.04));
    expect(cy.confidence).toBe('estimated'); // the shared tax is split by turnover
    expect(cy.remainingQty).toBe(1);
    expect(cents(cy.remainingCost)).toBe(cents(21_351_980.24));
    for (const v of [cy.realizedNet, cy.grossRevenue, cy.matchedCost, cy.totalTradingCosts, cy.investedCapital]) expect(Number.isInteger(Math.round(v * 100))).toBe(true);
  });
  it('period results, inventory and capital work on the same data', () => {
    const l = buildLedger(ledgerInput);
    const inv = reconcileInventory(l, [], [orders[1]!], EMPTY_NOTES);
    expect(inv[0]).toMatchObject({ typeId: ITEM, status: 'ok' });
    const cap = ledgerCapital(l, inv, ledgerInput.now);
    expect(cap.inventoryAtCost).toBe(21_351_980.24);
    const r = resultsByActivity(l, journal, EMPTY_NOTES, T0 - DAY, T0 + 5 * DAY, T0 - 2 * DAY);
    expect(r.unclassified).toEqual({ cycles: 0, flows: 0, entries: 0 });
    const t = r.lines.find((x) => x.activity === 'trading')!;
    expect(t.isProfit).toBe(true);
    expect(t.net).toBe(l.cycles[0]!.realizedNet);
  });
  it('AI export carries the engine numbers unchanged and serializes them as plain numbers', () => {
    const l = buildLedger(ledgerInput);
    const inv = reconcileInventory(l, [], [orders[1]!], EMPTY_NOTES);
    const r = resultsByActivity(l, journal, EMPTY_NOTES, T0 - DAY, T0 + 5 * DAY, T0 - 2 * DAY);
    const data = { characterId: 1, journal: { value: journal, fetchedAt: T0 }, transactions: { value: transactions, fetchedAt: T0 } } as unknown as CharacterData;
    const built = financeReport(data, l, inv, r, '30 днів', null);
    const json = JSON.parse(reportJson(buildReport({ ...built, character: null }, { now: T0, timezone: 'UTC', anonymize: false })));
    const cy = json.payload.ledger.cycles[0];
    expect(cy.realizedNet).toBe(l.cycles[0]!.realizedNet);
    expect(cy.grossRevenue).toBe(l.cycles[0]!.grossRevenue);
    expect(JSON.stringify(json)).not.toMatch(/\d+n\b/);
  });
  it('tax estimate for a missing tax entry stays fractional and separate', () => {
    expect(taxOn(lineValue(BIG, 3), 3.37)).toBe(2_158_685.2);
  });
});
