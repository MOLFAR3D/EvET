import { describe, expect, it } from 'vitest';
import { saleProceeds, sumIsk, unitProceeds, valueOfVolume } from '../src/core/finance';
import { GASES, MINING_SHIPS, MINING_UPGRADES, ORE_MODULES, ORES, oreYield, priceIds } from '../src/core/mining';
import { emptyBook } from '../src/core/orderIndex';
import { compressedPerRawM3, valueResource } from '../src/core/resource';
import { DEFAULT_SETTINGS } from '../src/core/settings';
import type { BookEntry, Level } from '../src/core/types';

const fees = DEFAULT_SETTINGS.fees; // 7.5% tax, 2.4% broker
const book = (buys: Level[], sells: Level[]): BookEntry => ({ book: { ...emptyBook(1), buys, sells }, fetchedAt: 0, lastModified: 0, expires: 0 });

describe('sale proceeds in exact cents', () => {
  it('takes only the tax from an immediate sale', () => expect(saleProceeds(1000, fees, 'immediate')).toBe(925));
  it('takes the broker fee from a placed order, at least 100 ISK', () => {
    expect(saleProceeds(1000, fees, 'passive')).toBe(825);
    expect(saleProceeds(1_000_000, fees, 'passive')).toBe(901_000);
  });
  it('keeps a missing price missing', () => expect(saleProceeds(null, fees, 'passive')).toBeNull());
  it('does not apply the order minimum to one unit of a larger order', () => expect(unitProceeds(10, fees, 'passive')).toBe(9.01));
  it('rounds to the cent where floating point would drift', () => {
    expect(unitProceeds(0.1, fees, 'immediate')).toBe(0.09);
    expect(sumIsk([0.1, 0.2, null, 0.3])).toBe(0.6);
  });
  it('values a volume at a rate', () => {
    expect(valueOfVolume(1234.5, 100.01)).toBe(123_462.35);
    expect(valueOfVolume(10, null)).toBeNull();
  });
});

describe('resource value', () => {
  it('gives ISK per m³ after the tax and compares the compressed form per raw m³', () => {
    const raw = valueResource(0.1, book([[10, 1000, 1]], [[12, 1000, 1]]), null, DEFAULT_SETTINGS, 0);
    expect(raw.netUnit).toBe(9.25);
    expect(raw.netM3).toBeCloseTo(92.5);
    expect(raw.netOrderM3).toBeCloseTo(108.1);
    const compressed = valueResource(0.001, book([[11, 1000, 1]], []), null, DEFAULT_SETTINGS, 0);
    expect(compressedPerRawM3(compressed, 0.1)).toBeCloseTo(101.7);
    expect(compressed.sellM3).toBeNull();
  });
  it('has no price without orders', () => {
    const v = valueResource(1, book([], []), null, DEFAULT_SETTINGS, 0);
    expect(v).toMatchObject({ buy: null, netUnit: null, netM3: null, liquidity: 'none' });
    expect(compressedPerRawM3(v, 1)).toBeNull();
  });
});

describe('mining catalog', () => {
  it('has ores and gases with positive volumes and unique ids', () => {
    for (const r of [...ORES, ...GASES]) {
      expect(r.volume, r.name).toBeGreaterThan(0);
      if (r.compressedId) expect(r.compressedVolume!).toBeLessThan(r.volume);
    }
    expect(new Set(ORES.map((r) => r.id)).size).toBe(ORES.length);
    expect(ORES.find((r) => r.name === 'Veldspar')).toMatchObject({ kind: 'classic', family: 'Veldspar' });
  });
  it('asks prices for both forms once', () => {
    const v = ORES.filter((r) => r.family === 'Veldspar');
    expect(priceIds([...v, ...v])).toHaveLength(v.length * 2);
  });
});

describe('ore yield', () => {
  const venture = MINING_SHIPS.find((s) => s.name === 'Venture')!;
  const miner = ORE_MODULES.find((m) => m.name === 'Miner I')!;
  it('multiplies role, skill and upgrade bonuses', () => {
    const none = oreYield({ ship: venture, module: miner, count: 2, upgrades: [], skills: {} });
    expect(none.perCycle).toBeCloseTo(miner.amount * (1 + venture.oreRole / 100));
    const up = MINING_UPGRADES[0]!;
    const all = oreYield({ ship: venture, module: miner, count: 2, upgrades: [up.id], skills: { Mining: 4, Astrogeology: 2, 'Mining Frigate': 3 } });
    expect(all.perCycle).toBeCloseTo(none.perCycle * 1.2 * 1.1 * 1.15 * (1 + up.bonus / 100));
  });
  it('turns cycles into an hour with the average gain of critical cycles', () => {
    const y = oreYield({ ship: venture, module: miner, count: 2, upgrades: [], skills: {} });
    const crit = 1 + (miner.critChance / 100) * (miner.critBonus / 100);
    expect(y.perHour).toBeCloseTo(2 * y.perCycle * crit * (3600 / miner.cycle));
    expect(y.fillMinutes).toBeCloseTo((venture.hold / y.perHour) * 60);
  });
  it('lists missing skills and mines nothing without modules', () => {
    const y = oreYield({ ship: venture, module: miner, count: 0, upgrades: [], skills: {} });
    expect(y.perHour).toBe(0);
    expect(y.fillMinutes).toBeNull();
    expect(y.missing.map((m) => m[0])).toEqual(expect.arrayContaining(['Mining Frigate', 'Mining']));
  });
});
