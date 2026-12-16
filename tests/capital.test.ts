// Wallet balances and orders below are made up for the tests.
import { describe, expect, it } from 'vitest';
import type { CharOrder } from '../src/core/capsuleer';
import { capitalBreakdown, effectiveBudget, withBudget } from '../src/core/capital';
import { DEFAULT_SETTINGS, sanitizeSettings } from '../src/core/settings';

const wallet = { balance: 200_000_000, fetchedAt: 1000, character: 'Test Pilot' };
const base = { budget: 30_000_000, budgetMode: 'manual' as const, budgetPercent: 25, budgetReserve: 50_000_000 };
const order = (o: Partial<CharOrder>): CharOrder => ({
  orderId: 1, typeId: 34, isBuy: false, price: 10, volumeTotal: 100, volumeRemain: 100, minVolume: 1, locationId: 60003760, regionId: 10000002,
  range: 'station', issued: 0, durationDays: 90, escrow: null, state: 'open', isCorporation: false, ...o,
});

describe('trading budget', () => {
  it('keeps the typed budget in manual mode, whatever the wallet', () => {
    expect(effectiveBudget(base, wallet)).toMatchObject({ budget: 30_000_000, source: 'user', balance: 200_000_000 });
    expect(effectiveBudget(base, null)).toMatchObject({ budget: 30_000_000, source: 'user', balance: null });
  });
  it('takes a share of the wallet or the wallet minus the reserve', () => {
    expect(effectiveBudget({ ...base, budgetMode: 'walletPercent' }, wallet)).toMatchObject({ budget: 50_000_000, source: 'wallet', fetchedAt: 1000 });
    expect(effectiveBudget({ ...base, budgetMode: 'walletReserve' }, wallet)).toMatchObject({ budget: 150_000_000, source: 'wallet' });
    expect(effectiveBudget({ ...base, budgetMode: 'walletReserve', budgetReserve: 300_000_000 }, wallet).budget).toBe(0);
    expect(effectiveBudget({ ...base, budgetMode: 'walletPercent' }, { ...wallet, balance: -5 }).budget).toBe(0);
    expect(effectiveBudget({ ...base, budgetMode: 'walletPercent', budgetPercent: 33 }, { ...wallet, balance: 100 }).budget).toBe(33);
  });
  it('falls back to the typed budget and says so when the wallet is unknown', () => {
    const r = effectiveBudget({ ...base, budgetMode: 'walletReserve' }, null);
    expect(r).toMatchObject({ budget: 30_000_000, source: 'fallback', balance: null });
    expect(r.note).toContain('невідомий');
  });
  it('hands market pages settings with the effective budget and leaves the rest alone', () => {
    const s = { ...DEFAULT_SETTINGS, ...base, budgetMode: 'walletPercent' as const };
    const t = withBudget(s, effectiveBudget(s, wallet));
    expect(t.budget).toBe(50_000_000);
    expect(t.fees).toBe(s.fees);
    expect(s.budget).toBe(30_000_000);
    expect(withBudget(DEFAULT_SETTINGS, effectiveBudget(DEFAULT_SETTINGS, wallet))).toBe(DEFAULT_SETTINGS);
  });
  it('reads old settings as manual and keeps their budget', () => {
    const old = sanitizeSettings({ budget: 77_000_000, totalCapital: 100_000_000 });
    expect(old).toMatchObject({ budget: 77_000_000, budgetMode: 'manual', budgetPercent: 50, budgetReserve: 0 });
    expect(sanitizeSettings({ budgetMode: 'everything', budgetPercent: 500, budgetReserve: -1 })).toMatchObject({ budgetMode: 'manual', budgetPercent: 100, budgetReserve: 0 });
    expect(sanitizeSettings({ budgetMode: 'walletReserve' }).budgetMode).toBe('walletReserve');
  });
});

describe('capital breakdown', () => {
  it('adds escrow and listed sell orders to the wallet, without corporation or closed orders', () => {
    const orders = [
      order({ isBuy: true, price: 1000, volumeRemain: 50, escrow: 20_000 }),
      order({ price: 500, volumeRemain: 10 }),
      order({ price: 999, volumeRemain: 1000, isCorporation: true }),
      order({ price: 999, volumeRemain: 1000, state: 'expired' }),
    ];
    const b = effectiveBudget({ ...base, budgetMode: 'walletReserve' }, wallet);
    expect(capitalBreakdown(200_000_000, orders, b, base.budgetReserve)).toMatchObject({
      balance: 200_000_000, reserve: 50_000_000, budget: 150_000_000, escrow: 20_000, buyOutstanding: 30_000, sellListed: 5000, sellOrders: 1, buyOrders: 1, total: 200_025_000,
      inventoryAtCost: null, realized30: null,
      // From the wallet: escrow already left the wallet, only the rest of the buy orders is taken off.
      available: 150_000_000 - 30_000,
    });
  });
  it('takes escrow, unpaid buys and held goods off a typed budget, once each', () => {
    const orders = [order({ isBuy: true, price: 500, volumeRemain: 100, escrow: 20_000 })];
    const c = capitalBreakdown(200_000_000, orders, effectiveBudget(base, wallet), 0, { inventoryAtCost: 1_000_000, realized30: 250_000 });
    expect(c.available).toBe(30_000_000 - 20_000 - 30_000 - 1_000_000);
    expect(c.realized30).toBe(250_000);
    expect(capitalBreakdown(null, orders, effectiveBudget({ ...base, budget: 10 }, null), 0).available).toBe(0);
  });
  it('has no total without a wallet and no reserve outside the reserve mode', () => {
    const b = effectiveBudget(base, null);
    expect(capitalBreakdown(null, [], b, 50_000_000)).toMatchObject({ total: null, reserve: 0, escrow: 0 });
  });
});
