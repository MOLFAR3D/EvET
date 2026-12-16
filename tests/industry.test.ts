// Industry formulas against the worked examples of the EVE University wiki, and the shipped data file.
// The small industry below is test data only.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  chainJobs, chainShopping, estimatedItemValue, jobCost, jobMaterial, manufacture, manufacturingSeconds, NPC_STATION, productionChain, readIndustry,
  scanManufacturing, skillGaps, demandDays, type Facility, type Industry,
} from '../src/core/industry';
import { baseYield, cloneRefineImplant, compareRefining, oreYield, refine, scrapYield, type Refinery, type RefineSkills } from '../src/core/refining';
import { analyzeInvention, inventionChance, researchSeconds } from '../src/core/invention';
import { colonyPlan, exportFee, factoryDay, importFee, piChain, planetsNeeded } from '../src/core/planetary';
import { readColonyDetail } from '../src/core/capsuleer';
import { bandOf, cargoSummary, hubTrade, routeSummary, shownSecurity } from '../src/core/logistics';
import type { TypeBook } from '../src/core/types';

const FEES = { salesTax: 4.5, buyBroker: 3, sellBroker: 3 };
const SKILLS = [['Industry', 9001], ['Advanced Industry', 9002], ['Reactions', 9003], ['Science', 9004], ['Research', 9005], ['Metallurgy', 9006],
  ['Reprocessing', 9007], ['Reprocessing Efficiency', 9008], ['Scrapmetal Processing', 9009], ['Command Center Upgrades', 9010],
  ['Interplanetary Consolidation', 9011], ['Planetology', 9012], ['Advanced Planetology', 9013], ['Customs Code Expertise', 9014]];

// Test data: a ship (100) from a component (200) and Tritanium (34); the component needs the ship back (a loop).
const FIXTURE = {
  builtAt: 'test',
  manufacturing: [
    [1100, 100, 1, 6000, 30, [[34, 1000], [200, 10]], [[9001, 1]], 4800, 2100, 2100, 6],
    [1200, 200, 10, 600, 300, [[34, 50], [100, 1]], [], 480, 210, 210, 17],
    [1300, 300, 1, 6000, 10, [[34, 2000], [200, 20]], [[9001, 5], [9100, 1]], 0, 0, 0, 6],
  ],
  invention: [[1100, 63900, [[20410, 2], [20411, 2]], [[9200, 1], [9201, 1], [9202, 1]], [[1300, 0.3, 1]]]],
  reactions: [],
  decryptors: [[34201, 1.2, 2, 10, 1]],
  reprocessing: [[18, 100, 9020, [[34, 175], [35, 70]], 25], [500, 1, 0, [[34, 1000]], 7]],
  alpha: [[9001, 5], [9100, 0]],
  skills: SKILLS,
  pi: {
    tiers: [[2268, 0], [2393, 1], [2399, 1], [2329, 2]],
    schematics: [[121, 1800, [[2268, 3000]], 2393, 20], [65, 3600, [[2393, 40], [2399, 40]], 2329, 5]],
    planets: [[2268, ['Ice', 'Oceanic']]],
  },
  systems: [[1, 'Jita', 0.946, 10000002], [2, 'Niarja', 0.04, 10000043], [3, 'Tama', 0.3, 10000016], [4, 'HED-GP', -0.4, 10000014]],
  names: [[9001, 'Industry']],
};
const ind: Industry = readIndustry(FIXTURE);
const facility: Facility = { ...NPC_STATION, costIndex: 0.05 };

describe('industry data', () => {
  it('reads the test fixture and rejects broken rows', () => {
    expect(ind.byProduct.get(200)?.id).toBe(1200);
    expect(ind.inventedFrom.get(1300)).toBe(1100);
    expect(() => readIndustry({ ...FIXTURE, manufacturing: [[1, 'x']] })).toThrow();
    expect(() => readIndustry({ ...FIXTURE, skills: [] })).toThrow();
  });

  it('reads the shipped industry.json', () => {
    const real = readIndustry(JSON.parse(readFileSync(new URL('../public/industry.json', import.meta.url), 'utf8')));
    expect(real.blueprints.size).toBeGreaterThan(3000);
    expect(real.reactions.size).toBeGreaterThan(50);
    expect(real.decryptors.length).toBe(8);
    expect(real.systems.get(30000142)?.name).toBe('Jita');
    // Every P4 commodity breaks down to raw resources with known planets.
    for (const id of [...real.pi.tier].filter(([, t]) => t === 4).map(([id]) => id)) {
      for (const need of planetsNeeded(real, piChain(real, id))) expect(need.planets.length).toBeGreaterThan(0);
    }
  });
});

describe('manufacturing', () => {
  it('rounds materials per job, after the runs (wiki: Scourge Rocket, ME 2)', () => {
    expect(jobMaterial(31, 1, 2, facility)).toBe(31);
    expect(jobMaterial(31, 100, 2, facility)).toBe(3038);
    // Never below one unit per run.
    expect(jobMaterial(1, 10, 10, facility)).toBe(10);
    // Structure and rig bonuses multiply.
    expect(jobMaterial(1000, 1, 10, { structureMe: 1, rigMe: 2 })).toBe(Math.ceil(1000 * 0.9 * 0.99 * 0.98));
  });

  it('applies time skills', () => {
    expect(manufacturingSeconds({ time: 6000 }, 2, 20, facility, 5, 5)).toBeCloseTo(6000 * 2 * 0.8 * 0.8 * 0.85, 6);
  });

  it('charges the job on the estimated item value', () => {
    const eiv = estimatedItemValue([[34, 1000], [200, 10]], 1, (id) => (id === 34 ? 4 : 100));
    expect(eiv.value).toBe(5000);
    // 5000 × (0.05 + 0.0025 + 0.04)
    expect(jobCost(eiv.value, facility)).toBe(462.5);
    expect(jobCost(eiv.value, { ...facility, costIndex: null })).toBeNull();
    expect(estimatedItemValue([[34, 1]], 1, () => null).missing).toEqual([34]);
  });

  it('prices a job and refuses to guess missing prices', () => {
    const base = {
      runs: 1, me: 0, te: 0, facility, skills: () => 0, adjusted: () => 4, productPrice: 20_000, sellMode: 'immediate' as const, fees: FEES,
    };
    const r = manufacture(ind.blueprints.get(1100)!, { ...base, priceOf: (id) => ({ unit: id === 34 ? 5 : 300, source: 'market' }) }, ind.skills);
    expect(r.materialCost).toBe(8000);
    expect(r.jobCost).toBe(jobCost(4 * 1010, facility));
    expect(r.netRevenue).toBe(19_100);
    expect(r.profit).toBe(19_100 - 8000 - r.jobCost!);
    // The break-even price covers the costs after the sales tax.
    expect(r.breakEven! * (1 - 0.045)).toBeGreaterThanOrEqual(r.totalCost!);
    const missing = manufacture(ind.blueprints.get(1100)!, { ...base, priceOf: (id) => ({ unit: id === 34 ? 5 : null, source: 'market' }) }, ind.skills);
    expect(missing.profit).toBeNull();
    expect(missing.missingPrices).toEqual([200]);
  });

  it('values the player\'s own materials, never as free', () => {
    const own = manufacture(ind.blueprints.get(1100)!, {
      runs: 1, me: 0, te: 0, facility, skills: () => 0, adjusted: () => 4, productPrice: null, sellMode: 'immediate', fees: FEES,
      priceOf: (id) => (id === 34 ? { unit: 3.5, source: 'own' } : { unit: 300, source: 'market' }),
    }, ind.skills);
    expect(own.materials.find((m) => m.typeId === 34)).toMatchObject({ source: 'own', total: 3500 });
  });

  it('lists missing and Omega-only skills', () => {
    const g = skillGaps(ind.blueprints.get(1300)!.skills, (id) => (id === 9001 ? 4 : 0), ind.alpha);
    expect(g.missing.map(([id]) => id)).toEqual([9001, 9100]);
    expect(g.omegaOnly.map(([id]) => id)).toEqual([9100]);
  });
});

describe('production chain', () => {
  const opts = {
    facility, reactionFacility: facility, componentMe: 0, componentTe: 0, skills: () => 0, adjusted: () => 4, maxDepth: 6,
    priceOf: (id: number) => ({ unit: ({ 34: 5, 200: 400, 100: 30_000 } as Record<number, number>)[id] ?? null, source: 'market' as const }),
  };

  it('picks build where it is cheaper and stops at loops', () => {
    const tree = productionChain(ind, 100, 1, opts, { me: 0, te: 0 });
    const component = tree.children.find((c) => c.typeId === 200)!;
    // 10 components: one run of 10 units needs 50 Tritanium and one ship, which is a loop and bought.
    expect(component.runs).toBe(1);
    expect(component.children.find((c) => c.typeId === 100)!.loop).toBe(true);
    expect(component.choice).toBe('buy');
    expect(tree.choice).toBe('build');
    const shopping = chainShopping(tree);
    expect(shopping.get(34)).toBe(1000);
    expect(shopping.get(200)).toBe(10);
  });

  it('builds a component when buying costs more', () => {
    const tree = productionChain(ind, 100, 1, { ...opts, priceOf: (id) => ({ unit: ({ 34: 5, 200: 5000, 100: 300 } as Record<number, number>)[id] ?? null, source: 'market' }) });
    const component = tree.children.find((c) => c.typeId === 200)!;
    expect(component.choice).toBe('build');
    expect(component.buildCost).toBeLessThan(component.buyCost!);
    expect(component.slotCost).toBe(0);
  });

  it('buys a cheaper-to-build component when its slot hours cost more than the saving', () => {
    const priceOf = (id: number) => ({ unit: ({ 34: 5, 200: 5000, 100: 300 } as Record<number, number>)[id] ?? null, source: 'market' as const });
    const free = productionChain(ind, 100, 1, { ...opts, priceOf }).children.find((c) => c.typeId === 200)!;
    const saving = free.buyCost! - free.buildCost!;
    const hours = free.seconds / 3600;
    const cheap = productionChain(ind, 100, 1, { ...opts, priceOf, slotHourIsk: (saving / hours) * 0.5 }).children.find((c) => c.typeId === 200)!;
    expect(cheap.choice).toBe('build');
    expect(cheap.slotCost).toBeCloseTo(saving * 0.5, 1);
    expect(cheap.cost).toBe(free.cost);
    const dear = productionChain(ind, 100, 1, { ...opts, priceOf, slotHourIsk: (saving / hours) * 2 }).children.find((c) => c.typeId === 200)!;
    expect(dear.choice).toBe('buy');
    expect(dear.slotCost).toBe(0);
    expect(dear.cost).toBe(dear.buyCost);
  });

  it('weighs only the player minutes per job, not the job run time, as player time', () => {
    const priceOf = (id: number) => ({ unit: ({ 34: 5, 200: 5000, 100: 300 } as Record<number, number>)[id] ?? null, source: 'market' as const });
    const free = productionChain(ind, 100, 1, { ...opts, priceOf }).children.find((c) => c.typeId === 200)!;
    const saving = free.buyCost! - free.buildCost!;
    // 10 minutes per job at a rate where they are worth half the saving: still build.
    const half = productionChain(ind, 100, 1, { ...opts, priceOf, playerHourIsk: saving * 3, activeMinutesPerJob: 10 });
    const c = half.children.find((x) => x.typeId === 200)!;
    expect(c.choice).toBe('build');
    expect(c.activeCost).toBeCloseTo(saving / 2, 1);
    expect(c.cost).toBe(free.cost);
    expect(chainJobs(half)).toBe(2);
    // Worth twice the saving: buy.
    const dear = productionChain(ind, 100, 1, { ...opts, priceOf, playerHourIsk: saving * 12, activeMinutesPerJob: 10 }).children.find((x) => x.typeId === 200)!;
    expect(dear.choice).toBe('buy');
    expect(dear.activeCost).toBe(0);
    // No minutes: the hourly rate alone changes nothing.
    expect(productionChain(ind, 100, 1, { ...opts, priceOf, playerHourIsk: 1e12, activeMinutesPerJob: 0 }).children.find((x) => x.typeId === 200)!.choice).toBe('build');
  });
});

describe('scanner', () => {
  it('ranks with prices and counts what it skipped', () => {
    const { rows, skipped } = scanManufacturing(ind, {
      categories: new Set([6]), me: 10, te: 20, runs: 1, facility, skills: null, adjusted: () => 4, sellMode: 'immediate', fees: FEES,
      priceOf: (id) => ({ unit: id === 34 ? 5 : id === 200 ? 300 : null, source: 'market' }), productPrice: (id) => (id === 100 ? 20_000 : null), tradable: () => true, onMarket: () => false,
    });
    expect(rows.map((r) => r.product)).toEqual([100]);
    expect(rows[0]).toMatchObject({ t2: false, origin: 'other', abnormal: false });
    expect(skipped).toEqual({ noPrice: 1, noTrade: 0, category: 1 });
    expect(demandDays(30, 10)).toBe(3);
    expect(demandDays(30, 0)).toBe(Infinity);
    expect(demandDays(30, null)).toBeNull();
  });
});

describe('refining', () => {
  const skills: RefineSkills = { reprocessing: 5, efficiency: 5, scrapmetal: 5, specific: () => 5, implant: 0 };
  const npc: Refinery = { kind: 'npc', stationBase: 50, rig: 0, security: 'high', tax: 0 };

  it('matches the wiki example: 120 000 Plagioclase at a 50 % station', () => {
    const y = oreYield(npc, skills, 9020);
    expect(y).toBeCloseTo(69.575, 6);
    const r = refine(ind.reprocessing.get(18)!, 120_000, y);
    expect(r.outputs).toEqual([[34, 146_107], [35, 58_443]]);
  });

  it('matches the wiki Upwell maximum of 90.6 %', () => {
    const tatara: Refinery = { kind: 'tatara', stationBase: 50, rig: 2, security: 'null', tax: 0 };
    expect(oreYield(tatara, { ...skills, implant: 4 }, 1)).toBeCloseTo(90.628, 2);
    expect(baseYield({ ...tatara, rig: 0 })).toBeCloseTo(50 * 1.055, 6);
    expect(scrapYield(tatara, skills)).toBeCloseTo(55, 6);
  });

  it('gives faction Fortizars their SDE bonus and reads the implant of a clone', () => {
    const f = (kind: Refinery['kind']): Refinery => ({ kind, stationBase: 50, rig: 1, security: 'high', tax: 0 });
    expect(baseYield(f('moreau'))).toBeCloseTo(51 * 1.01, 9);
    expect(baseYield(f('prometheus'))).toBeCloseTo(51 * 1.02, 9);
    expect(baseYield(f('citadel'))).toBeCloseTo(51, 9);
    expect(cloneRefineImplant([27174, 9899])).toBe(4);
    expect(cloneRefineImplant([27175])).toBe(1);
    expect(cloneRefineImplant([])).toBe(0);
  });

  it('keeps leftovers and compares the three ways', () => {
    const r = refine(ind.reprocessing.get(18)!, 250, 50);
    expect(r).toMatchObject({ processed: 200, leftover: 50, outputs: [[34, 175], [35, 70]] });
    const c = compareRefining(r, 10, 11, (id) => (id === 34 ? 4 : 8), () => 4, 0, FEES, 'immediate');
    expect(c.best).toBe('compressed');
    const unknown = compareRefining(r, 10, null, () => null, () => 4, 0, FEES, 'immediate');
    expect(unknown.refined).toBeNull();
    expect(unknown.best).toBe('raw');
  });
});

describe('research and invention', () => {
  it('computes the wiki chance formula', () => {
    expect(inventionChance(0.3, { science1: 4, science2: 4, encryption: 4 }, null)).toBeCloseTo(0.3 * (1 + 8 / 30 + 0.1), 9);
    expect(inventionChance(0.3, { science1: 5, science2: 5, encryption: 5 }, ind.decryptors[0]!)).toBeCloseTo(0.3 * (1 + 10 / 30 + 0.125) * 1.2, 9);
  });

  it('gives expected cost per success, not a promise', () => {
    const r = analyzeInvention(ind, ind.invention.get(1100)!, ind.invention.get(1100)!.products[0]!, { science1: 5, science2: 5, encryption: 5 }, ind.decryptors[0]!,
      (id) => (id === 34201 ? 1_000_000 : 50_000), () => 4, facility);
    expect(r).toMatchObject({ runs: 2, me: 4, te: 14 });
    expect(r.attemptCost).toBeGreaterThan(1_200_000);
    expect(r.perSuccess).toBeCloseTo(r.attemptCost! / r.chance, 0);
    expect(r.attemptsFor90).toBeGreaterThan(1);
  });

  it('sums research levels', () => {
    expect(researchSeconds(105, 0, 1, { advancedIndustry: 0, specific: 0 })).toBe(105);
    expect(researchSeconds(2100, 0, 10, { advancedIndustry: 5, specific: 5 })).toBeCloseTo(
      2100 * (105 + 250 + 595 + 1414 + 3360 + 8000 + 19000 + 45255 + 107700 + 256000) / 105 * 0.75 * 0.85, 3);
  });
});

describe('planetary industry', () => {
  it('matches the wiki customs examples', () => {
    expect(exportFee(1, 1, 10)).toBe(40);
    expect(importFee(1, 1, 10)).toBe(20);
    expect(exportFee(1, 1, 10, true)).toBe(60);
  });

  it('values a factory day and walks the chain', () => {
    const d = factoryDay(ind, ind.pi.byOutput.get(2393)!, 1, (id) => (id === 2268 ? 1 : 500), { importRate: 10, exportRate: 10, fees: FEES, mode: 'immediate', importInputs: false });
    expect(d.cyclesPerDay).toBe(48);
    expect(d.outputQty).toBe(960);
    expect(d.inputCost).toBe(144_000);
    const chain = piChain(ind, 2329);
    expect(chain.children.map((c) => c.perUnit)).toEqual([8, 8]);
    expect(chain.children[0]!.children[0]!.perUnit).toBeCloseTo(1200, 6);
  });
});

describe('logistics', () => {
  it('counts trips and never calls a route safe', () => {
    const c = cargoSummary([{ typeId: 34, qty: 100_000, volume: 0.01, unit: 4 }, { typeId: 99, qty: 1, volume: 50, unit: null }], 600);
    expect(c.m3).toBeCloseTo(1050, 6);
    expect(c.trips).toBe(2);
    expect(c.unpriced).toBe(1);
    expect(shownSecurity(0.04)).toBe(0.1);
    expect(bandOf(0.45)).toBe('high');
    expect(bandOf(0.44)).toBe('low');
    const r = routeSummary([1, 2, 3, 4, 99], ind.systems);
    expect(r).toMatchObject({ jumps: 4, unknown: 1, bands: { high: 1, low: 2, null: 1 } });
    expect(r.lowest?.name).toBe('HED-GP');
  });

  it('compares two hubs with freight', () => {
    const book = (buys: [number, number, number][], sells: [number, number, number][]) => ({ buys, sells } as unknown as TypeBook);
    const t = hubTrade(book([], [[100, 5, 1], [110, 10, 1]]), book([[150, 100, 1]], [[160, 3, 1]]), 10, 1, FEES, 'immediate', { perM3: 100, collateralPercent: 1 });
    expect(t.buyAvg).toBe(105);
    expect(t.cost).toBe(1050);
    expect(t.freight).toBe(1000 + 10.5);
    expect(t.profit).toBe(1432.5 - 1050 - 1010.5);
    expect(hubTrade(book([], [[100, 5, 1]]), null, 10, 1, FEES, 'immediate', { perM3: 0, collateralPercent: 0 }).short).toBe(true);
  });
});

describe('industry jobs in the journal', () => {
  it('adds finished jobs once, with only the fee as a known expense', async () => {
    const { jobsToOperations } = await import('../src/core/operations');
    const jobs = [
      { jobId: 1, activity: 1, blueprintTypeId: 691, productTypeId: 587, runs: 3, status: 'delivered', start: 1000, end: 5000, cost: 80_118.83 },
      { jobId: 2, activity: 8, blueprintTypeId: 691, productTypeId: null, runs: 1, status: 'active', start: 1000, end: 9000, cost: 100 },
      { jobId: 3, activity: 9, blueprintTypeId: 46166, productTypeId: 16670, runs: 1, status: 'ready', start: 1000, end: 2000, cost: null },
    ];
    const ops = jobsToOperations(jobs, 7, new Set(['job:7:3']), (id) => `T${id}`);
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ kind: 'manufacturing', expenses: 80_118.83, grossRevenue: 0, output: 'T587 × 3', syncKey: 'job:7:1', end: 5000 });
  });
});

describe('blueprint cost share', () => {
  it('spreads the price over the planned runs and never charges more than the price', async () => {
    const { blueprintShare } = await import('../src/core/industry');
    expect(blueprintShare(30_000_000, 10, 300)).toBe(1_000_000);
    expect(blueprintShare(1_000, 3, 3)).toBe(1_000);
    expect(blueprintShare(1_000, 9, 3)).toBe(1_000);
    expect(blueprintShare(0, 5, 10)).toBe(0);
    expect(blueprintShare(100, 1, 3)).toBe(33.33);
  });
});

describe('colonies over time', () => {
  const now = Date.parse('2026-12-16T12:00:00Z');
  const esi = {
    links: [], routes: [],
    pins: [
      { pin_id: 1, type_id: 2848, latitude: 0, longitude: 0, install_time: '2026-12-15T12:00:00Z', expiry_time: '2026-12-17T06:00:00Z', extractor_details: { product_type_id: 2268, cycle_time: 1800, qty_per_cycle: 3000, heads: [{ head_id: 0, latitude: 0, longitude: 0 }, { head_id: 1, latitude: 0, longitude: 0 }] } },
      { pin_id: 2, type_id: 2848, latitude: 0, longitude: 0, expiry_time: '2026-12-16T06:00:00Z', extractor_details: { product_type_id: 2268, cycle_time: 1800, qty_per_cycle: 3000, heads: [] } },
      { pin_id: 3, type_id: 2473, latitude: 0, longitude: 0, schematic_id: 121 },
      { pin_id: 4, type_id: 2473, latitude: 0, longitude: 0, factory_details: { schematic_id: 999 } },
      { pin_id: 5, type_id: 2541, latitude: 0, longitude: 0, contents: [{ type_id: 2393, amount: 500 }] },
    ],
  };

  it('reads the ESI layout and the stored form alike', () => {
    const d = readColonyDetail(esi, 40000001)!;
    expect(d.extractors).toHaveLength(2);
    expect(d.extractors[0]).toMatchObject({ productId: 2268, qtyPerCycle: 3000, cycleSeconds: 1800, heads: 2 });
    expect(d.factories.map((f) => f.schematicId)).toEqual([121, 999]);
    expect(d.stored).toEqual([[2393, 500]]);
    expect(readColonyDetail(JSON.parse(JSON.stringify(d)))).toEqual(d);
    expect(readColonyDetail({ pins: 'x' }, 0)).toBeNull();
  });

  it('flags stopped and ending extractors and counts output once', () => {
    const p = colonyPlan(ind, readColonyDetail(esi, 40000001)!, now);
    expect(p.state).toBe('stopped');
    expect(p.extractors.map((e) => e.state)).toEqual(['ending', 'stopped']);
    expect(p.nextExpiry).toBe(Date.parse('2026-12-16T06:00:00Z'));
    const raw = p.lines.find((l) => l.typeId === 2268)!;
    expect(raw.perDay).toBe(3000 * 48);
    expect(raw.final).toBe(false);
    const p1 = p.lines.find((l) => l.typeId === 2393)!;
    expect(p1).toMatchObject({ perDay: 20 * 48, source: 'factory', final: true });
    expect(p.idleFactories).toBe(1);
  });
});
