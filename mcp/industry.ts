// Industrial tools of Neural Link: manufacturing, chains, refining, planetary industry, invention,
// reactions and hauling between hubs. Same rules as the rest of the server: read-only, public data
// plus the player's snapshot, every answer says what it assumed and what is missing.
import type { z as Z } from 'zod';
import { unitProceeds, type Fees, type Mode } from '../src/core/finance';
import {
  ABNORMAL_ROI, CATEGORY_LABELS, round2, chainSeconds, chainShopping, demandDays, manufacture, NPC_STATION, productionChain, react, scanManufacturing, skillGaps,
  type ChainNode, type Facility, type Industry, type Pair, type PriceOf,
} from '../src/core/industry';
import { analyzeInvention, inventionSkillRoles, researchSeconds, copySeconds } from '../src/core/invention';
import { bandOf, cargoSummary, freightCost, hubTrade, shownSecurity, ROUTE_WARNING, routeSummary, type Freight } from '../src/core/logistics';
import { ORES } from '../src/core/mining';
import { factoryDay, PLANET_LABELS, piChain, piRaw, planetsNeeded, TIER_LABELS } from '../src/core/planetary';
import { compareRefining, refine, yieldFor, type Refinery } from '../src/core/refining';
import type { Sde } from '../src/core/sde';
import type { Settings } from '../src/core/settings';
import { periodStats } from '../src/core/stats';
import type { Hub, TypeBook } from '../src/core/types';
import type { CostActivity } from '../src/data/industry';
import type { Market } from './market';

export interface IndustryDeps {
  tool: <S extends Record<string, Z.ZodType>>(name: string, description: string, shape: S, run: (a: Z.infer<Z.ZodObject<S>>) => Promise<unknown> | unknown, web?: boolean) => void;
  z: typeof Z;
  sde: Sde;
  industry: Industry | null;
  market: Market;
  hubOf: (name?: string) => Hub;
  settings: () => Settings;
  marketMeta: (hub: Hub, extra?: Record<string, unknown>) => Record<string, unknown>;
  /** Skill levels by English name: given in the request, from the snapshot character, or Alpha limits. */
  skillsOf: (given?: Record<string, number>, character?: string) => { skills: Record<string, number>; source: string };
  now: () => number;
  iso: (t: number | null | undefined) => string | null;
  Problem: new (message: string) => Error;
}

const SOURCES = {
  sde: 'CCP static data export (blueprints, typeMaterials, planetSchematics), built into NEXORA',
  adjusted: 'ESI /markets/prices (CCP adjusted prices, used only for job cost and taxes)',
  indices: 'ESI /industry/systems (system cost indices)',
  formulas: 'EVE University wiki: Manufacturing, Research, Invention, Reprocessing, Planetary Industry, Reactions (checked 2026-12-15)',
};

export function registerIndustry(d: IndustryDeps): void {
  const { tool, z, sde, market, Problem } = d;
  const ind = d.industry;
  if (!ind) return;
  const P = (m: string) => new Problem(m);

  // ---------- names

  const nameOf = (id: number) => (sde.types.has(id) ? sde.name(id) : ind.names.get(id) ?? `#${id}`);
  const byName = new Map<string, number>();
  for (const [id, n] of ind.names) byName.set(n.toLowerCase(), id);
  for (const t of sde.types.values()) byName.set(t.name.toLowerCase(), t.id);
  const typeOf = (q: string | number): number => {
    if (typeof q === 'number' || /^\d+$/.test(String(q))) return Number(q);
    const exact = byName.get(String(q).toLowerCase());
    if (exact) return exact;
    const hit = sde.search(String(q), 1)[0];
    if (hit) return hit.id;
    throw P(`Предмет «${q}» не знайдено.`);
  };
  const days3 = (x: number | null) => (x === null || !Number.isFinite(x) ? x : Math.round(x * 1000) / 1000);
  const named = (pairs: Pair[]) => pairs.map(([id, q]) => ({ id, name: nameOf(id), qty: q }));

  // ---------- skills by id

  const levels = (given?: Record<string, number>, character?: string) => {
    const { skills, source } = d.skillsOf(given, character);
    const map = new Map<number, number>();
    for (const [n, l] of Object.entries(skills)) {
      const id = byName.get(n.toLowerCase());
      if (id) map.set(id, l);
    }
    const fromAlpha = source.startsWith('Alpha');
    // Without a character the Alpha limits stand in; a skill missing from a real character is untrained.
    const level = (id: number) => map.get(id) ?? (fromAlpha ? ind.alpha.get(id) ?? 0 : 0);
    return { level, source };
  };

  // ---------- CCP data and prices

  const ccp = async (activity: CostActivity, systemId: number, manualIndex?: number) => {
    const [adj, idx] = await Promise.all([market.adjusted(), market.indices()]);
    const index = manualIndex !== undefined ? manualIndex / 100 : idx.systems.get(systemId)?.[activity] ?? null;
    return {
      adjusted: (id: number) => adj.prices.get(id) ?? null,
      index,
      meta: { adjustedPricesAt: d.iso(adj.lastModified || adj.fetchedAt), costIndicesAt: d.iso(idx.lastModified || idx.fetchedAt), costIndex: index, costIndexSource: manualIndex !== undefined ? 'given in the request' : index === null ? 'unknown for this system' : SOURCES.indices },
    };
  };
  const systemOf = (q?: string) => {
    if (!q) return ind.systems.get(30000142)!;
    const s = [...ind.systems.values()].find((x) => x.name.toLowerCase() === q.toLowerCase() || String(x.id) === q);
    if (!s) throw P(`Систему «${q}» не знайдено.`);
    return s;
  };
  const books = async (hub: Hub, ids: number[]) => {
    const q = await market.quotes(hub, [...new Set(ids)], 250);
    return (id: number): TypeBook | null => q.get(id)?.book ?? null;
  };
  /** Materials: buying now from sell orders, or the sale given up at the best buy order. Own costs win. */
  const materialPrice = (book: (id: number) => TypeBook | null, pricing: 'buy' | 'opportunity', fees: Fees, own: Map<number, number>): PriceOf => (id) => {
    const o = own.get(id);
    if (o !== undefined) return { unit: o, source: 'own' };
    const b = book(id);
    const unit = pricing === 'buy' ? b?.sells[0]?.[0] ?? null : unitProceeds(b?.buys[0]?.[0] ?? null, fees, 'immediate');
    return { unit, source: unit === null ? 'none' : 'market' };
  };
  const productPrice = (book: (id: number) => TypeBook | null, mode: Mode) => (id: number) => {
    const b = book(id);
    return (mode === 'immediate' ? b?.buys[0]?.[0] : b?.sells[0]?.[0]) ?? null;
  };
  const ownCosts = (given?: Record<string, number>) => new Map(Object.entries(given ?? {}).map(([n, v]) => [typeOf(n), v]));

  // ---------- shared arguments

  const hubArg = z.string().max(40).optional().describe('Trade hub for prices: Jita, Amarr, Dodixie, Rens or Hek. Default: the NEXORA hub.');
  const itemArg = z.union([z.string().min(1).max(120), z.number().int().positive()]).describe('Product, blueprint or material: English name or type id.');
  const sellArg = z.enum(['immediate', 'passive']).default('immediate').describe('immediate: sell to the best buy order now; passive: a sell order at the current best sell price.');
  const pricingArg = z.enum(['buy', 'opportunity']).default('buy').describe('Materials valued at buying now (sell orders) or at the sale given up (best buy order after tax). Own materials are never free.');
  const ownArg = z.record(z.string().max(120), z.number().min(0)).optional().describe('Unit cost the player actually paid, by material name. Replaces the market price for that material.');
  const skillsArg = z.record(z.string().max(60), z.number().int().min(0).max(5)).optional().describe('Skill levels by English name. Default: the snapshot character, else Alpha limits.');
  const who = z.string().max(100).optional().describe('Character from the snapshot, for skills.');
  const facilityArg = {
    system: z.string().max(40).optional().describe('Solar system of the job, for its cost index. Default: Jita.'),
    cost_index: z.number().min(0).max(100).optional().describe('Cost index in percent, overriding ESI.'),
    structure_me: z.number().min(0).max(10).default(0).describe('Structure role bonus to materials, percent (Raitaru, Azbel, Sotiyo: 1).'),
    structure_te: z.number().min(0).max(50).default(0),
    structure_cost: z.number().min(0).max(50).default(0).describe('Structure role bonus to job cost, percent.'),
    rig_me: z.number().min(0).max(10).default(0).describe('Rig bonus to materials, percent, already scaled for security.'),
    rig_te: z.number().min(0).max(50).default(0),
    facility_tax: z.number().min(0).max(50).default(0.25).describe('Facility tax, percent. NPC stations: 0.25.'),
    alpha: z.boolean().default(false).describe('Alpha clone: 0.25 % extra job tax.'),
  };
  type FacilityArgs = { system?: string; cost_index?: number; structure_me: number; structure_te: number; structure_cost: number; rig_me: number; rig_te: number; facility_tax: number; alpha: boolean };
  const facilityOf = (a: FacilityArgs, index: number | null): Facility => ({
    ...NPC_STATION, structureMe: a.structure_me, structureTe: a.structure_te, structureCost: a.structure_cost, rigMe: a.rig_me, rigTe: a.rig_te,
    facilityTax: a.facility_tax, alphaTax: a.alpha ? 0.25 : 0, costIndex: index,
  });
  const blueprintOf = (q: string | number) => {
    const id = typeOf(q);
    const bp = ind.blueprints.get(id) ?? ind.byProduct.get(id);
    if (!bp) throw P(`Для «${nameOf(id)}» немає креслення виробництва.`);
    return bp;
  };
  const jobView = (r: ReturnType<typeof manufacture>) => ({
    runs: r.runs, units: r.units, materialCost: r.materialCost, jobCost: r.jobCost, totalCost: r.totalCost, unitCost: r.unitCost, productUnitPrice: r.productPrice,
    potentialNetRevenue: r.netRevenue, potentialProfit: r.profit, roiPercent: r.roi === null ? null : Math.round(r.roi * 10) / 10, hours: Math.round(r.seconds / 36) / 100,
    potentialProfitPerHour: r.profitPerHour, breakEvenUnitPrice: r.breakEven, eiv: r.eiv,
    materials: r.materials.map((m) => ({ name: nameOf(m.typeId), qty: m.qty, unit: m.unit, total: m.total, priceSource: m.source })),
    missingPrices: r.missingPrices.map(nameOf), missingAdjusted: r.eivMissing.map(nameOf),
  });
  const ASSUME = ['Material quantities: max(runs, ceil(round2(base × runs × ME × structure × rig))).', 'Job cost = EIV × (cost index × (1 − structure bonus) + facility tax + SCC 4 % + Alpha tax).',
    'Prices are the best order now, not what a large order would average.', 'No hauling, blueprint cost or time to sell unless given.'];

  // ---------- blueprints and manufacturing

  tool('get_blueprint_data', 'Blueprint of an item from CCP static data: materials per run, time, max runs, required skills (with Alpha limits), research and copy times, and how a T2 copy is invented.', { item: itemArg }, ({ item }) => {
    const bp = blueprintOf(item);
    const inv = ind.inventedFrom.get(bp.id);
    const row = inv ? ind.invention.get(inv) : undefined;
    const gaps = skillGaps(bp.skills, null, ind.alpha);
    return {
      meta: { source: SOURCES.sde, builtAt: ind.builtAt },
      blueprint: nameOf(bp.id), product: nameOf(bp.product), category: CATEGORY_LABELS[bp.category] ?? bp.category, unitsPerRun: bp.perRun, secondsPerRun: bp.time, maxRunsPerCopy: bp.maxRuns,
      materialsPerRun: named(bp.materials), skills: bp.skills.map(([id, l]) => ({ name: nameOf(id), level: l, alphaMax: ind.alpha.get(id) ?? 0 })), omegaOnly: gaps.omegaOnly.length > 0,
      research: { copySecondsPerRun: bp.copyTime, meLevel1Seconds: bp.meTime, teLevel1Seconds: bp.teTime, meTo10SecondsNoSkills: Math.round(researchSeconds(bp.meTime, 0, 10, { specific: 0, advancedIndustry: 0 })) },
      onMarket: sde.types.has(bp.id),
      invention: row ? { from: nameOf(row.from), datacores: named(row.materials), skills: named(row.skills), baseChance: row.products.find((p) => p.blueprint === bp.id)?.chance ?? null, runsPerCopy: row.products.find((p) => p.blueprint === bp.id)?.runs ?? null } : null,
    };
  });

  tool('calculate_manufacturing_profit', 'Potential profit of a manufacturing job: material cost at the hub, job cost from the system cost index, sale after tax, ROI, ISK per hour and break-even price. Estimate, not a result.', {
    item: itemArg, runs: z.number().int().min(1).max(10_000).default(1), me: z.number().int().min(0).max(10).optional().describe('Default 10, or 2 for an invented T2 copy.'),
    te: z.number().int().min(0).max(20).optional().describe('Default 20, or 4 for an invented T2 copy.'), ...facilityArg, sell_mode: sellArg, pricing: pricingArg, own_costs: ownArg, extra_cost: z.number().min(0).optional().describe('Other ISK per job: hauling, a blueprint copy.'),
    hub: hubArg, skills: skillsArg, character: who,
  }, async (a) => {
    const bp = blueprintOf(a.item);
    const t2 = ind.inventedFrom.has(bp.id);
    const hub = d.hubOf(a.hub);
    const sys = systemOf(a.system);
    const s = d.settings();
    const [c, book] = await Promise.all([ccp('manufacturing', sys.id, a.cost_index), books(hub, [bp.product, ...bp.materials.map(([id]) => id)])]);
    const { level, source } = levels(a.skills, a.character);
    const r = manufacture(bp, {
      runs: a.runs, me: a.me ?? (t2 ? 2 : 10), te: a.te ?? (t2 ? 4 : 20), facility: facilityOf(a, c.index), skills: level, adjusted: c.adjusted,
      priceOf: materialPrice(book, a.pricing, s.fees, ownCosts(a.own_costs)), productPrice: productPrice(book, a.sell_mode)(bp.product), sellMode: a.sell_mode, fees: s.fees, extra: a.extra_cost,
    }, ind.skills);
    const hist = await market.history(hub.regionId, bp.product).catch(() => null);
    const st = hist ? periodStats(hist.days, 30, hist.lastModified) : null;
    const gaps = skillGaps(bp.skills, level, ind.alpha);
    return {
      meta: d.marketMeta(hub, { ...c.meta, system: `${sys.name} (${sys.security.toFixed(2)})`, skills: source, sellMode: a.sell_mode, materialPricing: a.pricing, formulas: SOURCES.formulas, assumptions: ASSUME }),
      product: nameOf(bp.product), t2, ...jobView(r),
      demand: { avgDailyVolume30d: st?.avgDailyVolume ?? null, daysOfRegionSalesForOutput: st ? days3(demandDays(r.units, st.avgDailyVolume)) : null, note: 'More than a few days of the whole region\'s sales means the output may sell slowly or lower the price.' },
      skillsMissing: gaps.missing.map(([id, l]) => ({ name: nameOf(id), level: l })), omegaOnly: gaps.omegaOnly.map(([id, l]) => ({ name: nameOf(id), level: l })),
    };
  }, true);

  const categoryIds = Object.keys(CATEGORY_LABELS).map(Number);
  tool('discover_manufacturing_opportunities', 'Ranks blueprints by potential profit from one whole-region order scan (slow the first time, then cached 10 minutes). Weak demand, absurd margins and event-only blueprints are hidden unless asked. Estimates only.', {
    hub: hubArg, categories: z.array(z.number().int()).max(10).default([6, 7, 8, 18]).describe(`Category ids: ${categoryIds.map((id) => `${id} ${CATEGORY_LABELS[id]}`).join(', ')}.`),
    me: z.number().int().min(0).max(10).default(10), te: z.number().int().min(0).max(20).default(20), runs: z.number().int().min(1).max(1000).default(1), ...facilityArg,
    sell_mode: sellArg, pricing: pricingArg, sort: z.enum(['profit', 'roi', 'hour']).default('profit'), max_demand_days: z.number().min(0.1).max(60).default(3),
    include_hidden: z.boolean().default(false), limit: z.number().int().min(1).max(30).default(15), skills: skillsArg, character: who,
  }, async (a) => {
    const hub = d.hubOf(a.hub);
    const sys = systemOf(a.system);
    const s = d.settings();
    const [c, region] = await Promise.all([ccp('manufacturing', sys.id, a.cost_index), market.region(hub)]);
    const map = new Map(region.books.map((b) => [b.typeId, b]));
    const book = (id: number) => map.get(id) ?? null;
    const { level, source } = levels(a.skills, a.character);
    const { rows, skipped } = scanManufacturing(ind, {
      categories: new Set(a.categories), me: a.me, te: a.te, runs: a.runs, facility: facilityOf(a, c.index), skills: level, priceOf: materialPrice(book, a.pricing, s.fees, new Map()),
      productPrice: productPrice(book, a.sell_mode), adjusted: c.adjusted, sellMode: a.sell_mode, fees: s.fees,
      tradable: (id) => { const x = map.get(id); return !!x && x.buyOrders >= 2 && x.sellOrders >= 2; }, onMarket: (id) => sde.types.has(id),
    });
    const key = (r: (typeof rows)[number]) => (a.sort === 'roi' ? r.roi : a.sort === 'hour' ? r.profitPerHour : r.profit);
    const ranked = rows.filter((r) => r.profit > 0 && (a.include_hidden || (!r.abnormal && r.origin !== 'other'))).sort((x, y) => key(y) - key(x));
    // Demand from history, a few at a time: the history limit is shared with the game client.
    const out: unknown[] = [];
    let hiddenWeak = 0;
    for (const r of ranked) {
      if (out.length >= a.limit) break;
      const h = await market.history(hub.regionId, r.product).catch(() => null);
      const st = h ? periodStats(h.days, 30, h.lastModified) : null;
      const days = h ? demandDays(r.perRun * a.runs, st?.avgDailyVolume ?? 0) : null;
      if (!a.include_hidden && days !== null && days > a.max_demand_days) {
        hiddenWeak++;
        if (hiddenWeak > 40) break;
        continue;
      }
      out.push({
        product: nameOf(r.product), blueprint: nameOf(r.blueprintId), origin: r.origin, t2: r.t2, potentialProfit: r.profit, roiPercent: Math.round(r.roi * 10) / 10, potentialProfitPerHour: r.profitPerHour,
        capital: r.totalCost, hours: Math.round(r.seconds / 36) / 100, materials: r.complexity, avgDailyVolume30d: st?.avgDailyVolume ?? null, daysOfSalesForOutput: days3(days),
        missingSkills: r.missingSkills, omegaOnly: r.omegaOnly, abnormalMargin: r.abnormal,
      });
    }
    return {
      meta: d.marketMeta(hub, { ...c.meta, scannedAt: d.iso(region.fetchedAt), missingPages: region.missing, skills: source, sellMode: a.sell_mode, materialPricing: a.pricing, assumptions: ASSUME,
        hiding: a.include_hidden ? 'nothing hidden' : `hidden: ROI above ${ABNORMAL_ROI} %, blueprints only from events or loot, output above ${a.max_demand_days} days of region sales (${hiddenWeak} skipped for demand)` }),
      checked: rows.length, profitable: rows.filter((r) => r.profit > 0).length, skipped, opportunities: out,
      note: 'A blueprint is assumed owned. Check that you have it, and that the market can take the output, before buying materials.',
    };
  }, true);

  // ---------- chains and buy versus build

  const chainArgs = {
    item: itemArg, quantity: z.number().int().min(1).max(100_000).default(1), me: z.number().int().min(0).max(10).default(10), te: z.number().int().min(0).max(20).default(20),
    component_me: z.number().int().min(0).max(10).default(10), component_te: z.number().int().min(0).max(20).default(20), max_depth: z.number().int().min(1).max(6).default(4),
    ...facilityArg, pricing: pricingArg, own_costs: ownArg, hub: hubArg, skills: skillsArg, character: who,
  };
  const idsOfTree = (id: number, depth: number, into: Set<number>, path: number[] = []) => {
    into.add(id);
    const maker = ind.byProduct.get(id) ?? ind.reactionByProduct.get(id);
    if (!maker || depth <= 0 || path.includes(id)) return into;
    for (const [m] of maker.materials) idsOfTree(m, depth - 1, into, [...path, id]);
    return into;
  };
  const buildChain = async (a: { item: string | number; quantity: number; me: number; te: number; component_me: number; component_te: number; max_depth: number; pricing: 'buy' | 'opportunity'; own_costs?: Record<string, number>; hub?: string; skills?: Record<string, number>; character?: string } & FacilityArgs) => {
    const id = typeOf(a.item);
    if (!ind.byProduct.has(id) && !ind.reactionByProduct.has(id)) throw P(`«${nameOf(id)}» не виробляється й не отримується реакцією.`);
    const hub = d.hubOf(a.hub);
    const sys = systemOf(a.system);
    const s = d.settings();
    const ids = [...idsOfTree(id, a.max_depth, new Set())];
    if (ids.length > 250) throw P(`Ланцюг має ${ids.length} предметів: забагато для одного запиту. Зменшіть max_depth.`);
    const [c, rx, book] = await Promise.all([ccp('manufacturing', sys.id, a.cost_index), ccp('reaction', sys.id, a.cost_index), books(hub, ids)]);
    const { level, source } = levels(a.skills, a.character);
    const tree = productionChain(ind, id, a.quantity, {
      facility: facilityOf(a, c.index), reactionFacility: facilityOf(a, rx.index), componentMe: a.component_me, componentTe: a.component_te, skills: level,
      priceOf: materialPrice(book, a.pricing, s.fees, ownCosts(a.own_costs)), adjusted: c.adjusted, maxDepth: a.max_depth,
    }, { me: a.me, te: a.te });
    return { tree, hub, meta: d.marketMeta(hub, { ...c.meta, reactionCostIndex: rx.index, system: sys.name, skills: source, materialPricing: a.pricing, pricedTypes: ids.length }) };
  };
  const view = (n: ChainNode, depth: number): unknown => ({
    item: nameOf(n.typeId), qty: n.qty, kind: n.kind, runs: n.runs || undefined, surplus: n.surplus || undefined, buyCost: n.buyCost, buildCost: n.buildCost, jobCost: n.jobCost ?? undefined,
    hours: n.seconds ? Math.round(n.seconds / 36) / 100 : undefined, choice: n.choice, loop: n.loop || undefined,
    children: n.children.length ? (depth > 0 ? n.children.map((c) => view(c, depth - 1)) : `${n.children.length} hidden: raise detail_depth`) : undefined,
  });

  tool('get_production_chain', 'Production tree of an item: every component and raw material with quantities, buy cost, build cost, job time and the cheaper choice at each step. Loops are cut. Includes the shopping list of the cheaper path.', {
    ...chainArgs, detail_depth: z.number().int().min(0).max(6).default(3),
  }, async (a) => {
    const { tree, meta } = await buildChain(a);
    return {
      meta: { ...meta, assumptions: [...ASSUME, 'Components are valued at the cheaper of buying and building; the top item is always built.'] },
      tree: view(tree, a.detail_depth), totalCost: tree.cost, jobHoursInSequence: Math.round(chainSeconds(tree) / 36) / 100,
      shopping: [...chainShopping(tree)].map(([id, q]) => ({ item: nameOf(id), qty: q })),
    };
  }, true);

  tool('compare_buy_vs_build', 'For each component of an item: buying it now versus building it from its own materials, with the difference. Estimates at current prices.', chainArgs, async (a) => {
    const { tree, meta } = await buildChain(a);
    return {
      meta, item: nameOf(tree.typeId), buyWhole: tree.buyCost, buildWhole: tree.buildCost,
      components: tree.children.map((c) => ({
        item: nameOf(c.typeId), qty: c.qty, buy: c.buyCost, build: c.buildCost, cheaper: c.choice,
        saving: c.buyCost !== null && c.buildCost !== null ? round2(Math.abs(c.buyCost - c.buildCost)) : null, hoursToBuild: c.seconds ? Math.round(c.seconds / 36) / 100 : null,
      })),
      note: 'Building also costs time, hauling and attention, which are not in these numbers.',
    };
  }, true);

  // ---------- refining

  const compressedOf = new Map(ORES.filter((o) => o.compressedId).map((o) => [o.id, o.compressedId!]));
  const rawOf = new Map(ORES.filter((o) => o.compressedId).map((o) => [o.compressedId!, o.id]));
  tool('calculate_refining_profit', 'Selling an ore, ice or item as it is, compressed, or reprocessed into its materials: the yield, outputs and net value of each. Yield formula from the EVE University wiki.', {
    item: itemArg, quantity: z.number().int().min(1).max(100_000_000), refinery: z.enum(['npc', 'citadel', 'athanor', 'tatara']).default('npc'),
    station_base: z.number().min(0).max(60).default(50).describe('NPC station equipment, percent (most are 50, some 30-40).'), rig: z.union([z.literal(0), z.literal(1), z.literal(2)]).default(0).describe('0 none, 1 T1, 2 T2 reprocessing rig.'),
    security: z.enum(['high', 'low', 'null']).default('high'), tax: z.number().min(0).max(100).default(0).describe('Owner tax on the output value, percent.'),
    implant: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(4)]).default(0), sell_mode: sellArg, hub: hubArg, skills: skillsArg, character: who,
  }, async (a) => {
    const id = typeOf(a.item);
    const item = ind.reprocessing.get(id);
    if (!item) throw P(`«${nameOf(id)}» не переробляється.`);
    const hub = d.hubOf(a.hub);
    const s = d.settings();
    const rawId = rawOf.get(id) ?? id;
    const compId = compressedOf.get(rawId) ?? null;
    const [book, adj] = await Promise.all([books(hub, [rawId, ...(compId ? [compId] : []), ...item.materials.map(([m]) => m)]), market.adjusted()]);
    const { level, source } = levels(a.skills, a.character);
    const r: Refinery = { kind: a.refinery, stationBase: a.station_base, rig: a.rig, security: a.security, tax: a.tax };
    const y = yieldFor(item, r, { reprocessing: level(ind.skills.Reprocessing), efficiency: level(ind.skills['Reprocessing Efficiency']), scrapmetal: level(ind.skills['Scrapmetal Processing']), specific: level, implant: a.implant });
    const res = refine(item, a.quantity, y);
    const price = productPrice(book, a.sell_mode);
    const cmp = compareRefining(res, price(rawId), compId ? price(compId) : null, price, (x) => adj.prices.get(x) ?? null, a.tax, s.fees, a.sell_mode);
    return {
      meta: d.marketMeta(hub, { skills: source, sellMode: a.sell_mode, formulas: SOURCES.formulas, adjustedPricesAt: d.iso(adj.lastModified || adj.fetchedAt), assumptions: ['Each output is rounded down per batch.', 'Units short of a whole batch are sold as they are.', 'Compression keeps the units, so compressed and raw are valued per unit.'] }),
      item: nameOf(id), yieldPercent: Math.round(y * 1000) / 1000, batches: res.processed / item.portion, leftover: res.leftover,
      outputs: cmp.refinedLines.map((l) => ({ name: nameOf(l.typeId), qty: l.qty, unit: l.unit, net: l.net })),
      potentialNet: { raw: cmp.raw, compressed: cmp.compressed, refined: cmp.refined }, refiningTax: cmp.tax, best: cmp.best, missingPrices: cmp.missing.map(nameOf),
    };
  }, true);

  // ---------- planetary industry

  tool('compare_planetary_commodities', 'Every planetary commodity of one tier: a factory\'s daily output, input cost at market, customs and potential margin. Inputs bought or extracted are valued at market: own extraction is not free.', {
    tier: z.number().int().min(1).max(4), factories: z.number().int().min(1).max(100).default(1), import_rate: z.number().min(0).max(100).default(10), export_rate: z.number().min(0).max(100).default(10),
    import_inputs: z.boolean().default(true).describe('Inputs come up through customs (factory planet). False: made on the same planet.'), sell_mode: sellArg, hub: hubArg, limit: z.number().int().min(1).max(80).default(30),
  }, async (a) => {
    const hub = d.hubOf(a.hub);
    const s = d.settings();
    const list = ind.pi.schematics.filter((x) => ind.pi.tier.get(x.output) === a.tier);
    const region = await market.region(hub);
    const map = new Map(region.books.map((b) => [b.typeId, b]));
    const price = productPrice((id) => map.get(id) ?? null, a.sell_mode);
    const rows = list.map((x) => {
      const f = factoryDay(ind, x, a.factories, price, { importRate: a.import_rate, exportRate: a.export_rate, fees: s.fees, mode: a.sell_mode, importInputs: a.import_inputs });
      const tree = piChain(ind, x.output);
      return {
        commodity: nameOf(x.output), cycleSeconds: x.cycle, outputPerDay: f.outputQty, inputs: f.inputs.map((i) => ({ name: nameOf(i.typeId), perDay: i.qty, unit: i.unit })),
        potentialRevenuePerDay: f.revenue, inputCostPerDay: f.inputCost, customsPerDay: f.customs, potentialMarginPerDay: f.margin,
        rawResources: [...piRaw(tree)].map(([id]) => nameOf(id)), planets: planetsNeeded(ind, tree).map((p) => ({ resource: nameOf(p.resource), planets: p.planets.map((t) => PLANET_LABELS[t]) })),
        liquidity: { buyOrders: map.get(x.output)?.buyOrders ?? 0, sellOrders: map.get(x.output)?.sellOrders ?? 0 },
      };
    }).sort((p, q) => (q.potentialMarginPerDay ?? -Infinity) - (p.potentialMarginPerDay ?? -Infinity));
    return {
      meta: d.marketMeta(hub, { scannedAt: d.iso(region.fetchedAt), tier: TIER_LABELS[a.tier], sellMode: a.sell_mode, formulas: SOURCES.formulas,
        assumptions: ['Factories run all day without stopping.', 'Customs: base value × rate; import at half the rate.', 'Inputs at the same price as selling them, whoever extracted them.'] }),
      rows: rows.slice(0, a.limit),
    };
  }, true);

  // ---------- invention

  tool('analyze_invention', 'Invention of a T2 blueprint copy: chance with skills and decryptor, cost of one attempt, expected cost per success and per product unit, and the runs, ME and TE of the copy. Probabilities are averages, not promises.', {
    item: itemArg.describe('T2 product or T2 blueprint.'), decryptor: z.string().max(80).optional(), system: facilityArg.system, cost_index: facilityArg.cost_index, facility_tax: facilityArg.facility_tax, alpha: facilityArg.alpha,
    pricing: pricingArg, hub: hubArg, skills: skillsArg, character: who,
  }, async (a) => {
    const bp = blueprintOf(a.item);
    const fromId = ind.inventedFrom.get(bp.id);
    const row = fromId ? ind.invention.get(fromId) : undefined;
    const product = row?.products.find((p) => p.blueprint === bp.id);
    if (!row || !product) throw P(`«${nameOf(bp.product)}» не винаходиться.`);
    const dec = a.decryptor ? ind.decryptors.find((x) => nameOf(x.id).toLowerCase() === a.decryptor!.toLowerCase()) : null;
    if (a.decryptor && !dec) throw P(`Декриптор «${a.decryptor}» невідомий. Є: ${ind.decryptors.map((x) => nameOf(x.id)).join(', ')}.`);
    const hub = d.hubOf(a.hub);
    const sys = systemOf(a.system);
    const s = d.settings();
    const [c, book] = await Promise.all([ccp('invention', sys.id, a.cost_index), books(hub, [...row.materials.map(([id]) => id), ...(dec ? [dec.id] : [])])]);
    const { level, source } = levels(a.skills, a.character);
    const roles = inventionSkillRoles(row, nameOf);
    const price = (id: number) => materialPrice(book, a.pricing, s.fees, new Map())(id).unit;
    const f: Facility = { ...NPC_STATION, facilityTax: a.facility_tax, alphaTax: a.alpha ? 0.25 : 0, costIndex: c.index };
    const r = analyzeInvention(ind, row, product, { science1: level(roles.sciences[0] ?? 0), science2: level(roles.sciences[1] ?? 0), encryption: roles.encryption ? level(roles.encryption) : 0 }, dec ?? null, price, c.adjusted, f);
    return {
      meta: d.marketMeta(hub, { ...c.meta, skills: source, formula: 'chance = base × (1 + (science1 + science2)/30 + encryption/40) × decryptor', formulas: SOURCES.formulas }),
      blueprint: nameOf(bp.id), from: nameOf(row.from), decryptor: dec ? nameOf(dec.id) : null, chancePercent: Math.round(r.chance * 1000) / 10, baseChancePercent: product.chance * 100,
      copy: { runs: r.runs, me: r.me, te: r.te }, inputs: r.inputs.map((i) => ({ name: nameOf(i.typeId), qty: i.qty, unit: i.unit, total: i.total })), jobCost: r.jobCost, attemptCost: r.attemptCost,
      expectedCostPerSuccess: r.perSuccess, expectedInventionCostPerUnit: r.perUnit, attemptsFor90PercentChance: r.attemptsFor90,
      skillsUsed: [...roles.sciences, ...(roles.encryption ? [roles.encryption] : [])].map((id) => ({ name: nameOf(id), level: level(id) })), missingPrices: r.missing.map(nameOf),
      decryptors: ind.decryptors.map((x) => ({ name: nameOf(x.id), chance: x.chance, me: x.me, te: x.te, runs: x.runs })),
      researchHint: { copySecondsPerRunNoSkills: Math.round(copySeconds(ind.blueprints.get(row.from)!, 1, 1, { specific: 0, advancedIndustry: 0 })) },
    };
  }, true);

  // ---------- reactions

  tool('analyze_reaction_profitability', 'Every reaction formula ranked by potential profit at one hub: inputs at market, job cost, product after tax. Reactions need a refinery with a reactor in 0.4 security or lower and Omega for most formulas.', {
    runs: z.number().int().min(1).max(1000).default(1), ...facilityArg, sell_mode: sellArg, pricing: pricingArg, hub: hubArg, limit: z.number().int().min(1).max(60).default(20), skills: skillsArg, character: who,
  }, async (a) => {
    const hub = d.hubOf(a.hub);
    const sys = a.system ? systemOf(a.system) : null;
    const s = d.settings();
    const [c, region] = await Promise.all([ccp('reaction', sys?.id ?? 0, a.cost_index), market.region(hub)]);
    const map = new Map(region.books.map((b) => [b.typeId, b]));
    const book = (id: number) => map.get(id) ?? null;
    const { level, source } = levels(a.skills, a.character);
    const rows = [...ind.reactions.values()].map((rx) => {
      const r = react(rx, { runs: a.runs, me: 0, te: 0, facility: facilityOf(a, c.index), skills: level, adjusted: c.adjusted, priceOf: materialPrice(book, a.pricing, s.fees, new Map()),
        productPrice: productPrice(book, a.sell_mode)(rx.product), sellMode: a.sell_mode, fees: s.fees }, ind.skills);
      const gaps = skillGaps(rx.skills, level, ind.alpha);
      return { product: nameOf(rx.product), formula: nameOf(rx.id), potentialProfit: r.profit, roiPercent: r.roi === null ? null : Math.round(r.roi * 10) / 10, potentialProfitPerHour: r.profitPerHour,
        capital: r.totalCost, hours: Math.round(r.seconds / 36) / 100, jobCostKnown: r.jobCost !== null, missingPrices: r.missingPrices.length, skillsMissing: gaps.missing.length, omegaOnly: gaps.omegaOnly.length > 0,
        productLiquidity: { buyOrders: map.get(rx.product)?.buyOrders ?? 0, sellOrders: map.get(rx.product)?.sellOrders ?? 0 } };
    });
    const known = rows.filter((r) => r.potentialProfit !== null).sort((p, q) => q.potentialProfit! - p.potentialProfit!);
    return {
      meta: d.marketMeta(hub, { ...c.meta, scannedAt: d.iso(region.fetchedAt), skills: source, sellMode: a.sell_mode, materialPricing: a.pricing,
        system: sys ? `${sys.name} (${sys.security.toFixed(2)})` : 'none given: job cost unknown unless cost_index is set',
        restrictions: ['Reactions run only in 0.4 security or lower (and wormholes), at a structure with a reactor.', sys && sys.security >= 0.45 ? `${sys.name} is highsec: reactions are not possible there.` : null].filter(Boolean) }),
      rows: known.slice(0, a.limit), withoutPrices: rows.length - known.length,
    };
  }, true);

  // ---------- hauling and hubs

  const freightArgs = { freight_per_m3: z.number().min(0).max(1_000_000).default(0).describe('Transport cost per m³ the player pays or counts.'), collateral_percent: z.number().min(0).max(100).default(0) };
  tool('analyze_logistics', 'Cargo between two hubs: volume, value at the origin, ISK per m³, trips for a hold size, the route ESI proposes with the security of each system, and the freight cost the player sets. No route is safe.', {
    items: z.array(z.object({ item: itemArg, qty: z.number().int().min(1).max(100_000_000) })).min(1).max(40), capacity_m3: z.number().min(1).max(10_000_000), from: z.string().max(40), to: z.string().max(40),
    safer: z.boolean().default(true).describe('Ask ESI for the route through higher security.'), ...freightArgs,
  }, async (a) => {
    const from = d.hubOf(a.from);
    const to = d.hubOf(a.to);
    const lines = a.items.map((x) => ({ typeId: typeOf(x.item), qty: x.qty }));
    const [book, route] = await Promise.all([books(from, lines.map((l) => l.typeId)), market.route(from.systemId, to.systemId, a.safer).catch(() => null)]);
    const cargo = cargoSummary(lines.map((l) => ({ ...l, volume: sde.types.get(l.typeId)?.volume ?? 0, unit: book(l.typeId)?.sells[0]?.[0] ?? null })), a.capacity_m3);
    const f: Freight = { perM3: a.freight_per_m3, collateralPercent: a.collateral_percent };
    const r = route ? routeSummary(route, ind.systems) : null;
    return {
      meta: { source: 'ESI public market and /route', valuedAt: `best sell order at ${from.name}`, warning: ROUTE_WARNING },
      cargo: { ...cargo, iskPerM3: cargo.iskPerM3 === null ? null : round2(cargo.iskPerM3), lastTripFill: cargo.lastTripFill === null ? null : Math.round(cargo.lastTripFill * 10) / 10, freightCost: cargo.value === null ? null : freightCost(cargo.m3, cargo.value, f) },
      unknownVolume: lines.filter((l) => !sde.types.get(l.typeId)).map((l) => nameOf(l.typeId)),
      route: r ? { jumps: r.jumps, preference: a.safer ? 'Safer' : 'Shorter', lowest: r.lowest ? { system: r.lowest.name, security: shownSecurity(r.lowest.security) } : null, bands: r.bands, unknownSystems: r.unknown, lowsecOrWorse: r.systems.filter((x) => bandOf(x.security) !== 'high').map((x) => ({ system: x.name, security: shownSecurity(x.security) })) } : 'ESI did not return a route',
    };
  }, true);

  tool('compare_trade_hubs', 'One item at all five hubs: best buy and sell, and for each pair of hubs the potential profit of buying the quantity at one and selling at the other after fees and the freight the player sets.', {
    item: itemArg, quantity: z.number().int().min(1).max(10_000_000).default(1), sell_mode: sellArg, ...freightArgs,
  }, async (a) => {
    const id = typeOf(a.item);
    const t = sde.types.get(id);
    if (!t) throw P(`«${nameOf(id)}» не продається на ринку.`);
    const s = d.settings();
    const hubs = sde.hubs;
    const got = await Promise.all(hubs.map(async (h) => ({ h, b: await market.book(h, id).catch(() => null) })));
    const f: Freight = { perM3: a.freight_per_m3, collateralPercent: a.collateral_percent };
    const pairs = got.flatMap((o) => got.filter((x) => x.h !== o.h).map((x) => ({ from: o.h.short, to: x.h.short, ...hubTrade(o.b?.book ?? null, x.b?.book ?? null, a.quantity, t.volume, s.fees, a.sell_mode, f) })));
    return {
      meta: { source: 'ESI public market', fees: s.fees, sellMode: a.sell_mode, warning: ROUTE_WARNING, ages: got.map((x) => ({ hub: x.h.short, fetchedAt: d.iso(x.b?.fetchedAt) })), note: 'Buy price averages the sell orders the quantity would take; stale or thin books make this a guess.' },
      item: t.name, volumeM3: t.volume,
      hubs: got.map((x) => ({ hub: x.h.short, bestBuy: x.b?.book.buys[0]?.[0] ?? null, bestSell: x.b?.book.sells[0]?.[0] ?? null, sellVolume: x.b?.book.sellVolume ?? 0, buyVolume: x.b?.book.buyVolume ?? 0 })),
      routes: pairs.filter((p) => p.profit !== null).sort((p, q) => q.profit! - p.profit!).map((p) => ({ ...p, potentialProfit: p.profit, profit: undefined })),
    };
  }, true);
}
