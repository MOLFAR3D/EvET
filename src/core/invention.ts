// Research, copying and invention. Chances are expectations over many attempts, never a promise
// for one job. Formulas: EVE University wiki, Invention and Research (checked 2026-12-15).
import { lineValue, scaleIsk, sumIsk, perUnit } from './finance';
import { estimatedItemValue, type Blueprint, type Decryptor, type Facility, type Industry, type InventionRow, type Pair } from './industry';

/** Seconds of each research level for a rank-1 blueprint; the SDE time of level 1 already holds the rank. */
export const RESEARCH_LEVEL_SECONDS = [105, 250, 595, 1414, 3360, 8000, 19000, 45255, 107700, 256000] as const;

export interface ResearchSkills {
  advancedIndustry: number;
  /** Metallurgy for ME, Research for TE, Science for copies: 5 % per level. */
  specific: number;
}

/** Seconds to research from `from` to `to` (levels 0 to 10). */
export function researchSeconds(levelOneSeconds: number, from: number, to: number, s: ResearchSkills, structureTe = 0): number {
  if (!(from >= 0 && to <= 10 && from <= to)) throw new RangeError('Research levels are 0 to 10');
  let total = 0;
  for (let l = from + 1; l <= to; l++) total += (levelOneSeconds * RESEARCH_LEVEL_SECONDS[l - 1]!) / 105;
  return total * (1 - 0.05 * s.specific) * (1 - 0.03 * s.advancedIndustry) * (1 - structureTe / 100);
}

/** Seconds to make `copies` copies of `runs` runs each. */
export const copySeconds = (bp: Blueprint, copies: number, runs: number, s: ResearchSkills, structureTe = 0) =>
  bp.copyTime * copies * runs * (1 - 0.05 * s.specific) * (1 - 0.03 * s.advancedIndustry) * (1 - structureTe / 100);

/**
 * Installation cost of research, copying and invention: 2 % of the product's estimated item value
 * as the base, then the usual cost index and taxes on that base.
 */
export function scienceJobCost(productMaterials: Pair[], units: number, adjusted: (id: number) => number | null, f: Facility): { cost: number | null; missing: number[] } {
  const eiv = estimatedItemValue(productMaterials, units, adjusted);
  if (eiv.missing.length || f.costIndex === null) return { cost: null, missing: eiv.missing };
  const base = scaleIsk(eiv.value, 0.02);
  return { cost: scaleIsk(base, f.costIndex * (1 - f.structureCost / 100) + (f.facilityTax + f.scc + f.alphaTax) / 100), missing: [] };
}

export interface InventionSkills {
  /** Levels of the two science skills and the encryption skill the job lists. */
  science1: number;
  science2: number;
  encryption: number;
}

/** Splits the required skills of an invention job into the encryption skill and the two sciences. */
export function inventionSkillRoles(row: InventionRow, nameOf: (id: number) => string): { encryption: number | null; sciences: number[] } {
  const encryption = row.skills.find(([id]) => nameOf(id).endsWith('Encryption Methods'))?.[0] ?? null;
  return { encryption, sciences: row.skills.map(([id]) => id).filter((id) => id !== encryption) };
}

/** Chance of one attempt: base × (1 + (sciences)/30 + encryption/40) × decryptor. Capped at 1. */
export function inventionChance(base: number, s: InventionSkills, decryptor: Decryptor | null): number {
  return Math.min(1, base * (1 + (s.science1 + s.science2) / 30 + s.encryption / 40) * (decryptor?.chance ?? 1));
}

export interface InventionResult {
  chance: number;
  /** Runs, ME and TE of the copy a success gives. */
  runs: number;
  me: number;
  te: number;
  /** Datacores and other inputs of one attempt, plus the decryptor. */
  inputs: { typeId: number; qty: number; unit: number | null; total: number | null }[];
  attemptCost: number | null;
  jobCost: number | null;
  /** Expected cost of one successful copy: attempt cost ÷ chance. An average, not a promise. */
  perSuccess: number | null;
  /** Expected invention cost carried by each product unit. */
  perUnit: number | null;
  /** Attempts for a 90 % chance of at least one success. */
  attemptsFor90: number;
  missing: number[];
}

export function analyzeInvention(
  ind: Industry, row: InventionRow, product: { blueprint: number; chance: number; runs: number }, skills: InventionSkills, decryptor: Decryptor | null,
  price: (id: number) => number | null, adjusted: (id: number) => number | null, f: Facility,
): InventionResult {
  const chance = inventionChance(product.chance, skills, decryptor);
  const runs = Math.max(1, product.runs + (decryptor?.runs ?? 0));
  const me = 2 + (decryptor?.me ?? 0);
  const te = 4 + (decryptor?.te ?? 0);
  const list: Pair[] = [...row.materials, ...(decryptor ? [[decryptor.id, 1] as Pair] : [])];
  const missing: number[] = [];
  const inputs = list.map(([typeId, qty]) => {
    const unit = price(typeId);
    if (unit === null) missing.push(typeId);
    return { typeId, qty, unit, total: unit === null ? null : lineValue(unit, qty) };
  });
  const t2 = ind.blueprints.get(product.blueprint);
  const job = t2 ? scienceJobCost(t2.materials, 1, adjusted, f) : { cost: null, missing: [] };
  missing.push(...job.missing);
  const materials = missing.length ? null : sumIsk(inputs.map((i) => i.total));
  const attemptCost = materials === null || job.cost === null ? null : sumIsk([materials, job.cost]);
  const perSuccess = attemptCost === null ? null : scaleIsk(attemptCost, 1 / chance);
  const units = runs * (t2?.perRun ?? 1);
  return {
    chance, runs, me, te, inputs, attemptCost, jobCost: job.cost, perSuccess,
    perUnit: perSuccess === null ? null : perUnit(perSuccess, units),
    attemptsFor90: chance >= 1 ? 1 : Math.ceil(Math.log(0.1) / Math.log(1 - chance)),
    missing,
  };
}
