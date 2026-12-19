// Corporation mission data: CSV, JSON or a spreadsheet saved as CSV. Rows are observations of a
// corporation, kept apart from the canonical mission database and shown as such. Each import is one
// batch with its source, so it can be removed whole (rollback). Nothing is merged into the database.

import { DAMAGE_TYPES, missionId, type DamageType, type Ewar, type Mission } from './model';

export type ImportField = 'name' | 'level' | 'variant' | 'enemies' | 'damageDealt' | 'damageToDeal' | 'ewar' | 'notes' | 'ship' | 'iskPerHour' | 'minutes';
export const FIELD_LABELS: Record<ImportField, string> = {
  name: 'Назва місії', level: 'Рівень', variant: 'Варіант (фракція)', enemies: 'Ворог', damageDealt: 'Шкода NPC', damageToDeal: 'Шкода по NPC',
  ewar: 'EWAR', notes: 'Нотатки', ship: 'Корабель', iskPerHour: 'ISK/год', minutes: 'Хвилин',
};
export const IMPORT_FIELDS = Object.keys(FIELD_LABELS) as ImportField[];

/** Splits CSV text (comma, semicolon or tab, quotes allowed) into rows. */
export function parseCsv(text: string): string[][] {
  const first = text.split(/\r?\n/, 1)[0] ?? '';
  const sep = [',', ';', '\t'].map((s) => [s, first.split(s).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch;
      continue;
    }
    if (ch === '"' && !cell) quoted = true;
    else if (ch === sep) { row.push(cell.trim()); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell.trim()); cell = '';
      if (row.some(Boolean)) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

/** Table from a JSON file: an array of objects (keys become columns) or an array of arrays. */
export function parseJsonTable(text: string): string[][] {
  const v: unknown = JSON.parse(text);
  const arr = Array.isArray(v) ? v : v && typeof v === 'object' && Array.isArray((v as Record<string, unknown>).missions) ? (v as Record<string, unknown[]>).missions! : null;
  if (!arr) throw new Error('Очікується масив записів.');
  const cell = (x: unknown) => (x === null || x === undefined ? '' : Array.isArray(x) ? x.join(', ') : typeof x === 'object' ? JSON.stringify(x) : String(x));
  if (arr.every(Array.isArray)) return (arr as unknown[][]).map((r) => r.map(cell));
  const keys = [...new Set(arr.flatMap((r) => (r && typeof r === 'object' ? Object.keys(r) : [])))];
  return [keys, ...arr.map((r) => keys.map((k) => cell((r as Record<string, unknown>)?.[k])))];
}

const GUESS: [ImportField, RegExp][] = [
  ['name', /^(mission|місія|назва|name|миссия)/i], ['level', /^(level|lvl|рівень|уровень)/i], ['variant', /^(variant|faction|фракц|варіант)/i],
  ['enemies', /^(enemy|enemies|ворог|враг|npc)/i], ['damageDealt', /(dealt|incoming|resist|тримати|отриму|получ|опір)/i],
  ['damageToDeal', /(to ?deal|outgoing|бити|наносить|завдавати)/i], ['ewar', /(ewar|ew\b|scram|web)/i], ['notes', /(note|нотат|примітк|comment|коментар)/i],
  ['ship', /(ship|корабел|корабль)/i], ['iskPerHour', /(isk.?\/?.?h|isk.?per|isk.?год)/i], ['minutes', /(minute|хв|мин|time|час)/i],
];
/** Column → field, guessed from the header row. The player can change every choice. */
export function guessMapping(header: readonly string[]): (ImportField | null)[] {
  const used = new Set<ImportField>();
  return header.map((h) => {
    const f = GUESS.find(([k, re]) => !used.has(k) && re.test(h.trim()))?.[0] ?? null;
    if (f) used.add(f);
    return f;
  });
}

const DMG_WORDS: [RegExp, DamageType][] = [[/\bem\b/i, 'em'], [/therm|\bth\b|терм/i, 'thermal'], [/kin|\bki\b|кін|кин/i, 'kinetic'], [/expl|\bex\b|вибух|взрыв/i, 'explosive']];
export function parseDamage(s: string): DamageType[] | null {
  const found = s.split(/[,/;+ ]+/).flatMap((w) => DMG_WORDS.filter(([re]) => re.test(w)).map(([, d]) => d));
  if (/omni|all|усі|все/i.test(s)) return [...DAMAGE_TYPES];
  return found.length ? [...new Set(found)] : null;
}
const EWAR_WORDS: [RegExp, Ewar][] = [[/scram/i, 'scram'], [/disrupt|point/i, 'disrupt'], [/web/i, 'web'], [/jam|ecm/i, 'ecm'], [/damp/i, 'damp'], [/paint|\btp\b/i, 'paint'], [/neut|nos/i, 'neut'], [/track/i, 'tracking'], [/guid/i, 'guidance']];
const parseEwar = (s: string): Ewar[] => [...new Set(EWAR_WORDS.filter(([re]) => re.test(s)).map(([, e]) => e))];

export interface Observation {
  /** Row in the source file, from 1 (the header is row 0). */
  row: number;
  name: string;
  level: number | null;
  variant: string | null;
  /** Mission in the database this row was matched to, or null. */
  missionId: string | null;
  enemies: string[];
  damageDealt: DamageType[] | null;
  damageToDeal: DamageType[] | null;
  ewar: Ewar[] | null;
  notes: string;
  ship: string;
  iskPerHour: number | null;
  minutes: number | null;
}

export type RowProblem = { row: number; level: 'error' | 'warn'; text: string };

export interface ImportPreview {
  observations: Observation[];
  problems: RowProblem[];
  duplicates: number;
  /** Rows whose damage or EWAR differ from the database: shown side by side, never overwritten. */
  conflicts: { row: number; missionId: string; field: string; corp: string; database: string }[];
}

const num = (s: string): number | null => {
  const n = Number(s.replace(/\s/g, '').replace(',', '.').replace(/[^\d.-]/g, ''));
  return s.trim() && Number.isFinite(n) && n >= 0 ? n : null;
};

/** Builds the preview: validation, matching to the database, duplicates and conflicts. */
export function previewImport(table: readonly string[][], mapping: readonly (ImportField | null)[], db: readonly Mission[]): ImportPreview {
  const col = (f: ImportField) => mapping.indexOf(f);
  const get = (r: readonly string[], f: ImportField) => (col(f) >= 0 ? r[col(f)] ?? '' : '');
  const byKey = new Map<string, Mission>();
  for (const m of db) {
    const k = missionId(m.name, m.level, m.variant);
    if (!byKey.has(k)) byKey.set(k, m);
    const loose = missionId(m.name, m.level, null);
    if (!byKey.has(loose)) byKey.set(loose, m);
  }
  const problems: RowProblem[] = [];
  const observations: Observation[] = [];
  const seen = new Set<string>();
  let duplicates = 0;
  if (col('name') < 0) return { observations, problems: [{ row: 0, level: 'error', text: 'Оберіть колонку з назвою місії.' }], duplicates, conflicts: [] };
  table.slice(1).forEach((r, i) => {
    const row = i + 1;
    const name = get(r, 'name').trim();
    if (!name) { problems.push({ row, level: 'error', text: 'Порожня назва: рядок пропущено.' }); return; }
    const lvRaw = get(r, 'level').trim();
    const level = lvRaw ? Number(/\d/.exec(lvRaw)?.[0]) : null;
    if (lvRaw && !(level! >= 1 && level! <= 5)) problems.push({ row, level: 'warn', text: `Рівень «${lvRaw}» не розпізнано.` });
    const variant = get(r, 'variant').trim() || null;
    const lv = level !== null && level >= 1 && level <= 5 ? level : null;
    const key = missionId(name, lv, variant);
    if (seen.has(key)) { duplicates++; problems.push({ row, level: 'warn', text: 'Повтор місії в цьому файлі: рядок пропущено.' }); return; }
    seen.add(key);
    const m = byKey.get(key) ?? byKey.get(missionId(name, lv, null)) ?? null;
    if (!m) problems.push({ row, level: 'warn', text: `«${name}» не знайдено в базі: збережеться як окреме спостереження.` });
    const dd = get(r, 'damageDealt'), dt = get(r, 'damageToDeal'), ew = get(r, 'ewar');
    observations.push({
      row, name, level: lv, variant, missionId: m?.id ?? null,
      enemies: get(r, 'enemies').split(/\s*[,;/]\s*/).filter(Boolean).slice(0, 8),
      damageDealt: dd ? parseDamage(dd) : null, damageToDeal: dt ? parseDamage(dt) : null, ewar: ew ? parseEwar(ew) : null,
      notes: get(r, 'notes').slice(0, 2000), ship: get(r, 'ship').slice(0, 120), iskPerHour: num(get(r, 'iskPerHour')), minutes: num(get(r, 'minutes')),
    });
  });
  const conflicts: ImportPreview['conflicts'] = [];
  const same = (a: readonly string[] | null, b: readonly string[] | null) => !a || !b || [...a].sort().join() === [...b].sort().join();
  for (const o of observations) {
    const m = o.missionId ? db.find((x) => x.id === o.missionId) : undefined;
    if (!m) continue;
    if (!same(o.damageDealt, m.damageDealt)) conflicts.push({ row: o.row, missionId: m.id, field: 'Шкода NPC', corp: o.damageDealt!.join(', '), database: m.damageDealt!.join(', ') });
    if (!same(o.damageToDeal, m.damageToDeal)) conflicts.push({ row: o.row, missionId: m.id, field: 'Шкода по NPC', corp: o.damageToDeal!.join(', '), database: m.damageToDeal!.join(', ') });
  }
  return { observations, problems, duplicates, conflicts };
}

export interface ImportBatch {
  id: string;
  /** Who the data comes from, as the player names it: "GG.UA", a file name. */
  source: string;
  file: string;
  importedAt: number;
  observations: Observation[];
}

/** Reads saved imports; broken batches are dropped. */
export function readImports(v: unknown): ImportBatch[] {
  if (!Array.isArray(v)) return [];
  const out: ImportBatch[] = [];
  for (const b of v) {
    if (!b || typeof b !== 'object') continue;
    const o = b as Record<string, unknown>;
    if (typeof o.id !== 'string' || typeof o.source !== 'string' || typeof o.importedAt !== 'number' || !Array.isArray(o.observations)) continue;
    const obs = o.observations.filter((x): x is Observation => !!x && typeof x === 'object' && typeof (x as Observation).name === 'string' && typeof (x as Observation).row === 'number').slice(0, 5000);
    out.push({ id: o.id, source: o.source.slice(0, 120), file: typeof o.file === 'string' ? o.file.slice(0, 200) : '', importedAt: o.importedAt, observations: obs });
  }
  return out;
}

/** Observations of every import for one mission, newest import first. */
export const observationsFor = (imports: readonly ImportBatch[], id: string) =>
  [...imports].sort((a, b) => b.importedAt - a.importedAt).flatMap((b) => b.observations.filter((o) => o.missionId === id).map((o) => ({ ...o, source: b.source, importedAt: b.importedAt })));
