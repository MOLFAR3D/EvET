import type { Hub } from './types';

export interface SdeFile {
  builtAt: string;
  source: string;
  types: [id: number, name: string, group: number, volume: number][];
  groups: [id: number, parent: number, name: string][];
  hubs: Hub[];
  /** Russian names that differ from the English ones. */
  ru?: [id: number, name: string][];
}

export interface ItemType {
  id: number;
  name: string;
  group: number;
  /** Packaged volume, m³. */
  volume: number;
}

export const normalizeName = (s: string) =>
  s
    .replace(/[  \s]+/g, ' ')
    .trim()
    .replace(/\*+$/, '')
    .toLowerCase();

/** Static data: marketable items, market groups and trade hubs. */
export class Sde {
  readonly types = new Map<number, ItemType>();
  readonly hubs: Hub[];
  readonly builtAt: string;
  readonly source: string;
  private byName = new Map<string, ItemType>();
  private groups = new Map<number, { parent: number; name: string }>();

  constructor(file: SdeFile) {
    this.hubs = file.hubs;
    this.builtAt = file.builtAt;
    this.source = file.source;
    for (const [id, parent, name] of file.groups) this.groups.set(id, { parent, name });
    for (const [id, name, group, volume] of file.types) this.add({ id, name, group, volume });
    // Lists copied from a Russian client and Cyrillic search find the same items. English names win a clash.
    for (const [id, name] of file.ru ?? []) {
      const t = this.types.get(id);
      const key = normalizeName(name);
      if (t && !this.byName.has(key)) this.byName.set(key, t);
    }
  }

  add(t: ItemType): void {
    this.types.set(t.id, t);
    const key = normalizeName(t.name);
    if (!this.byName.has(key)) this.byName.set(key, t);
  }

  find(name: string): ItemType | null {
    return this.byName.get(normalizeName(name)) ?? null;
  }

  name(id: number): string {
    return this.types.get(id)?.name ?? `Type ${id}`;
  }

  hub(stationId: number): Hub {
    return this.hubs.find((h) => h.stationId === stationId) ?? this.hubs[0]!;
  }

  /** Market group ids from the item's own group up to the root. */
  ancestors(typeId: number): number[] {
    const out: number[] = [];
    for (let g = this.types.get(typeId)?.group ?? 0; g && out.length < 12; g = this.groups.get(g)?.parent ?? 0) out.push(g);
    return out;
  }

  groupPath(typeId: number): string {
    return this.ancestors(typeId)
      .reverse()
      .map((g) => this.groups.get(g)?.name ?? '?')
      .join(' › ');
  }

  /** Case-insensitive search, names that start with the query go first. */
  search(query: string, limit = 12): ItemType[] {
    const q = normalizeName(query);
    if (q.length < 2) return [];
    const starts: ItemType[] = [];
    const contains: ItemType[] = [];
    const seen = new Set<ItemType>();
    for (const [key, t] of this.byName) {
      const at = key.indexOf(q);
      if (at < 0 || seen.has(t)) continue;
      seen.add(t);
      if (at === 0) starts.push(t);
      else if (at > 0 && contains.length < limit * 4) contains.push(t);
    }
    const short = (a: ItemType, b: ItemType) => a.name.length - b.name.length || a.name.localeCompare(b.name);
    return [...starts.sort(short), ...contains.sort(short)].slice(0, limit);
  }
}

export interface Category {
  id: string;
  label: string;
  include: number[];
  exclude?: number[];
  /** Extra condition on the item name. */
  name?: RegExp;
}

// Identifiers are market groups from CCP's static data.
export const CATEGORIES: Category[] = [
  // Blueprints, ship SKINs, apparel and personalization are sold by few players and are skipped.
  { id: 'all', label: 'Усі придатні предмети', include: [], exclude: [2, 1954, 1396, 3628] },
  { id: 'drones', label: 'Дрони', include: [157, 938] },
  { id: 'ammo', label: 'Боєприпаси', include: [11], exclude: [120, 593] },
  { id: 'modules', label: 'Модулі кораблів', include: [9] },
  { id: 'rigs', label: 'Риги', include: [1111] },
  { id: 'exploration', label: 'Дослідження', include: [1708, 120] },
  { id: 'mining', label: 'Видобуток', include: [1713, 593, 158] },
  { id: 'minerals', label: 'Мінерали', include: [1857] },
  { id: 'compressed', label: 'Стиснена руда', include: [1031, 2814], name: /^Compressed /i },
  { id: 'materials', label: 'Матеріали виробництва', include: [533, 1035], exclude: [1857, 1031] },
  { id: 'ships', label: 'Кораблі', include: [4], exclude: [1954] },
];

export function inCategory(sde: Sde, typeId: number, categoryId: string): boolean {
  const c = CATEGORIES.find((x) => x.id === categoryId);
  const type = sde.types.get(typeId);
  if (!c || !type) return false;
  const groups = sde.ancestors(typeId);
  if (c.include.length && !groups.some((g) => c.include.includes(g))) return false;
  if (c.exclude && groups.some((g) => c.exclude!.includes(g))) return false;
  return !c.name || c.name.test(type.name);
}
