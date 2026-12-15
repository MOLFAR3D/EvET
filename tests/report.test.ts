import { describe, expect, it } from 'vitest';
import { BRAND } from '../src/core/brand';
import { buildReport, fact, isk, reportCsv, reportJson, reportMarkdown, REPORT_SCHEMA_VERSION, type ReportInput } from '../src/core/report';

const T = Date.UTC(2026, 11, 15, 12);
const input = (extra: Partial<ReportInput> = {}): ReportInput => ({
  module: { id: 'ore', title: 'Видобуток руди' },
  character: { name: 'Fixture Pilot', id: 90000001, cloneState: 'omega', cloneSource: 'player', skillsAt: T - 60_000 },
  parameters: [fact('Корабель', 'Venture', 'user'), fact('Mining', 5, 'character'), fact('Ціна', null, 'market'), fact('Цикл', Number.NaN, 'calculated')],
  sections: [{ title: 'Результат', facts: [fact('За годину', 14100, 'calculated', 'м³')], tables: [{ title: 'Руди', columns: ['Руда', 'ISK/год'], rows: [['Veldspar', 1_000_000], ['=cmd', null]], origin: 'calculated' }], text: ['Fixture Pilot добуває в Jita.'] }],
  sources: [{ name: 'ESI', at: T - 120_000, freshness: 'fresh' }],
  warnings: ['Ціни застаріли.'], missing: ['Немає ціни для Spodumain.'],
  request: 'Перевірте розрахунок видобутку.',
  ...extra,
});

describe('analysis report', () => {
  it('carries version, schema, time, zone and the module', () => {
    const r = buildReport(input(), { now: T, timezone: 'Europe/Kyiv', anonymize: false });
    expect(r).toMatchObject({ schemaVersion: REPORT_SCHEMA_VERSION, app: { version: BRAND.version }, generatedAt: '2026-12-15T12:00:00.000Z', timezone: 'Europe/Kyiv', module: { id: 'ore' } });
    const md = reportMarkdown(r);
    for (const s of ['# NEXORA: Видобуток руди', BRAND.version, 'Europe/Kyiv', 'Fixture Pilot', 'Omega (вказав гравець', '## Завдання для ШІ', 'Перевірте розрахунок видобутку.', 'гарантованим', '## Чого бракує', 'Ціни застаріли.']) expect(md).toContain(s);
  });
  it('marks where each value comes from and never invents a missing one', () => {
    const md = reportMarkdown(buildReport(input(), { now: T, timezone: 'UTC', anonymize: false }));
    expect(md).toMatch(/\| Корабель \| Venture \| введено гравцем/);
    expect(md).toMatch(/\| Mining \| 5 \| дані персонажа з ESI/);
    expect(md).toMatch(/\| Ціна \| — \| немає даних/);
    expect(md).toMatch(/\| Цикл \| — \| немає даних/);
  });
  it('hides the character everywhere when asked', () => {
    const r = buildReport(input(), { now: T, timezone: 'UTC', anonymize: true });
    const all = reportMarkdown(r) + reportJson(r);
    expect(all).not.toContain('Fixture Pilot');
    expect(all).not.toContain('90000001');
    expect(r.character).toMatchObject({ name: 'Пілот', id: null });
    expect(reportMarkdown(r)).toContain('Пілот добуває в Jita.');
  });
  it('refuses anything that looks like a token', () => {
    const r = buildReport(input({ payload: { refreshToken: 'x' } }), { now: T, timezone: 'UTC', anonymize: false });
    expect(() => reportJson(r)).toThrow(/токен/);
    const jwt = buildReport(input({ warnings: ['eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJDSEFSQUNURVI6RVZFOjkwMDAwMDAxIn0.sig'] }), { now: T, timezone: 'UTC', anonymize: false });
    expect(() => reportMarkdown(jwt)).toThrow();
  });
  it('writes tables to CSV safely and parses back as JSON', () => {
    const r = buildReport(input(), { now: T, timezone: 'UTC', anonymize: false });
    const csv = reportCsv(r)!;
    expect(csv).toContain('Veldspar,1000000');
    expect(csv).toContain("'=cmd");
    expect(JSON.parse(reportJson(r)).sections[0].tables[0].rows[0]).toEqual(['Veldspar', 1_000_000]);
    expect(reportCsv(buildReport(input({ sections: [] }), { now: T, timezone: 'UTC', anonymize: false }))).toBeNull();
  });
  it('rounds ISK the same way everywhere', () => {
    expect([isk(1234.567), isk(12.345), isk(null), isk(Number.NaN)]).toEqual([1235, 12.35, null, null]);
  });
});
