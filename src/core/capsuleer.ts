// Character data as NEXORA keeps it. Everything read from storage or ESI passes through the readers
// below: a broken record is dropped, never guessed.

import { groupsOf, type ScopeGroupId } from './sso';

export type CloneState = 'unknown' | 'alpha' | 'omega';

/** A character that logged in. The tokens never leave IndexedDB of this browser. */
export interface Account {
  characterId: number;
  name: string;
  scopes: string[];
  accessToken: string;
  accessExpires: number;
  refreshToken: string;
  /** Changes when the character moves to another EVE account: the old login must then stop working. */
  owner: string;
  addedAt: number;
  /** Set by the player. ESI does not tell whether an account is Alpha or Omega. */
  cloneState: CloneState;
  /** The EVE application that issued the tokens. Absent for logins made before 0.9.0-beta.5. */
  clientId?: string;
}

export interface WalletEntry {
  id: number;
  date: number;
  refType: string;
  amount: number;
  balance: number | null;
  description: string;
  contextId: number | null;
  contextType: string | null;
  tax: number | null;
}

export interface WalletTransaction {
  id: number;
  date: number;
  typeId: number;
  qty: number;
  unitPrice: number;
  isBuy: boolean;
  locationId: number;
  journalRefId: number;
  isPersonal: boolean;
}

export interface CharOrder {
  orderId: number;
  typeId: number;
  isBuy: boolean;
  price: number;
  volumeTotal: number;
  volumeRemain: number;
  minVolume: number;
  locationId: number;
  regionId: number;
  range: string;
  issued: number;
  durationDays: number;
  escrow: number | null;
  /** Active orders have 'open'. */
  state: 'open' | 'cancelled' | 'expired';
  isCorporation: boolean;
}

export interface Asset {
  itemId: number;
  typeId: number;
  qty: number;
  locationId: number;
  locationType: string;
  locationFlag: string;
  isSingleton: boolean;
  isBpc: boolean;
}

export interface CharAttributes { charisma: number; intelligence: number; memory: number; perception: number; willpower: number }

export interface SkillRow { skillId: number; level: number; active: number; sp: number }
export interface QueueRow { skillId: number; level: number; position: number; start: number | null; finish: number | null }

/** A piece of synchronized data with the moment it was received. */
export interface Synced<T> {
  value: T;
  fetchedAt: number;
  /** When ESI will give newer data (its Expires header), ms. ESI serves its cache until then. */
  expires?: number;
  error?: string;
}

export interface CharacterData {
  characterId: number;
  info?: Synced<{ name: string; corporationId: number; allianceId: number | null; birthday: number; securityStatus: number | null }>;
  corporation?: Synced<{ name: string; ticker: string }>;
  alliance?: Synced<{ name: string; ticker: string }>;
  skills?: Synced<{ totalSp: number; unallocatedSp: number; skills: SkillRow[] }>;
  queue?: Synced<QueueRow[]>;
  implants?: Synced<number[]>;
  /** Attribute scores as ESI reports them. Training speed follows from them. */
  attributes?: Synced<CharAttributes>;
  location?: Synced<{ systemId: number; stationId: number | null; structureId: number | null }>;
  ship?: Synced<{ typeId: number; name: string }>;
  online?: Synced<boolean>;
  standings?: Synced<{ fromId: number; fromType: string; standing: number }[]>;
  clones?: Synced<{ homeLocationId: number | null; jumpClones: number }>;
  balance?: Synced<number>;
  journal?: Synced<WalletEntry[]>;
  transactions?: Synced<WalletTransaction[]>;
  orders?: Synced<CharOrder[]>;
  orderHistory?: Synced<CharOrder[]>;
  assets?: Synced<Asset[]>;
  assetNames?: Synced<Record<string, string>>;
  blueprints?: Synced<CharBlueprint[]>;
  jobs?: Synced<IndustryJob[]>;
  colonies?: Synced<Colony[]>;
  /** Layout of each colony: extractors and factories, read-only. */
  colonyDetails?: Synced<ColonyDetail[]>;
  /** Names of stations, structures and systems met in the data. */
  places?: Record<string, string>;
}

/** A blueprint the character holds. Runs −1 means an original. */
export interface CharBlueprint { typeId: number; me: number; te: number; runs: number; locationId: number }
export interface IndustryJob { jobId: number; activity: number; blueprintTypeId: number; productTypeId: number | null; runs: number; status: string; start: number; end: number; cost: number | null; facilityId: number }
export interface Colony { planetId: number; planetType: string; systemId: number; upgradeLevel: number; pins: number; lastUpdate: number }

/** ESI activity ids of industry jobs. */
export const ACTIVITY_LABELS: Record<number, string> = {
  1: 'Виробництво', 3: 'Дослідження TE', 4: 'Дослідження ME', 5: 'Копіювання', 8: 'Винахід', 9: 'Реакція', 11: 'Реакція',
};

const field = (r: Rec, a: string, b: string) => (r[a] !== undefined ? r[a] : r[b]);
export function readBlueprints(v: unknown): CharBlueprint[] {
  return list(v, (r) => {
    const typeId = pos(field(r, 'type_id', 'typeId'));
    const me = int(field(r, 'material_efficiency', 'me'));
    const te = int(field(r, 'time_efficiency', 'te'));
    const runs = int(r.runs);
    if (!typeId || me === null || te === null || runs === null) return null;
    return { typeId, me, te, runs, locationId: pos(field(r, 'location_id', 'locationId')) ?? 0 };
  });
}
export function readJobs(v: unknown): IndustryJob[] {
  return list(v, (r) => {
    const jobId = pos(field(r, 'job_id', 'jobId'));
    const activity = pos(field(r, 'activity_id', 'activity'));
    const bp = pos(field(r, 'blueprint_type_id', 'blueprintTypeId'));
    const runs = pos(r.runs);
    const start = typeof r.start_date === 'string' ? Date.parse(r.start_date) : fin(r.start);
    const end = typeof r.end_date === 'string' ? Date.parse(r.end_date) : fin(r.end);
    if (!jobId || !activity || !bp || !runs || !start || !end) return null;
    return {
      jobId, activity, blueprintTypeId: bp, productTypeId: pos(field(r, 'product_type_id', 'productTypeId')), runs, status: str(r.status, 20), start, end,
      cost: fin(r.cost), facilityId: pos(field(r, 'facility_id', 'facilityId')) ?? 0,
    };
  });
}
/** Extractor control unit: what it pulls up, how much per cycle (ESI's planned value) and when the program ends. */
export interface PiExtractor { pinId: number; productId: number; qtyPerCycle: number; cycleSeconds: number; heads: number; install: number | null; expiry: number | null }
/** Factory with its schematic; null schematic when none is set. */
export interface PiFactory { pinId: number; typeId: number; schematicId: number | null }
export interface ColonyDetail { planetId: number; extractors: PiExtractor[]; factories: PiFactory[]; stored: [typeId: number, qty: number][] }

/** One colony from /characters/{id}/planets/{planet_id}, or in the form NEXORA stores it. */
export function readColonyDetail(v: unknown, planetId?: number): ColonyDetail | null {
  if (!isRec(v)) return null;
  const pid = pos(planetId ?? v.planetId);
  if (!pid) return null;
  // Stored form already has the arrays; the ESI form has pins.
  if (Array.isArray(v.extractors)) {
    return {
      planetId: pid,
      extractors: list(v.extractors, (r) => (pos(r.pinId) && pos(r.productId) && fin(r.cycleSeconds) ? { pinId: r.pinId as number, productId: r.productId as number, qtyPerCycle: int(r.qtyPerCycle) ?? 0, cycleSeconds: r.cycleSeconds as number, heads: int(r.heads) ?? 0, install: time(r.install), expiry: time(r.expiry) } : null)),
      factories: list(v.factories, (r) => (pos(r.pinId) && pos(r.typeId) ? { pinId: r.pinId as number, typeId: r.typeId as number, schematicId: pos(r.schematicId) } : null)),
      stored: Array.isArray(v.stored) ? v.stored.filter((x): x is [number, number] => Array.isArray(x) && pos(x[0]) !== null && (int(x[1]) ?? -1) >= 0).map((x) => [x[0], x[1]]) : [],
    };
  }
  const extractors: PiExtractor[] = [];
  const factories: PiFactory[] = [];
  const stored = new Map<number, number>();
  for (const p of Array.isArray(v.pins) ? v.pins : []) {
    if (!isRec(p) || !pos(p.pin_id) || !pos(p.type_id)) continue;
    const e = isRec(p.extractor_details) ? p.extractor_details : null;
    if (e && pos(e.product_type_id) && pos(e.cycle_time)) {
      extractors.push({ pinId: p.pin_id as number, productId: e.product_type_id as number, qtyPerCycle: int(e.qty_per_cycle) ?? 0, cycleSeconds: e.cycle_time as number, heads: Array.isArray(e.heads) ? e.heads.length : 0, install: time(p.install_time), expiry: time(p.expiry_time) });
    }
    const schematic = pos(p.schematic_id) ?? (isRec(p.factory_details) ? pos(p.factory_details.schematic_id) : null);
    if (!e && (schematic || isRec(p.factory_details))) factories.push({ pinId: p.pin_id as number, typeId: p.type_id as number, schematicId: schematic });
    for (const c of Array.isArray(p.contents) ? p.contents : []) if (isRec(c) && pos(c.type_id) && (int(c.amount) ?? 0) > 0) stored.set(c.type_id as number, (stored.get(c.type_id as number) ?? 0) + (c.amount as number));
  }
  return { planetId: pid, extractors, factories, stored: [...stored] };
}

export function readColonies(v: unknown): Colony[] {
  return list(v, (r) => {
    const planetId = pos(field(r, 'planet_id', 'planetId'));
    const systemId = pos(field(r, 'solar_system_id', 'systemId'));
    const last = typeof r.last_update === 'string' ? Date.parse(r.last_update) : fin(r.lastUpdate);
    if (!planetId || !systemId || !last) return null;
    return { planetId, planetType: str(field(r, 'planet_type', 'planetType'), 20), systemId, upgradeLevel: int(field(r, 'upgrade_level', 'upgradeLevel')) ?? 0, pins: int(field(r, 'num_pins', 'pins')) ?? 0, lastUpdate: last };
  });
}

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v);
const int = (v: unknown): number | null => (typeof v === 'number' && Number.isSafeInteger(v) ? v : null);
const pos = (v: unknown): number | null => { const n = int(v); return n !== null && n > 0 ? n : null; };
const fin = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown, max = 500): string => (typeof v === 'string' ? v.slice(0, max) : '');
const time = (v: unknown): number | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? t : null;
};
const list = <T>(v: unknown, read: (r: Rec) => T | null): T[] => (Array.isArray(v) ? v.flatMap((x) => (isRec(x) ? (read(x) ?? []) : [])) as T[] : []);

export function readAccounts(v: unknown): Account[] {
  const seen = new Set<number>();
  return list(v, (r): Account | null => {
    const characterId = pos(r.characterId);
    const name = str(r.name, 100);
    if (!characterId || !name || seen.has(characterId) || typeof r.accessToken !== 'string' || typeof r.refreshToken !== 'string') return null;
    seen.add(characterId);
    return {
      characterId, name,
      scopes: Array.isArray(r.scopes) ? r.scopes.filter((s): s is string => typeof s === 'string') : [],
      accessToken: r.accessToken, accessExpires: fin(r.accessExpires) ?? 0, refreshToken: r.refreshToken,
      owner: str(r.owner, 200), addedAt: fin(r.addedAt) ?? 0,
      cloneState: r.cloneState === 'alpha' || r.cloneState === 'omega' ? r.cloneState : 'unknown',
      ...(typeof r.clientId === 'string' && /^[0-9a-f]{32}$/i.test(r.clientId) ? { clientId: r.clientId } : {}),
    };
  });
}

export const accountGroups = (a: Account): ScopeGroupId[] => groupsOf(a.scopes);

// ---------- ESI answers

export const readJournal = (v: unknown): WalletEntry[] => list(v, (r) => {
  const id = pos(r.id); const date = time(r.date); const amount = fin(r.amount);
  if (!id || date === null || amount === null || typeof r.ref_type !== 'string') return null;
  return { id, date, refType: r.ref_type, amount, balance: fin(r.balance), description: str(r.description), contextId: int(r.context_id), contextType: typeof r.context_id_type === 'string' ? r.context_id_type : null, tax: fin(r.tax) };
});

export const readTransactions = (v: unknown): WalletTransaction[] => list(v, (r) => {
  const id = pos(r.transaction_id); const date = time(r.date); const typeId = pos(r.type_id); const qty = pos(r.quantity); const unitPrice = fin(r.unit_price);
  if (!id || date === null || !typeId || !qty || unitPrice === null || unitPrice < 0 || typeof r.is_buy !== 'boolean') return null;
  return { id, date, typeId, qty, unitPrice, isBuy: r.is_buy, locationId: int(r.location_id) ?? 0, journalRefId: int(r.journal_ref_id) ?? 0, isPersonal: r.is_personal !== false };
});

export const readOrders = (v: unknown, history = false): CharOrder[] => list(v, (r) => {
  const orderId = pos(r.order_id); const typeId = pos(r.type_id); const price = fin(r.price); const issued = time(r.issued);
  const volumeTotal = int(r.volume_total); const volumeRemain = int(r.volume_remain);
  if (!orderId || !typeId || price === null || price <= 0 || issued === null || volumeTotal === null || volumeRemain === null || volumeRemain > volumeTotal) return null;
  const state = !history ? 'open' : r.state === 'cancelled' ? 'cancelled' : r.state === 'expired' ? 'expired' : null;
  if (!state) return null;
  return {
    orderId, typeId, isBuy: r.is_buy_order === true, price, volumeTotal, volumeRemain, minVolume: int(r.min_volume) ?? 1,
    locationId: int(r.location_id) ?? 0, regionId: int(r.region_id) ?? 0, range: str(r.range, 20), issued, durationDays: int(r.duration) ?? 0,
    escrow: fin(r.escrow), state, isCorporation: r.is_corporation === true,
  };
});

export const readAssets = (v: unknown): Asset[] => list(v, (r) => {
  const itemId = pos(r.item_id); const typeId = pos(r.type_id); const qty = pos(r.quantity);
  if (!itemId || !typeId || !qty) return null;
  return { itemId, typeId, qty, locationId: int(r.location_id) ?? 0, locationType: str(r.location_type, 20), locationFlag: str(r.location_flag, 40), isSingleton: r.is_singleton === true, isBpc: r.is_blueprint_copy === true };
});

export function readSkills(v: unknown): { totalSp: number; unallocatedSp: number; skills: SkillRow[] } | null {
  if (!isRec(v)) return null;
  const totalSp = int(v.total_sp);
  if (totalSp === null) return null;
  return {
    totalSp, unallocatedSp: int(v.unallocated_sp) ?? 0,
    skills: list(v.skills, (r) => {
      const skillId = pos(r.skill_id); const level = int(r.trained_skill_level);
      if (!skillId || level === null) return null;
      return { skillId, level, active: int(r.active_skill_level) ?? level, sp: int(r.skillpoints_in_skill) ?? 0 };
    }),
  };
}

export function readAttributes(v: unknown): CharAttributes | null {
  if (!isRec(v)) return null;
  const k = ['charisma', 'intelligence', 'memory', 'perception', 'willpower'] as const;
  const vals = k.map((n) => int(v[n]));
  if (vals.some((x) => x === null || x < 1 || x > 60)) return null;
  return Object.fromEntries(k.map((n, i) => [n, vals[i]])) as unknown as CharAttributes;
}

export const readQueue = (v: unknown): QueueRow[] => list(v, (r) => {
  const skillId = pos(r.skill_id); const level = int(r.finished_level);
  if (!skillId || level === null) return null;
  return { skillId, level, position: int(r.queue_position) ?? 0, start: time(r.start_date), finish: time(r.finish_date) };
}).sort((a, b) => a.position - b.position);

/** Readers for what NEXORA itself saved: the same checks, on the saved shape. */
export function readCharacterData(v: unknown): CharacterData | null {
  if (!isRec(v)) return null;
  const characterId = pos(v.characterId);
  if (!characterId) return null;
  const out: CharacterData = { characterId };
  const synced = <T>(x: unknown, read: (raw: unknown) => T | null): Synced<T> | undefined => {
    if (!isRec(x) || fin(x.fetchedAt) === null) return undefined;
    const value = read(x.value);
    if (value === null) return undefined;
    return { value, fetchedAt: x.fetchedAt as number, ...(typeof x.error === 'string' ? { error: x.error.slice(0, 500) } : {}) };
  };
  const saved = <T>(read: (raw: unknown) => T[]) => (raw: unknown) => read(Array.isArray(raw) ? raw.map(toEsiShape) : raw);
  out.journal = synced(v.journal, saved(readJournal));
  out.transactions = synced(v.transactions, saved(readTransactions));
  out.orders = synced(v.orders, saved((x) => readOrders(x)));
  out.orderHistory = synced(v.orderHistory, saved((x) => readOrders(x, true)));
  out.assets = synced(v.assets, saved(readAssets));
  out.skills = synced(v.skills, (x) => (isRec(x) ? readSkills({ total_sp: x.totalSp, unallocated_sp: x.unallocatedSp, skills: Array.isArray(x.skills) ? x.skills.map(toEsiShape) : [] }) : null));
  out.queue = synced(v.queue, saved(readQueue));
  out.balance = synced(v.balance, fin);
  out.implants = synced(v.implants, (x) => (Array.isArray(x) ? x.filter((n): n is number => pos(n) !== null) : null));
  out.attributes = synced(v.attributes, readAttributes);
  out.online = synced(v.online, (x) => (typeof x === 'boolean' ? x : null));
  out.info = synced(v.info, (x) => (isRec(x) && pos(x.corporationId) && str(x.name) ? { name: str(x.name, 100), corporationId: x.corporationId as number, allianceId: pos(x.allianceId), birthday: fin(x.birthday) ?? 0, securityStatus: fin(x.securityStatus) } : null));
  const named = (x: unknown) => (isRec(x) && str(x.name) ? { name: str(x.name, 100), ticker: str(x.ticker, 10) } : null);
  out.corporation = synced(v.corporation, named);
  out.alliance = synced(v.alliance, named);
  out.location = synced(v.location, (x) => (isRec(x) && pos(x.systemId) ? { systemId: x.systemId as number, stationId: pos(x.stationId), structureId: pos(x.structureId) } : null));
  out.ship = synced(v.ship, (x) => (isRec(x) && pos(x.typeId) ? { typeId: x.typeId as number, name: str(x.name, 100) } : null));
  out.standings = synced(v.standings, (x) => list(x, (r) => (pos(r.fromId) && fin(r.standing) !== null ? { fromId: r.fromId as number, fromType: str(r.fromType, 20), standing: r.standing as number } : null)));
  out.clones = synced(v.clones, (x) => (isRec(x) ? { homeLocationId: pos(x.homeLocationId), jumpClones: int(x.jumpClones) ?? 0 } : null));
  out.assetNames = synced(v.assetNames, (x) => (isRec(x) ? Object.fromEntries(Object.entries(x).filter(([k, n]) => pos(Number(k)) && typeof n === 'string').map(([k, n]) => [k, (n as string).slice(0, 100)])) : null));
  out.blueprints = synced(v.blueprints, readBlueprints);
  out.jobs = synced(v.jobs, readJobs);
  out.colonies = synced(v.colonies, readColonies);
  out.colonyDetails = synced(v.colonyDetails, (x) => (Array.isArray(x) ? x.map((d) => readColonyDetail(d)).filter((d): d is ColonyDetail => d !== null) : null));
  if (isRec(v.places)) out.places = Object.fromEntries(Object.entries(v.places).filter(([k, n]) => pos(Number(k)) && typeof n === 'string').map(([k, n]) => [k, (n as string).slice(0, 200)]));
  for (const k of Object.keys(out) as (keyof CharacterData)[]) if (out[k] === undefined) delete out[k];
  return out;
}

/** Saved records use NEXORA field names; the ESI readers expect ESI names. */
function toEsiShape(x: unknown): unknown {
  if (!isRec(x)) return x;
  const m: Record<string, string> = {
    id: 'id', date: 'date', refType: 'ref_type', amount: 'amount', balance: 'balance', description: 'description', contextId: 'context_id', contextType: 'context_id_type', tax: 'tax',
    typeId: 'type_id', qty: 'quantity', unitPrice: 'unit_price', isBuy: 'is_buy', locationId: 'location_id', journalRefId: 'journal_ref_id', isPersonal: 'is_personal',
    orderId: 'order_id', price: 'price', volumeTotal: 'volume_total', volumeRemain: 'volume_remain', minVolume: 'min_volume', regionId: 'region_id', range: 'range', issued: 'issued', durationDays: 'duration', escrow: 'escrow', state: 'state', isCorporation: 'is_corporation',
    itemId: 'item_id', locationType: 'location_type', locationFlag: 'location_flag', isSingleton: 'is_singleton', isBpc: 'is_blueprint_copy',
    skillId: 'skill_id', level: 'trained_skill_level', active: 'active_skill_level', sp: 'skillpoints_in_skill', position: 'queue_position', start: 'start_date', finish: 'finish_date',
  };
  const out: Rec = {};
  for (const [k, val] of Object.entries(x)) out[m[k] ?? k] = val;
  // Transactions keep their id as transaction_id, queue rows their level as finished_level.
  if ('unit_price' in out) out.transaction_id = x.id;
  if ('queue_position' in out) out.finished_level = x.level;
  if ('order_id' in out && out.is_buy !== undefined) out.is_buy_order = out.is_buy;
  return out;
}
