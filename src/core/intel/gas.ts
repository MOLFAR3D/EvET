import type { GasKind } from '../mining';
import { GASES } from '../mining';
import { matches, type SourceId, type Space, type Threat } from './common';
import gen from './gas.gen.json';

// Tables come from the EVE University wiki through scripts/build-gas.mjs; the texts below are our own words.

export type GasTier = 'nebula' | 'perimeter' | 'frontier' | 'core';
export const GAS_TIER_LABELS: Record<GasTier, string> = {
  nebula: 'Туманність', perimeter: 'Perimeter, C1–C4', frontier: 'Frontier, C3–C6', core: 'Core, C5, C6 і shattered',
};

export interface GasCloud {
  typeId: number;
  gas: string;
  /** Units the wiki gives for one cloud, null where it writes "?". */
  units: number | null;
}

export interface GasSite {
  id: string;
  name: string;
  kind: GasKind;
  tier: GasTier;
  spaces: Space[];
  /** Region, constellation or wormhole class as the source gives it. */
  where: string;
  regions: string[];
  clouds: GasCloud[];
  /** Units of the whole site used for estimates: the smaller one when the source contradicts itself. Null when unknown. */
  units: number | null;
  /** The source gives a total that does not match its clouds. */
  conflict: string | null;
  /** Damage of a cloud that bursts at the end of a cycle. 'none' when the source says so, null when unknown. */
  damage: string | null;
  npc: boolean;
  deadspace: boolean;
  /** Sleepers of a wormhole site. */
  sleepers: { count: number | null; dps: number | null; neut: number | null; waves: number | null } | null;
  threat: Threat;
  hazard: string;
  source: SourceId;
}

/** Fullerite sites stay quiet at first, the Sleepers come later. Wiki: "usually about 15-20 minutes". */
export const SLEEPER_DELAY_MINUTES: readonly [number, number] = [15, 20];

const typeOf = (name: string): number => {
  const t = GASES.find((g) => g.name === name);
  if (!t) throw new Error(`Unknown gas: ${name}`);
  return t.id;
};
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const known = (list: (number | null)[]) => (list.every((x) => x !== null) ? list.reduce<number>((n, x) => n + x!, 0) : null);
function size(clouds: (number | null)[], total: number | null): Pick<GasSite, 'units' | 'conflict'> {
  const sum = known(clouds);
  if (sum !== null && total !== null && sum !== total)
    return { units: Math.min(sum, total), conflict: `Хмари разом ${sum}, а загальна кількість у джерелі ${total}. Для оцінки взято менше.` };
  return { units: total ?? sum, conflict: null };
}

const NOTES: Partial<Record<string, string>> = {
  'Bountiful Frontier Reservoir': 'Sleepers тут часто ставлять web, тобто сповільнюють ціль. Зважайте на це, якщо розраховуєте на швидкість.',
  'Vast Frontier Reservoir': 'Sleepers можуть прийти двома хвилями, друга приблизно через 10 хвилин після першої.',
};
const RESERVOIR_SOURCE: Record<string, SourceId> = {
  'Barren Perimeter Reservoir': 'barren', 'Token Perimeter Reservoir': 'token', 'Minor Perimeter Reservoir': 'minor', 'Ordinary Perimeter Reservoir': 'ordinary',
  'Sizeable Perimeter Reservoir': 'sizeable', 'Bountiful Frontier Reservoir': 'bountiful', 'Vast Frontier Reservoir': 'vast',
  'Instrumental Core Reservoir': 'instrumental', 'Vital Core Reservoir': 'vital',
};

const mykoserocin: GasSite[] = gen.mykoserocin.map((n) => ({
  id: slug(n.nebula), name: n.nebula, kind: 'mykoserocin', tier: 'nebula', spaces: ['high', 'low', 'null'], where: n.regions.join(', '), regions: n.regions,
  clouds: n.clouds.map((u) => ({ typeId: typeOf(`${n.flavor} Mykoserocin`), gas: `${n.flavor} Mykoserocin`, units: u })), ...size(n.clouds, n.total),
  damage: 'none', npc: false, deadspace: false, sleepers: null, threat: 'calm',
  hazard: 'Хмари не шкодять, NPC немає, сайт не в deadspace. Перелік регіонів у джерелі неповний: туманність може трапитися й деінде.',
  source: 'gas',
}));

const cytoserocin: GasSite[] = gen.cytoserocin.map((n) => {
  const harmless = n.damage === 'none';
  const parts = [
    harmless ? 'Хмари не шкодять.' : n.damage === null ? 'Чи шкодять хмари, джерело не знає.' : `Після циклу хмара може вибухнути: ${n.damage}. Потрібен танк.`,
    n.npc ? 'На сайті є NPC.' : 'NPC немає.',
    n.deadspace ? 'Сайт у deadspace.' : '',
  ];
  return {
    id: slug(n.nebula), name: n.nebula, kind: 'cytoserocin' as const, tier: 'nebula' as const, spaces: /low security/.test(n.location) ? ['low' as const] : [],
    where: n.location.replace(' (low security systems)', ', Lowsec'), regions: [n.location.replace(/ \(.*\)$/, '')],
    clouds: n.clouds.map((u) => ({ typeId: typeOf(`${n.flavor} Cytoserocin`), gas: `${n.flavor} Cytoserocin`, units: u })), ...size(n.clouds, n.total),
    damage: n.damage, npc: n.npc, deadspace: n.deadspace, sleepers: null,
    threat: n.npc ? ('danger' as const) : harmless ? ('calm' as const) : ('care' as const), hazard: parts.filter(Boolean).join(' '), source: 'gas' as const,
  };
});

const reservoirs: GasSite[] = gen.reservoirs.map((r) => ({
  id: slug(r.name), name: r.name, kind: 'fullerite', tier: r.tier as GasTier, spaces: ['wh'], where: GAS_TIER_LABELS[r.tier as GasTier], regions: [],
  clouds: r.clouds.map((c) => ({ typeId: typeOf(c.gas), gas: c.gas, units: c.units })), ...size(r.clouds.map((c) => c.units), null),
  damage: 'none', npc: true, deadspace: false, sleepers: { count: r.sleepers, dps: r.dps, neut: r.neut, waves: r.waves }, threat: 'danger',
  hazard: [`Спершу порожньо, Sleepers з'являються зазвичай через ${SLEEPER_DELAY_MINUTES[0]}–${SLEEPER_DELAY_MINUTES[1]} хвилин.`, NOTES[r.name] ?? '', 'Збирати й піти до їхньої появи.'].filter(Boolean).join(' '),
  source: RESERVOIR_SOURCE[r.name]!,
}));

export const GAS_SITES: GasSite[] = [...mykoserocin, ...cytoserocin, ...reservoirs];

/** Sites by scanner name or region, for the reference search. */
export const findGasSites = (query: string): GasSite[] => GAS_SITES.filter((s) => matches(query, `${s.name} ${s.where} ${s.clouds.map((c) => c.gas).join(' ')}`));
