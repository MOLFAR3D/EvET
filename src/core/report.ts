// One shape for every analytical export: a self-contained report an AI assistant can read without NEXORA.
// Pages describe what they show; this module turns it into Markdown, JSON and CSV. Pure: time and names
// come in as parameters, nothing here calculates money.

import { BRAND } from './brand';
import { toCsv } from './exports';
import { assertNoSecrets } from './snapshot';

export const REPORT_SCHEMA = 'nexora.analysis';
export const REPORT_SCHEMA_VERSION = 1;

/**
 * Where a value comes from. The AI must see which numbers are facts from the game, which are typed by the
 * player, which are defaults NEXORA assumed and which are results of a calculation.
 */
export type Origin = 'character' | 'market' | 'static' | 'user' | 'default' | 'estimate' | 'calculated' | 'missing';

export const ORIGIN_LABELS: Record<Origin, string> = {
  character: 'дані персонажа з ESI',
  market: 'ринок ESI',
  static: 'статичні дані гри (SDE) або довідник',
  user: 'введено гравцем',
  default: 'типове значення NEXORA',
  estimate: 'оцінка',
  calculated: 'розрахунок NEXORA',
  missing: 'немає даних',
};

export type Value = string | number | boolean | null;

export interface Fact {
  label: string;
  value: Value;
  unit?: string;
  origin: Origin;
  note?: string;
}

export interface ReportTable {
  title: string;
  columns: string[];
  rows: Value[][];
  origin?: Origin;
  note?: string;
}

export interface Section {
  title: string;
  facts?: Fact[];
  tables?: ReportTable[];
  /** Plain paragraphs or bullet lines. */
  text?: string[];
}

export interface DataSource {
  name: string;
  url?: string;
  /** When the data was produced or received, ms. */
  at?: number | null;
  freshness?: 'fresh' | 'aging' | 'stale' | 'unknown';
}

export interface CharacterContext {
  name: string;
  id: number | null;
  /** Alpha, Omega or unknown, and who said so. ESI does not report the clone state. */
  cloneState: 'alpha' | 'omega' | 'unknown';
  cloneSource: 'player' | 'unknown';
  skillsAt: number | null;
}

/** What a page hands over: the exact values it shows. */
export interface ReportInput {
  module: { id: string; title: string };
  character?: CharacterContext | null;
  location?: Fact[];
  parameters?: Fact[];
  sections: Section[];
  sources: DataSource[];
  assumptions?: string[];
  warnings?: string[];
  missing?: string[];
  limitations?: string[];
  methodology?: string[];
  /** The request at the end of the Markdown report, written for this module. */
  request: string;
  /** Module data in its own typed shape, for programs and Neural Link. */
  payload?: unknown;
}

export interface Report extends ReportInput {
  schema: typeof REPORT_SCHEMA;
  schemaVersion: typeof REPORT_SCHEMA_VERSION;
  app: { name: string; version: string };
  generatedAt: string;
  timezone: string;
  anonymized: boolean;
}

/** Shared for every report: what potential numbers mean. */
export const COMMON_LIMITATIONS = [
  'Прибутки й вартості, пораховані за поточним ринком, потенційні: це не гарантований дохід. Реалізований результат з угод гаманця історичний і має власний рівень довіри (CONFIRMED, ESTIMATED або INCOMPLETE).',
  'NEXORA лише читає дані й рахує. Вона не виставляє, не змінює й не скасовує ордери та не керує грою.',
];

export interface BuildOptions {
  now: number;
  timezone: string;
  anonymize: boolean;
}

/** Replaces the character's name everywhere in the report, including free text that mentions it. */
function scrub(value: unknown, name: string): unknown {
  if (typeof value === 'string') return value.split(name).join('Пілот');
  if (Array.isArray(value)) return value.map((v) => scrub(v, name));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrub(v, name)]));
  return value;
}

export function buildReport(input: ReportInput, o: BuildOptions): Report {
  const report: Report = {
    schema: REPORT_SCHEMA, schemaVersion: REPORT_SCHEMA_VERSION, app: { name: BRAND.name, version: BRAND.version },
    generatedAt: new Date(o.now).toISOString(), timezone: o.timezone, anonymized: o.anonymize,
    ...input,
    limitations: [...(input.limitations ?? []), ...COMMON_LIMITATIONS],
  };
  const c = input.character;
  if (!o.anonymize || !c) return report;
  const out = (c.name.length >= 3 ? scrub(report, c.name) : report) as Report;
  return { ...out, character: { ...c, name: 'Пілот', id: null } };
}

// ---------- serializers

const cell = (v: Value) => (v === null ? '—' : typeof v === 'boolean' ? (v ? 'так' : 'ні') : typeof v === 'number' ? fmtNumber(v) : v);
const fmtNumber = (n: number) => (Number.isFinite(n) ? new Intl.NumberFormat('uk-UA', { maximumFractionDigits: Math.abs(n) >= 100 ? 2 : 4 }).format(n) : '—');
const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
const at = (ms: number | null | undefined) => (ms ? new Date(ms).toISOString() : 'невідомо');

function factLines(facts: Fact[]): string[] {
  return [
    '| Параметр | Значення | Джерело | Примітка |', '|---|---|---|---|',
    ...facts.map((f) => `| ${esc(f.label)} | ${esc(`${cell(f.value)}${f.unit && f.value !== null ? ` ${f.unit}` : ''}`)} | ${ORIGIN_LABELS[f.origin]} | ${esc(f.note ?? '')} |`),
  ];
}

function tableLines(t: ReportTable): string[] {
  return [
    `### ${esc(t.title)}`, '', ...(t.origin ? [`Джерело: ${ORIGIN_LABELS[t.origin]}.${t.note ? ` ${t.note}` : ''}`, ''] : t.note ? [t.note, ''] : []),
    `| ${t.columns.map(esc).join(' | ')} |`, `|${t.columns.map(() => '---').join('|')}|`,
    ...t.rows.map((r) => `| ${r.map((v) => esc(String(cell(v)))).join(' | ')} |`),
    ...(t.rows.length ? [] : ['| немає даних |']), '',
  ];
}

const list = (title: string, items: string[] | undefined) => (items?.length ? [`## ${title}`, '', ...items.map((x) => `- ${x}`), ''] : []);

export function reportMarkdown(r: Report): string {
  const c = r.character;
  const lines = [
    `# NEXORA: ${r.module.title}`, '',
    `Звіт NEXORA ${r.app.version}, схема ${r.schema} v${r.schemaVersion}. Створено ${r.generatedAt} (часовий пояс гравця ${r.timezone}).`,
    'Звіт самодостатній: усі вхідні дані, джерела, припущення й результати нижче. Позначка «Джерело» показує, що є фактом із гри, що введено гравцем, що припущено, а що пораховано.', '',
    '## Контекст', '',
    c ? `Персонаж: ${c.name}${r.anonymized ? ' (ім\'я приховано)' : ''}. Клон: ${c.cloneState === 'unknown' ? 'невідомо' : c.cloneState === 'alpha' ? 'Alpha' : 'Omega'}${c.cloneSource === 'player' ? ' (вказав гравець, ESI цього не повідомляє)' : ''}. Навички отримано: ${at(c.skillsAt)}.` : 'Персонаж не підключений: навички та інші дані персонажа не використано.',
    '',
    ...(r.location?.length ? factLines(r.location).concat('') : []),
    ...(r.parameters?.length ? ['## Параметри розрахунку', '', ...factLines(r.parameters), ''] : []),
    ...r.sections.flatMap((s) => [
      `## ${esc(s.title)}`, '',
      ...(s.text?.length ? [...s.text, ''] : []),
      ...(s.facts?.length ? [...factLines(s.facts), ''] : []),
      ...(s.tables ?? []).flatMap(tableLines),
    ]),
    '## Джерела й свіжість даних', '',
    ...(r.sources.length ? r.sources.map((s) => `- ${s.name}${s.url ? ` (${s.url})` : ''}: ${s.at ? at(s.at) : 'час невідомий'}${s.freshness && s.freshness !== 'unknown' ? `, ${FRESH[s.freshness]}` : ''}`) : ['- немає']), '',
    ...list('Попередження', r.warnings),
    ...list('Чого бракує', r.missing),
    ...list('Припущення', r.assumptions),
    ...list('Методика й формули', r.methodology),
    ...list('Обмеження', r.limitations),
    '## Завдання для ШІ', '', r.request, '',
    'Відділяйте підтверджені факти від оцінок. Не вважайте потенційний прибуток гарантованим, а реалізований результат із позначкою ESTIMATED чи INCOMPLETE точним. Якщо чогось бракує для висновку, скажіть, чого саме.', '',
  ];
  const text = lines.join('\n');
  assertNoSecrets(text);
  return text;
}

const FRESH = { fresh: 'актуальні', aging: 'з кешу', stale: 'застарілі' } as const;

export function reportJson(r: Report): string {
  const text = JSON.stringify(r, null, 2);
  assertNoSecrets(text);
  return text;
}

/** Every table of the report, one after another with its title. Null when the report has no tables. */
export function reportCsv(r: Report): string | null {
  const tables = r.sections.flatMap((s) => s.tables ?? []);
  if (!tables.length) return null;
  const text = tables.map((t) => toCsv([t.title, ...t.columns.slice(1).map(() => '')], []) + toCsv(t.columns, t.rows)).join('\r\n');
  assertNoSecrets(text);
  return text;
}

// ---------- helpers for pages

export const fact = (label: string, value: Value | undefined, origin: Origin, unit?: string, note?: string): Fact =>
  value === undefined || (typeof value === 'number' && !Number.isFinite(value))
    ? { label, value: null, origin: 'missing', ...(note ? { note } : {}) }
    : { label, value, origin: value === null ? 'missing' : origin, ...(unit ? { unit } : {}), ...(note ? { note } : {}) };

/** Rounds for a report: whole ISK above 1 000, cents below. */
export const isk = (n: number | null | undefined): number | null => (n === null || n === undefined || !Number.isFinite(n) ? null : Math.abs(n) >= 1000 ? Math.round(n) : Math.round(n * 100) / 100);
export const num = (n: number | null | undefined, d = 2): number | null => (n === null || n === undefined || !Number.isFinite(n) ? null : Math.round(n * 10 ** d) / 10 ** d);
