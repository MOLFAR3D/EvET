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

describe('barges, exhumers and ice', async () => {
  const m = await import('../src/core/mining');
  const ship = (n: string) => m.MINING_SHIPS.find((s) => s.name === n)!;
  it('fits strip miners and ice harvesters only on barges', () => {
    expect(m.oreModulesFor(ship('Hulk'))).toEqual(m.STRIP_MINERS);
    expect(m.oreModulesFor(ship('Venture'))).toEqual(m.LASERS);
    expect(m.iceModulesFor(ship('Covetor'))).toEqual(m.ICE_HARVESTERS);
    expect(m.iceModulesFor(ship('Endurance'))).toEqual(m.ICE_LASERS);
    expect(m.moduleSlots(ship('Hulk'))).toBe(2);
  });
  it('shortens the strip miner cycle by the ship bonuses from the SDE', () => {
    const strip = m.STRIP_MINERS[0]!;
    const y = m.oreYield({ ship: ship('Hulk'), module: strip, count: 2, upgrades: [], skills: { Exhumers: 5 } });
    // Hulk: role 15 % and Exhumers 3 % per level.
    expect(y.cycle).toBeCloseTo(strip.cycle * 0.85 * 0.85, 6);
    const laser = m.oreYield({ ship: ship('Venture'), module: m.LASERS[0]!, count: 2, upgrades: [], skills: {} });
    expect(laser.cycle).toBe(m.LASERS[0]!.cycle);
  });
  it('counts ice by blocks per cycle', () => {
    const y = m.iceYield({ ship: ship('Covetor'), module: m.ICE_HARVESTERS[0]!, count: 2, upgrades: [], skills: { 'Ice Harvesting': 5, 'Mining Barge': 5 } });
    // 240 s × (1 − 30 %) role × (1 − 25 %) skill × (1 − 15 %) Mining Barge.
    expect(y.cycle).toBeCloseTo(107.1, 6);
    expect(y.blocksPerHour).toBeCloseTo(7200 / 107.1, 6);
    expect(y.perHour).toBeCloseTo((7200 / 107.1) * 1000, 3);
    const up = m.iceYield({ ship: ship('Covetor'), module: m.ICE_HARVESTERS[0]!, count: 2, upgrades: [m.ICE_UPGRADES[1]!.id], skills: { 'Ice Harvesting': 5, 'Mining Barge': 5 } });
    expect(up.cycle).toBeCloseTo(107.1 * 0.91, 6);
    expect(m.iceYield({ ship: ship('Venture'), module: m.ICE_HARVESTERS[0]!, count: 2, upgrades: [], skills: {} }).count).toBe(0);
  });
  it('knows Alpha clones cannot harvest ice', () => {
    expect(m.ALPHA_LIMITS['Ice Harvesting']).toBe(0);
  });
});

describe('implants and rigs', async () => {
  const m = await import('../src/core/mining');
  const ship = (n: string) => m.MINING_SHIPS.find((s) => s.name === n)!;
  const byName = (n: string) => m.MINING_IMPLANTS.find((x) => x.name === n)!;
  const mx5 = byName("Inherent Implants 'Highwall' Mining MX-1005");
  const michi = byName("Michi's Excavation Augmentor");
  const ih5 = byName("Inherent Implants 'Yeti' Ice Harvesting IH-1005");
  const gh5 = byName("Eifyr and Co. 'Alchemist' Gas Harvesting GH-805");
  const rig = m.MINING_RIGS.find((x) => x.name === 'Medium Ice Harvester Accelerator I')!;

  it('reads implant slots and bonuses from the SDE', () => {
    expect([mx5.slot, mx5.bonus, michi.slot, michi.bonus, ih5.slot, ih5.bonus, gh5.slot, gh5.bonus]).toEqual([10, 5, 7, 5, 10, 5, 8, 5]);
    expect([rig.size, rig.bonus, rig.calibration]).toEqual([2, 12, 250]);
  });

  it('multiplies ore implants in different slots', () => {
    const miner = m.LASERS.find((x) => x.name === 'Miner I')!;
    const base = m.oreYield({ ship: ship('Venture'), module: miner, count: 2, upgrades: [], skills: {} });
    const y = m.oreYield({ ship: ship('Venture'), module: miner, count: 2, upgrades: [], skills: {}, implants: [mx5.id, michi.id] });
    expect(y.perCycle / base.perCycle).toBeCloseTo(1.05 * 1.05, 10);
    expect(y.extras.implants).toHaveLength(2);
  });

  it('keeps one implant per slot and drops implants of other work', () => {
    const mx3 = byName("Inherent Implants 'Highwall' Mining MX-1003");
    const e = m.fitExtras(ship('Venture'), 'ore', [mx5.id, mx3.id, gh5.id]);
    expect(e.implants.map((x) => x.id)).toEqual([mx5.id]);
    expect(e.dropped).toEqual([mx3.name, gh5.name]);
  });

  it('shortens the ice cycle with implant and a medium rig, one rig within 400 calibration', () => {
    const covetor = ship('Covetor');
    const harvester = m.ICE_HARVESTERS.find((x) => x.name === 'Ice Harvester I')!;
    const base = m.iceYield({ ship: covetor, module: harvester, count: 2, upgrades: [], skills: {} });
    const y = m.iceYield({ ship: covetor, module: harvester, count: 2, upgrades: [], skills: {}, implants: [ih5.id], rigs: [rig.id, rig.id] });
    expect(y.extras.rigs).toHaveLength(1);
    expect(y.extras.dropped).toEqual([rig.name]);
    expect(y.cycle / base.cycle).toBeCloseTo(0.95 * 0.88, 10);
  });

  it('does not fit a medium rig on a frigate', () => {
    expect(m.fitExtras(ship('Venture'), 'ice', [], [rig.id]).rigs).toHaveLength(0);
  });

  it('shortens the gas cycle with a gas implant', () => {
    const scoop = m.GAS_SCOOPS.find((x) => x.name === 'Gas Cloud Scoop I')!;
    const skills = { 'Gas Cloud Harvesting': 2 };
    const base = m.gasYield({ ship: ship('Venture'), module: scoop, count: 2, skills });
    const y = m.gasYield({ ship: ship('Venture'), module: scoop, count: 2, skills, implants: [gh5.id] });
    expect(y.cycle / base.cycle).toBeCloseTo(0.95, 10);
    expect(y.perHour / base.perHour).toBeCloseTo(1 / 0.95, 10);
  });
});
