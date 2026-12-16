// Reading a character's own data from ESI. Every call is a GET (or the POST that ESI uses to look up
// names); nothing here can change anything in the game.

import { readAssets, readAttributes, readBlueprints, readColonies, readColonyDetail, readJobs, readJournal, readOrders, readQueue, readSkills, readTransactions, type CharacterData, type Synced } from '../core/capsuleer';
import { hasScope } from '../core/sso';
import { EsiError, type EsiClient } from './esi';

export type Section = 'profile' | 'skills' | 'location' | 'balance' | 'wallet' | 'orders' | 'assets' | 'standings' | 'clones' | 'industry' | 'planets';

export const SECTION_SCOPES: Record<Section, string[]> = {
  profile: [],
  skills: ['esi-skills.read_skills.v1'],
  location: ['esi-location.read_location.v1'],
  balance: ['esi-wallet.read_character_wallet.v1'],
  wallet: ['esi-wallet.read_character_wallet.v1'],
  orders: ['esi-markets.read_character_orders.v1'],
  assets: ['esi-assets.read_assets.v1'],
  standings: ['esi-characters.read_standings.v1'],
  clones: ['esi-clones.read_clones.v1'],
  industry: ['esi-industry.read_character_jobs.v1'],
  planets: ['esi-planets.manage_planets.v1'],
};

export interface SyncContext {
  esi: EsiClient;
  characterId: number;
  scopes: string[];
  /** Returns a fresh access token, refreshing it when needed. */
  token: () => Promise<string>;
  now: () => number;
  signal?: AbortSignal;
}

const MAX_PAGES = 50;

async function authed<T>(c: SyncContext, path: string): Promise<T> {
  const r = await c.esi.get<T>(path, { token: await c.token(), signal: c.signal });
  if (r.data === null) throw new EsiError('data');
  return r.data;
}

/** Like authed, with the time ESI's cached answer expires. */
async function authedMeta<T>(c: SyncContext, path: string): Promise<{ data: T; expires: number }> {
  const r = await c.esi.get<T>(path, { token: await c.token(), signal: c.signal });
  if (r.data === null) throw new EsiError('data');
  return { data: r.data, expires: r.expires };
}

async function paged<T>(c: SyncContext, path: string): Promise<T[]> {
  const sep = path.includes('?') ? '&' : '?';
  const token = await c.token();
  const first = await c.esi.get<T[]>(`${path}${sep}page=1`, { token, signal: c.signal });
  const out = [...(first.data ?? [])];
  const pages = Math.min(first.pages, MAX_PAGES);
  const rest = await Promise.all(Array.from({ length: pages - 1 }, (_, i) => c.esi.get<T[]>(`${path}${sep}page=${i + 2}`, { token, signal: c.signal })));
  for (const r of rest) out.push(...(r.data ?? []));
  return out;
}

const pub = async <T>(c: SyncContext, path: string): Promise<T> => {
  const r = await c.esi.get<T>(path, { signal: c.signal });
  if (r.data === null) throw new EsiError('data');
  return r.data;
};

/** Wallet transactions come 2500 at a time, newest first; older ones are asked for with from_id. */
async function allTransactions(c: SyncContext): Promise<unknown[]> {
  const out: unknown[] = [];
  let from: number | null = null;
  for (let i = 0; i < 20; i++) {
    const batch: { transaction_id: number }[] = await authed(c, `/characters/${c.characterId}/wallet/transactions${from ? `?from_id=${from}` : ''}`);
    const fresh = batch.filter((t) => from === null || t.transaction_id < from);
    out.push(...fresh);
    if (fresh.length < 2500) break;
    from = Math.min(...fresh.map((t) => t.transaction_id));
  }
  return out;
}

type Patch = Partial<Omit<CharacterData, 'characterId'>>;

/** Fetches one section. Missing scopes skip the section instead of failing. */
export async function syncSection(c: SyncContext, section: Section): Promise<Patch> {
  if (!SECTION_SCOPES[section].every((s) => hasScope(c.scopes, s))) return {};
  const at = c.now();
  const s = <T>(value: T): Synced<T> => ({ value, fetchedAt: at });
  const id = c.characterId;
  switch (section) {
    case 'profile': {
      const p = await pub<{ name: string; corporation_id: number; alliance_id?: number; birthday: string; security_status?: number }>(c, `/characters/${id}`);
      const corp = await pub<{ name: string; ticker: string }>(c, `/corporations/${p.corporation_id}`);
      const ally = p.alliance_id ? await pub<{ name: string; ticker: string }>(c, `/alliances/${p.alliance_id}`) : null;
      return {
        info: s({ name: p.name, corporationId: p.corporation_id, allianceId: p.alliance_id ?? null, birthday: Date.parse(p.birthday) || 0, securityStatus: p.security_status ?? null }),
        corporation: s({ name: corp.name, ticker: corp.ticker }),
        ...(ally ? { alliance: s({ name: ally.name, ticker: ally.ticker }) } : {}),
      };
    }
    case 'skills': {
      const skills = readSkills(await authed(c, `/characters/${id}/skills`));
      if (!skills) throw new EsiError('data');
      const out: Patch = { skills: s(skills) };
      if (hasScope(c.scopes, 'esi-skills.read_skillqueue.v1')) out.queue = s(readQueue(await authed(c, `/characters/${id}/skillqueue`)));
      const attributes = readAttributes(await authed(c, `/characters/${id}/attributes`));
      if (attributes) out.attributes = s(attributes);
      if (hasScope(c.scopes, 'esi-clones.read_implants.v1')) out.implants = s((await authed<unknown[]>(c, `/characters/${id}/implants`)).filter((n): n is number => typeof n === 'number'));
      return out;
    }
    case 'location': {
      const l = await authed<{ solar_system_id: number; station_id?: number; structure_id?: number }>(c, `/characters/${id}/location`);
      const out: Patch = { location: s({ systemId: l.solar_system_id, stationId: l.station_id ?? null, structureId: l.structure_id ?? null }) };
      if (hasScope(c.scopes, 'esi-location.read_ship_type.v1')) {
        const ship = await authed<{ ship_type_id: number; ship_name: string }>(c, `/characters/${id}/ship`);
        out.ship = s({ typeId: ship.ship_type_id, name: ship.ship_name.slice(0, 100) });
      }
      if (hasScope(c.scopes, 'esi-location.read_online.v1')) out.online = s((await authed<{ online: boolean }>(c, `/characters/${id}/online`)).online === true);
      return out;
    }
    case 'balance':
      // Only the balance: its cache is 2 minutes, the journal and transactions are cached for an hour.
      return { balance: s(Number(await authed<number>(c, `/characters/${id}/wallet`))) };
    case 'wallet': {
      const balance = await authed<number>(c, `/characters/${id}/wallet`);
      const [journal, transactions] = await Promise.all([paged<unknown>(c, `/characters/${id}/wallet/journal`), allTransactions(c)]);
      return { balance: s(Number(balance)), journal: s(readJournal(journal)), transactions: s(readTransactions(transactions)) };
    }
    case 'orders': {
      const [open, history] = await Promise.all([authedMeta<unknown>(c, `/characters/${id}/orders`), paged<unknown>(c, `/characters/${id}/orders/history`)]);
      // CCP caches open orders for 20 minutes: a new order shows up only after `expires`.
      return { orders: { ...s(readOrders(open.data)), expires: open.expires }, orderHistory: s(readOrders(history, true)) };
    }
    case 'assets': {
      const assets = readAssets(await paged<unknown>(c, `/characters/${id}/assets`));
      // Only containers and ships can carry a name the player gave them.
      const named = assets.filter((a) => a.isSingleton).map((a) => a.itemId);
      const names: Record<string, string> = {};
      for (let i = 0; i < named.length; i += 1000) {
        const r = await c.esi.post<{ item_id: number; name: string }[]>(`/characters/${id}/assets/names`, named.slice(i, i + 1000), c.signal, await c.token());
        for (const n of r.data ?? []) if (n.name && n.name !== 'None') names[n.item_id] = n.name.slice(0, 100);
      }
      return { assets: s(assets), assetNames: s(names) };
    }
    case 'standings': {
      const rows = await authed<{ from_id: number; from_type: string; standing: number }[]>(c, `/characters/${id}/standings`);
      return { standings: s(rows.map((r) => ({ fromId: r.from_id, fromType: r.from_type, standing: r.standing }))) };
    }
    case 'industry': {
      const out: Patch = { jobs: s(readJobs(await authed(c, `/characters/${id}/industry/jobs?include_completed=true`))) };
      if (hasScope(c.scopes, 'esi-characters.read_blueprints.v1')) out.blueprints = s(readBlueprints(await paged<unknown>(c, `/characters/${id}/blueprints`)));
      return out;
    }
    case 'planets': {
      // The scope is called "manage", but this ESI route only lists colonies; nothing on a planet changes.
      const colonies = readColonies(await authed(c, `/characters/${id}/planets`));
      // Layout of each colony for extractor timers; a player has at most six.
      const details = await Promise.all(colonies.slice(0, 6).map(async (x) => readColonyDetail(await authed(c, `/characters/${id}/planets/${x.planetId}`), x.planetId)));
      return { colonies: s(colonies), colonyDetails: s(details.filter((d): d is NonNullable<typeof d> => d !== null)) };
    }
    case 'clones': {
      const r = await authed<{ home_location?: { location_id?: number }; jump_clones?: unknown[] }>(c, `/characters/${id}/clones`);
      return { clones: s({ homeLocationId: r.home_location?.location_id ?? null, jumpClones: r.jump_clones?.length ?? 0 }) };
    }
  }
}

/**
 * Names for station, system, corporation and similar ids. Player structures need their own scope and
 * may still be refused (no docking access): those stay unnamed rather than guessed.
 */
export async function resolvePlaces(c: SyncContext, ids: readonly number[], known: Record<string, string>): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const missing = [...new Set(ids)].filter((id) => id > 0 && !known[id]);
  const structures = missing.filter((id) => id > 1e12);
  const plain = missing.filter((id) => id <= 1e12 && id < 2_147_483_647);
  for (let i = 0; i < plain.length; i += 1000) {
    try {
      const r = await c.esi.post<{ id: number; name: string }[]>('/universe/names', plain.slice(i, i + 1000), c.signal);
      for (const n of r.data ?? []) out[n.id] = n.name;
    } catch (e) {
      // One unknown id fails the whole batch; asking one by one would cost too many requests.
      if (!(e instanceof EsiError) || e.kind !== 'not-found') throw e;
    }
  }
  if (hasScope(c.scopes, 'esi-universe.read_structures.v1')) {
    for (const id of structures.slice(0, 50)) {
      try {
        out[id] = (await authed<{ name: string }>(c, `/universe/structures/${id}`)).name.slice(0, 200);
      } catch {
        // No access to this structure.
      }
    }
  }
  return out;
}

/** Public orders of one item in one region, to compare with the character's own. */
export async function regionOrders(esi: EsiClient, regionId: number, typeId: number, signal?: AbortSignal): Promise<{ orders: import('../core/types').EsiOrder[]; fetchedAt: number; expires: number }> {
  const first = await esi.get<import('../core/types').EsiOrder[]>(`/markets/${regionId}/orders?type_id=${typeId}&order_type=all&page=1`, { signal });
  const out = [...(first.data ?? [])];
  for (let p = 2; p <= Math.min(first.pages, 10); p++) out.push(...((await esi.get<import('../core/types').EsiOrder[]>(`/markets/${regionId}/orders?type_id=${typeId}&order_type=all&page=${p}`, { signal })).data ?? []));
  return { orders: out, fetchedAt: first.fetchedAt, expires: first.expires };
}
