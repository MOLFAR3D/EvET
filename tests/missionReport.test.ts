// AI exports of Mission Intelligence, on a real mission from the bundled database and an invented run.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readMissionData } from '../src/core/missions/data';
import { emptyRun, groupRuns } from '../src/core/missions/journal';
import { missionAdvice } from '../src/core/missions/prep';
import { buildReport, reportCsv, reportMarkdown } from '../src/core/report';
import { briefingReport, journalReport } from '../src/ui/reports/missions';

const db = readMissionData(JSON.parse(readFileSync('public/missions.json', 'utf8')));
const T = Date.UTC(2026, 11, 19, 12);
const m = db.byId.get('angel-extravaganza-l4')!;

describe('mission reports', () => {
  it('briefing: tactics, sources with licence and revision, limitations, an AI task', () => {
    const r = buildReport({ ...briefingReport({ mission: m, advice: missionAdvice(m), access: null, ship: null, history: null, lpRate: null }), character: null }, { now: T, timezone: 'UTC', anonymize: false });
    const md = reportMarkdown(r);
    for (const s of ['Angel Extravaganza', 'Explosive', 'Warp disruptor', 'Кишені й хвилі', 'CC BY-SA 4.0', 'ревізія', 'ESI не показує прийняті', '## Завдання для ШІ']) expect(md).toContain(s);
  });
  it('journal: LP kept out of ISK, confidence shown, tables exportable', () => {
    const run = { ...emptyRun('r1', T - 3_600_000), missionId: m.id, missionName: m.name, level: 4, outcome: 'completed' as const, completedAt: T, ship: 'Drake', reward: { value: 1_000_000, refs: [] }, lp: 500 };
    const g = groupRuns([run], (r) => r.missionName);
    const r = buildReport({ ...journalReport([run], { byMission: g, byShip: g, byLevel: g, byFaction: [] }), character: null }, { now: T, timezone: 'UTC', anonymize: false });
    const md = reportMarkdown(r);
    expect(md).toContain('LP не входять у дохід');
    expect(md).toContain('ESTIMATED');
    expect(reportCsv(r)).toMatch(/Angel Extravaganza/);
  });
});
