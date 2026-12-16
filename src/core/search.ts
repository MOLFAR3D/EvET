// One search over everything NEXORA knows: market items (English and the official Russian names from
// the SDE), blueprints, ore, gas, exploration and gas sites, wormholes, planetary commodities and the
// player's journal. Pure: the lists come in as arguments, the caller decides where a hit leads.
import { matches } from './intel/common';
import { findGasSites } from './intel/gas';
import { findSites } from './intel/sites';
import { WORMHOLES } from './intel/wormholes';
import { GASES, ORES } from './mining';
import { OPERATION_LABELS, type Operation } from './operations';
import type { ItemType, Sde } from './sde';

export type HitKind = 'page' | 'item' | 'blueprint' | 'ore' | 'gas' | 'gas-site' | 'site' | 'wormhole' | 'pi' | 'journal';
export const HIT_LABELS: Record<HitKind, string> = {
  page: 'Сторінка', item: 'Предмет', blueprint: 'Виробництво', ore: 'Руда', gas: 'Газ', 'gas-site': 'Газовий сайт', site: 'Сайт розвідки', wormhole: 'Червоточина', pi: 'PI', journal: 'Журнал',
};

export interface Hit {
  kind: HitKind;
  label: string;
  /** Short context: group, class, date. */
  sub: string;
  /** Hash route without '#/'. */
  path: string;
  /** Type id of an item or product, when there is one. */
  typeId?: number;
  /** Text for the reference search or the gas site list on arrival. */
  focus?: string;
}

export interface SearchSources {
  sde: Sde;
  /** Products with a blueprint or reaction, and planetary commodities by tier; absent until industry data is loaded. */
  industry?: { buildable: (typeId: number) => boolean; piTier: (typeId: number) => number | null; names: Iterable<[number, string]> };
  operations: readonly Operation[];
  /** Date text for journal hits. */
  date: (ms: number) => string;
  /** Pages and tabs of the app, so the search also opens tools. */
  pages?: readonly { label: string; sub: string; path: string }[];
}

const CODE = /^[a-z]\d{3}$/i;

export function globalSearch(query: string, s: SearchSources, limit = 24): Hit[] {
  const q = query.trim();
  if (q.length < 2) return [];
  const hits: Hit[] = [];
  const add = (h: Hit) => hits.length < limit * 2 && hits.push(h);

  // Wormhole codes first: typing "C247" during a scan wants the hole, not an item.
  if (CODE.test(q)) for (const w of WORMHOLES.filter((x) => x.code.startsWith(q.toUpperCase())).slice(0, 4)) add({ kind: 'wormhole', label: w.code, sub: `клас ${w.target}`, path: 'exploration/wormholes', focus: w.code });

  const lower = q.toLowerCase();
  for (const p of (s.pages ?? []).filter((x) => `${x.label} ${x.sub}`.toLowerCase().includes(lower)).slice(0, 5)) add({ kind: 'page', label: p.label, sub: p.sub, path: p.path });
  for (const o of ORES.filter((x) => x.name.toLowerCase().includes(lower)).slice(0, 4)) add({ kind: 'ore', label: o.name, sub: o.family, path: 'ore', typeId: o.id });
  for (const g of GASES.filter((x) => x.name.toLowerCase().includes(lower)).slice(0, 3)) add({ kind: 'gas', label: g.name, sub: g.family, path: 'gas/prices', typeId: g.id });
  for (const g of findGasSites(q).slice(0, 3)) add({ kind: 'gas-site', label: g.name, sub: g.where, path: 'gas/sites', focus: g.name });
  for (const x of findSites(q).slice(0, 4)) add({ kind: 'site', label: x.name, sub: x.kind, path: 'exploration/sites', focus: x.name });

  // Ship skins share the ship's name and would bury it: they go last.
  const skin = (t: ItemType) => / SKIN\b/.test(t.name);
  const found = s.sde.search(q, 20);
  const items: ItemType[] = [...found.filter((t) => !skin(t)), ...found.filter(skin)].slice(0, 10);
  for (const t of items) {
    const tier = s.industry?.piTier(t.id) ?? null;
    if (tier !== null) add({ kind: 'pi', label: t.name, sub: `P${tier}`, path: 'planetary', typeId: t.id });
    if (s.industry?.buildable(t.id)) add({ kind: 'blueprint', label: t.name, sub: 'вартість виробництва', path: 'manufacturing', typeId: t.id });
    add({ kind: 'item', label: t.name, sub: s.sde.groupPath(t.id).split(' › ').slice(-2).join(' › '), path: `item/${t.id}`, typeId: t.id });
  }
  // Raw planetary resources are not on the market, so they live only in the industry names.
  if (s.industry) {
    let n = 0;
    for (const [id, name] of s.industry.names) {
      if (n >= 3) break;
      const tier = s.industry.piTier(id);
      if (tier === 0 && name.toLowerCase().includes(lower)) {
        add({ kind: 'pi', label: name, sub: 'P0', path: 'planetary', typeId: id });
        n++;
      }
    }
  }

  for (const o of s.operations.filter((x) => matches(q, `${OPERATION_LABELS[x.kind]} ${x.ship} ${x.location} ${x.output} ${x.notes}`)).slice(0, 4)) {
    add({ kind: 'journal', label: `${OPERATION_LABELS[o.kind]}${o.output ? `: ${o.output}` : ''}`, sub: s.date(o.start), path: 'operations' });
  }
  return hits.slice(0, limit);
}
