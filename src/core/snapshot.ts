// The file NEXORA hands to the Neural Link server. It holds only what the player chose to share
// and never a token: the server cannot act as the character, only read this file and public data.
//
// Version 2 keeps every field of version 1 and adds a `readable` block per character (skill and item
// names beside their ids, the clone report, the fleet), the trading budget with the capital breakdown,
// trading experiments, the Omega end date, provenance and known limitations. Version 1 files still read.

import { readJournal, readOperations } from './backup';
import type { CapitalBreakdown, BudgetResult } from './capital';
import { BRAND } from './brand';
import { readCharacterData, type Account, type CharacterData, type CloneState } from './capsuleer';
import { analyzeQueue, analyzeSkills, cloneOverview, STATUS_LABELS } from './clone';
import { fleetJson, ownedDependents, reconstructFleet, refitSuggestions, shipReadiness } from './fleet';
import type { Experiment } from './journal';
import { EMPTY_NOTES, readLedgerNotes, type LedgerNotes } from './ledger';
import { readGoal, type OmegaGoal } from './omega';
import type { Operation } from './operations';
import { readImports, type ImportBatch } from './missions/importer';
import { readRuns, type MissionRun } from './missions/journal';
import type { PilotData } from './pilotData';
import type { CostMethod } from './reconcile';
import { sanitizeSettings, type Settings } from './settings';

export const SNAPSHOT_FORMAT = 'nexora-snapshot';
export const SNAPSHOT_VERSION = 2;
export const SNAPSHOT_VERSIONS: readonly number[] = [1, 2];

export type ShareCategory = 'profile' | 'skills' | 'location' | 'wallet' | 'orders' | 'assets' | 'fleet' | 'capital' | 'operations' | 'experiments' | 'omega' | 'missions';

export const SHARE_LABELS: Record<ShareCategory, string> = {
  profile: 'Профіль: ім\'я, корпорація, альянс, стан клону',
  skills: 'Навички, черга навчання, атрибути й перехід на Alpha',
  location: 'Поточне місце й корабель',
  wallet: 'Гаманець: баланс, журнал, угоди',
  orders: 'Ринкові ордери',
  assets: 'Майно з назвами предметів',
  fleet: 'Флот: кораблі, фіти, готовність, заміни для Alpha',
  capital: 'Торговий бюджет і розбивка капіталу',
  operations: 'Журнал операцій',
  experiments: 'Торгові експерименти',
  omega: 'Ціль Omega й дата кінця Omega',
  missions: 'Журнал місій і дані корпорації про місії',
};

export type SnapshotProfile = 'full' | 'advisor' | 'fleet' | 'economic';
export const PROFILE_LABELS: Record<SnapshotProfile, string> = {
  full: 'Повний',
  advisor: 'Для ШІ-порадника',
  fleet: 'Флот',
  economic: 'Економіка',
};
export const PROFILE_HINTS: Record<SnapshotProfile, string> = {
  full: 'Усе, чим можна поділитися.',
  advisor: 'Зведення для ШІ: навички, флот, фінанси, операції. Без сирого списку майна й поточного місця.',
  fleet: 'Кораблі, фіти, сумісність з Alpha і заміни.',
  economic: 'Гаманець, майно, ордери, бюджет, операції й експерименти, Omega.',
};
export const PROFILE_CATEGORIES: Record<SnapshotProfile, ShareCategory[]> = {
  full: Object.keys(SHARE_LABELS) as ShareCategory[],
  advisor: ['profile', 'skills', 'wallet', 'orders', 'fleet', 'capital', 'operations', 'experiments', 'omega', 'missions'],
  fleet: ['profile', 'skills', 'fleet'],
  economic: ['profile', 'wallet', 'orders', 'assets', 'capital', 'operations', 'experiments', 'omega'],
};

export interface ReadableSkill {
  skillId: number;
  name: string | null;
  localizedName: string | null;
  trainedLevel: number;
  activeLevel: number;
  skillPoints: number;
  alphaMaxLevel: number | null;
  alphaCompatibility: string;
}
export interface ReadableAsset {
  itemId: number;
  typeId: number;
  typeName: string | null;
  localizedName: string | null;
  category: string | null;
  group: string | null;
  quantity: number;
  /** Item id of the container or ship it sits in; null at a station or structure. */
  parentItemId: number | null;
  locationFlag: string;
  /** 0 when places are hidden. */
  locationId: number;
  assembled: boolean;
  blueprintCopy: boolean;
}

export interface SnapshotCharacter {
  characterId: number;
  name: string;
  cloneState: CloneState;
  data: CharacterData;
  /** Version 2: names and NEXORA's own analysis. Absent in version 1 files. */
  readable?: {
    skills?: ReadableSkill[];
    clone?: unknown;
    queue?: unknown;
    assets?: ReadableAsset[];
    fleet?: unknown[];
  };
}

export interface SnapshotCapital {
  budget: BudgetResult;
  breakdown: CapitalBreakdown | null;
}

export interface Snapshot {
  format: typeof SNAPSHOT_FORMAT;
  version: number;
  app: string;
  exportedAt: string;
  profile: SnapshotProfile | 'custom';
  categories: ShareCategory[];
  /** True when station, structure and system names and ids were removed. */
  placesHidden: boolean;
  settings: Settings;
  costMethod: CostMethod;
  characters: SnapshotCharacter[];
  operations: Operation[];
  experiments: Experiment[];
  /** Mission runs and corporation observations. Absent in files before 1.1.0: read as empty. */
  missions: { runs: MissionRun[]; imports: ImportBatch[] };
  omega: OmegaGoal | null;
  /** End of Omega typed by the player. ESI does not report it. */
  omegaUntil: number | null;
  capital: SnapshotCapital | null;
  /** Activities and dispositions the player confirmed (with the wallet). Version 2 from 0.8.0-beta.2. */
  ledgerNotes: LedgerNotes;
  provenance: { staticData: string | null; localizedLanguage: 'ru'; notes: string[] };
  limitations: string[];
}

export interface SnapshotInput {
  accounts: readonly Account[];
  characters: Record<string, CharacterData>;
  settings: Settings;
  costMethod: CostMethod;
  operations: readonly Operation[];
  experiments?: readonly Experiment[];
  missions?: { runs: readonly MissionRun[]; imports: readonly ImportBatch[] };
  omega: OmegaGoal;
  omegaUntil?: number | null;
  /** Budget and breakdown of the active character, as the app shows them. */
  capital?: SnapshotCapital | null;
  ledgerNotes?: LedgerNotes;
  /** Static data and names for the readable block. Without it the file has ids only. */
  pilot?: { data: PilotData; nameOf: (id: number) => string | null; ruOf: (id: number) => string | null } | null;
}

const FIELDS: Record<'profile' | 'skills' | 'location' | 'wallet' | 'orders' | 'assets', (keyof CharacterData)[]> = {
  profile: ['info', 'corporation', 'alliance', 'standings', 'clones'],
  skills: ['skills', 'queue', 'implants', 'attributes'],
  location: ['location', 'ship', 'online'],
  wallet: ['balance', 'journal', 'transactions'],
  orders: ['orders', 'orderHistory'],
  assets: ['assets', 'assetNames'],
};

export const LIMITATIONS = [
  'ESI не повідомляє ні PLEX у сховищі (PLEX Vault), ні дату кінця Omega: ці значення вводить гравець.',
  'Стан клону Alpha/Omega ESI прямо не дає: його вказує гравець; активні рівні навичок лише ознака.',
  'Журнал гаманця й угоди ESI зберігає обмежений час: старіші купівлі невідомі, тож частина продажів може не мати собівартості.',
  'Ресурси фіту рахуються за модифікаторами SDE; бонуси корпусу, що ростуть із навичкою корабля, і стан online/offline модулів не враховано.',
  'Прибуток із ринкових оцінок потенційний; реалізований прибуток рахується лише з угод, де відома ціна купівлі.',
];

/** Ids that name a place: stations, structures, systems. */
const placeLike = (id: number) => id >= 30_000_000 && id < 33_000_000 || id >= 60_000_000 && id < 64_000_000 || id > 1e12;

export function buildSnapshot(x: SnapshotInput, categories: readonly ShareCategory[], hidePlaces: boolean, now: number, profile: SnapshotProfile | 'custom' = 'custom'): Snapshot {
  const share = new Set(categories);
  const pilot = x.pilot ?? null;
  const characters = x.accounts.map((a): SnapshotCharacter => {
    const full = x.characters[a.characterId] ?? { characterId: a.characterId };
    const data: CharacterData = { characterId: a.characterId };
    for (const [cat, keys] of Object.entries(FIELDS) as [ShareCategory, (keyof CharacterData)[]][]) {
      if (!share.has(cat)) continue;
      for (const k of keys) if (full[k] !== undefined) (data as unknown as Record<string, unknown>)[k] = full[k];
    }
    if (full.places) data.places = full.places;
    const out: SnapshotCharacter = { characterId: a.characterId, name: a.name, cloneState: share.has('profile') ? a.cloneState : 'unknown', data: hidePlaces ? hide(data) : data };
    if (pilot) out.readable = readable(full, pilot, share, hidePlaces, x.omegaUntil ?? null, now);
    return out;
  });
  const notes = [
    'Значення з ESI мають fetchedAt (мс від 1970 UTC) біля кожного розділу.',
    'Назви предметів англійською, як у грі; localizedName — російська назва з SDE, якщо вона інша.',
  ];
  if (!pilot) notes.push('Статичні дані навичок і кораблів не завантажено: читабельного блоку немає, лише id.');
  return {
    format: SNAPSHOT_FORMAT, version: SNAPSHOT_VERSION, app: BRAND.version, exportedAt: new Date(now).toISOString(), profile,
    categories: [...share].sort(), placesHidden: hidePlaces, settings: x.settings, costMethod: x.costMethod,
    characters,
    operations: share.has('operations') ? x.operations.map((o) => (hidePlaces ? { ...o, location: '' } : o)) : [],
    experiments: share.has('experiments') ? [...(x.experiments ?? [])] : [],
    missions: share.has('missions') ? { runs: [...(x.missions?.runs ?? [])], imports: [...(x.missions?.imports ?? [])] } : { runs: [], imports: [] },
    omega: share.has('omega') ? x.omega : null,
    omegaUntil: share.has('omega') ? x.omegaUntil ?? null : null,
    capital: share.has('capital') ? x.capital ?? null : null,
    ledgerNotes: share.has('wallet') ? x.ledgerNotes ?? EMPTY_NOTES : EMPTY_NOTES,
    provenance: { staticData: pilot ? `${pilot.data.sdeBuild}; Alpha: ${pilot.data.alphaSource}` : null, localizedLanguage: 'ru', notes },
    limitations: LIMITATIONS,
  };
}

function readable(full: CharacterData, p: NonNullable<SnapshotInput['pilot']>, share: Set<ShareCategory>, hidePlaces: boolean, omegaUntil: number | null, now: number): SnapshotCharacter['readable'] {
  const d = p.data;
  const out: NonNullable<SnapshotCharacter['readable']> = {};
  const name = (id: number) => p.nameOf(id);
  const fleet = share.has('fleet') || share.has('skills') ? reconstructFleet(full.assets?.value ?? [], d, (id) => name(id) ?? `Type ${id}`, full.assetNames?.value) : [];
  const skillRows = full.skills?.value.skills ?? [];
  if (share.has('skills') && full.skills) {
    out.skills = skillRows.map((s): ReadableSkill => {
      const info = d.skills.get(s.skillId);
      const a = analyzeSkills([s], d)[0]!;
      return { skillId: s.skillId, name: info?.name ?? null, localizedName: info?.ru ?? null, trainedLevel: s.level, activeLevel: s.active, skillPoints: s.sp, alphaMaxLevel: info?.alphaMax ?? null, alphaCompatibility: STATUS_LABELS[a.status] };
    });
    const rows = analyzeSkills(skillRows, d, ownedDependents(fleet, d));
    out.clone = {
      overview: cloneOverview(rows, full.skills.value.totalSp, full.skills.value.unallocatedSp),
      affectedOnAlpha: rows.filter((r) => r.status !== 'full').map((r) => ({ skillId: r.id, name: r.name, trained: r.trained, active: r.active, alphaMax: r.alphaMax, afterAlpha: r.afterAlpha, status: STATUS_LABELS[r.status], affects: r.affects })),
      fetchedAt: full.skills.fetchedAt,
    };
    if (full.queue) out.queue = { ...analyzeQueue(full.queue.value, skillRows, d, omegaUntil, now), fetchedAt: full.queue.fetchedAt };
  }
  if (share.has('assets') && full.assets) {
    const ids = new Set(full.assets.value.map((a) => a.itemId));
    out.assets = full.assets.value.map((a): ReadableAsset => {
      const g = d.typeGroup.get(a.typeId);
      const group = g === undefined ? undefined : d.groups.get(g);
      const parent = ids.has(a.locationId) ? a.locationId : null;
      return {
        itemId: a.itemId, typeId: a.typeId, typeName: name(a.typeId), localizedName: p.ruOf(a.typeId), category: group ? d.categories.get(group.category) ?? null : null, group: group?.name ?? null,
        quantity: a.qty, parentItemId: parent, locationFlag: a.locationFlag, locationId: hidePlaces && parent === null ? 0 : a.locationId, assembled: a.isSingleton, blueprintCopy: a.isBpc,
      };
    });
  }
  if (share.has('fleet') && full.assets) {
    const implants = full.implants?.value ?? [];
    out.fleet = fleet.map((f) => {
      const rs = (['current', 'alpha', 'omega'] as const).map((sc) => shipReadiness(f, skillRows, d, sc, implants));
      return fleetJson(f, rs, refitSuggestions(f, skillRows, d, (id) => name(id) ?? `Type ${id}`, () => null, 3, implants), hidePlaces);
    });
  }
  return out;
}

/** Removes every place: names, ids of stations, structures and systems, the current location. */
function hide(d: CharacterData): CharacterData {
  const out: CharacterData = { ...d };
  delete out.location;
  delete out.places;
  const s = <T>(v: { value: T; fetchedAt: number } | undefined, f: (x: T) => T) => (v ? { ...v, value: f(v.value) } : undefined);
  if (out.orders) out.orders = s(out.orders, (l) => l.map((o) => ({ ...o, locationId: 0 })));
  if (out.orderHistory) out.orderHistory = s(out.orderHistory, (l) => l.map((o) => ({ ...o, locationId: 0 })));
  if (out.transactions) out.transactions = s(out.transactions, (l) => l.map((t) => ({ ...t, locationId: 0 })));
  if (out.journal) out.journal = s(out.journal, (l) => l.map((e) => (e.contextId !== null && placeLike(e.contextId) ? { ...e, contextId: null, contextType: null, description: '' } : { ...e, description: '' })));
  if (out.assets) out.assets = s(out.assets, (l) => l.map((a) => (a.locationType === 'item' ? a : { ...a, locationId: 0, locationType: 'hidden' })));
  if (out.clones) out.clones = s(out.clones, (c) => ({ ...c, homeLocationId: null }));
  return out;
}

/** What a snapshot would hold, for the preview before saving. */
export function previewSnapshot(s: Snapshot): { label: string; count: number | null }[] {
  const sum = (f: (c: SnapshotCharacter) => number) => s.characters.reduce((n, c) => n + f(c), 0);
  const rows: { label: string; count: number | null }[] = [{ label: 'Персонажів', count: s.characters.length }];
  const has = (c: ShareCategory) => s.categories.includes(c);
  if (has('skills')) rows.push({ label: 'Навичок з назвами', count: sum((c) => c.readable?.skills?.length ?? 0) });
  if (has('wallet')) rows.push({ label: 'Записів журналу гаманця', count: sum((c) => c.data.journal?.value.length ?? 0) }, { label: 'Ринкових угод', count: sum((c) => c.data.transactions?.value.length ?? 0) });
  if (has('orders')) rows.push({ label: 'Ордерів (відкриті й історія)', count: sum((c) => (c.data.orders?.value.length ?? 0) + (c.data.orderHistory?.value.length ?? 0)) });
  if (has('assets')) rows.push({ label: 'Предметів майна', count: sum((c) => c.data.assets?.value.length ?? 0) });
  if (has('fleet')) rows.push({ label: 'Кораблів', count: sum((c) => c.readable?.fleet?.length ?? 0) });
  if (has('operations')) rows.push({ label: 'Операцій', count: s.operations.length });
  if (has('experiments')) rows.push({ label: 'Торгових експериментів', count: s.experiments.length });
  if (has('missions')) rows.push({ label: 'Запусків місій', count: s.missions.runs.length }, { label: 'Імпортів корпорації', count: s.missions.imports.length });
  if (has('capital')) rows.push({ label: 'Торговий бюджет', count: s.capital ? 1 : 0 });
  if (has('omega')) rows.push({ label: 'Ціль Omega', count: s.omega ? 1 : 0 });
  if (has('location')) rows.push({ label: 'Поточне місце', count: s.placesHidden ? 0 : sum((c) => (c.data.location ? 1 : 0)) });
  return rows;
}

/** Reads a snapshot file, version 1 or 2. Anything that does not check out is dropped; tokens are never accepted. */
export function readSnapshot(v: unknown): Snapshot {
  if (!v || typeof v !== 'object') throw new Error('Знімок не є об\'єктом JSON.');
  const r = v as Record<string, unknown>;
  if (r.format !== SNAPSHOT_FORMAT) throw new Error('Це не знімок NEXORA.');
  if (typeof r.version !== 'number' || !SNAPSHOT_VERSIONS.includes(r.version)) throw new Error(`Версія знімка ${String(r.version)} не підтримується.`);
  const cats = Array.isArray(r.categories) ? r.categories.filter((c): c is ShareCategory => typeof c === 'string' && Object.hasOwn(SHARE_LABELS, c)) : [];
  const characters = (Array.isArray(r.characters) ? r.characters : []).flatMap((c): SnapshotCharacter[] => {
    if (!c || typeof c !== 'object') return [];
    const x = c as Record<string, unknown>;
    const data = readCharacterData(x.data);
    if (!data || typeof x.name !== 'string' || data.characterId !== x.characterId) return [];
    const out: SnapshotCharacter = { characterId: data.characterId, name: x.name.slice(0, 100), cloneState: x.cloneState === 'alpha' || x.cloneState === 'omega' ? x.cloneState : 'unknown', data };
    // The readable block is NEXORA's own output; the server recomputes it from `data`, so it is kept as is.
    if (x.readable && typeof x.readable === 'object') out.readable = x.readable as SnapshotCharacter['readable'];
    return [out];
  });
  const profile = typeof r.profile === 'string' && Object.hasOwn(PROFILE_LABELS, r.profile) ? (r.profile as SnapshotProfile) : 'custom';
  const until = r.omegaUntil;
  return {
    format: SNAPSHOT_FORMAT, version: r.version, app: typeof r.app === 'string' ? r.app.slice(0, 40) : '?',
    exportedAt: typeof r.exportedAt === 'string' && Number.isFinite(Date.parse(r.exportedAt)) ? r.exportedAt : new Date(0).toISOString(), profile,
    categories: cats, placesHidden: r.placesHidden === true, settings: sanitizeSettings(r.settings), costMethod: r.costMethod === 'wac' ? 'wac' : 'fifo',
    characters, operations: cats.includes('operations') ? readOperations(r.operations) : [],
    experiments: cats.includes('experiments') ? readJournal(r.experiments) : [],
    missions: cats.includes('missions') && r.missions && typeof r.missions === 'object' ? { runs: readRuns((r.missions as Record<string, unknown>).runs), imports: readImports((r.missions as Record<string, unknown>).imports) } : { runs: [], imports: [] },
    omega: cats.includes('omega') && r.omega ? readGoal(r.omega) : null,
    omegaUntil: cats.includes('omega') && typeof until === 'number' && Number.isFinite(until) && until > 0 ? until : null,
    capital: cats.includes('capital') && r.capital && typeof r.capital === 'object' ? (r.capital as SnapshotCapital) : null,
    ledgerNotes: cats.includes('wallet') ? readLedgerNotes(r.ledgerNotes) : EMPTY_NOTES,
    provenance: { staticData: null, localizedLanguage: 'ru', notes: [], ...(r.provenance && typeof r.provenance === 'object' ? r.provenance as object : {}) } as Snapshot['provenance'],
    limitations: Array.isArray(r.limitations) ? r.limitations.filter((s): s is string => typeof s === 'string').slice(0, 20) : LIMITATIONS,
  };
}

/** Text that must never appear in a snapshot. Checked before the file is written. */
export function assertNoSecrets(text: string): void {
  if (/accessToken|refreshToken|access_token|refresh_token|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/.test(text)) throw new Error('Знімок містить щось схоже на токен. Запис скасовано.');
}
