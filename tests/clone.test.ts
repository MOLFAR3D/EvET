// The character below is made up for the tests and never shipped. Skill, ship and item data come from
// the real public/capsuleer.json, so the tests also catch a broken rebuild of the static data.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { CharAttributes, QueueRow, SkillRow } from '../src/core/capsuleer';
import { analyzeQueue, analyzeSkills, cloneOverview, planSp, presetTargets, PLAN_PRESETS, readPlans, requiredLevels, skillStatus, spForLevel, spPerMinute } from '../src/core/clone';
import { readPilotData } from '../src/core/pilotData';

const d = readPilotData(JSON.parse(readFileSync('public/capsuleer.json', 'utf8')));

// Skill ids from the SDE.
const SCIENCE = 3402, SURVEY = 3551, ARCHAEOLOGY = 13278, HACKING = 21718, ASTROMETRICS = 3412;
const MINING = 3386, ASTROGEOLOGY = 3410, MINING_BARGE = 17940, MINING_FRIGATE = 32918, SPACESHIP = 3327;
// Type ids from the SDE.
const VENTURE = 32880, RETRIEVER = 17478, RELIC_I = 22177;
const NAMES: Record<number, string> = { [VENTURE]: 'Venture', [RETRIEVER]: 'Retriever', [RELIC_I]: 'Relic Analyzer I' };
const nameOf = (id: number) => NAMES[id] ?? `Type ${id}`;

const row = (skillId: number, level: number, active = level, sp?: number): SkillRow => ({ skillId, level, active, sp: sp ?? spForLevel(d.skills.get(skillId)!.rank, level) });
const ATTRS: CharAttributes = { charisma: 19, intelligence: 20, memory: 20, perception: 20, willpower: 20 };
const T0 = Date.UTC(2026, 11, 15);
const H = 3_600_000;

describe('static data the advisor relies on', () => {
  it('carries the skills, ships and Alpha limits used below', () => {
    expect(d.skills.size).toBeGreaterThan(400);
    expect(d.skills.get(ARCHAEOLOGY)).toMatchObject({ name: 'Archaeology', rank: 3, alphaMax: 3 });
    expect(d.skills.get(MINING_BARGE)?.alphaMax).toBe(0);
    expect(d.ships.get(VENTURE)?.reqs).toEqual([[MINING_FRIGATE, 1]]);
  });
});

describe('skill points and training speed', () => {
  it('follows 250 × rank × √32^(level−1)', () => {
    expect(spForLevel(1, 0)).toBe(0);
    expect(spForLevel(1, 1)).toBe(250);
    expect(spForLevel(1, 2)).toBe(1415);
    expect(spForLevel(1, 3)).toBe(8000);
    expect(spForLevel(1, 4)).toBe(45255);
    expect(spForLevel(1, 5)).toBe(256000);
    expect(spForLevel(3, 3)).toBe(24000);
    expect(spForLevel(3, 5)).toBe(768000);
  });
  it('trains at primary + secondary / 2, Alpha at half speed', () => {
    const info = d.skills.get(ARCHAEOLOGY)!;
    expect(spPerMinute(info, ATTRS, false)).toBe(30);
    expect(spPerMinute(info, ATTRS, true)).toBe(15);
    expect(spPerMinute({ primary: null, secondary: 'memory' }, ATTRS, false)).toBeNull();
  });
});

describe('skill status on Alpha', () => {
  it('tells full, partial, Omega-only and unknown apart', () => {
    expect(skillStatus(3, d.skills.get(ARCHAEOLOGY))).toBe('full');
    expect(skillStatus(4, d.skills.get(ARCHAEOLOGY))).toBe('partial');
    expect(skillStatus(1, d.skills.get(MINING_BARGE))).toBe('omega');
    expect(skillStatus(1, undefined)).toBe('unknown');
  });

  it('keeps trained levels and counts only the Alpha part of the skill points', () => {
    const owned = new Map([[ARCHAEOLOGY, ['Relic Analyzer II (Heron)']]]);
    const rows = analyzeSkills([row(ARCHAEOLOGY, 4), row(MINING_BARGE, 2), row(SCIENCE, 4), row(999_999_999, 1, 1, 250)], d, owned);
    const arch = rows.find((r) => r.id === ARCHAEOLOGY)!;
    expect(arch).toMatchObject({ trained: 4, afterAlpha: 3, lost: 1, status: 'partial', alphaSp: 24000, affects: ['Relic Analyzer II (Heron)'], inactiveNow: false });
    expect(arch.sp).toBe(spForLevel(3, 4));
    expect(rows.find((r) => r.id === MINING_BARGE)).toMatchObject({ afterAlpha: 0, lost: 2, status: 'omega', alphaSp: 0 });
    expect(rows.find((r) => r.id === SCIENCE)).toMatchObject({ afterAlpha: 4, lost: 0, status: 'full' });
    expect(rows.find((r) => r.id === 999_999_999)).toMatchObject({ status: 'unknown', afterAlpha: null, lost: null, alphaSp: null });
  });

  it('sums the overview and never calls an Omega-looking character Alpha', () => {
    const omega = analyzeSkills([row(ARCHAEOLOGY, 4), row(MINING_BARGE, 1), row(SCIENCE, 4)], d);
    const total = omega.reduce((a, r) => a + r.sp, 0) + 5000;
    const o = cloneOverview(omega, total, 5000);
    expect(o.counts).toEqual({ full: 1, partial: 1, omega: 1, unknown: 0 });
    expect(o.alphaSp).toBe(24000 + spForLevel(1, 4));
    expect(o.inactiveOnAlphaSp).toBe(total - 5000 - o.alphaSp);
    expect(o.inactiveNow).toBe(0);
    expect(o.looksAlpha).toBe(false);
    expect(o.alphaFreeLimit).toBe(5_000_000);
  });

  it('reads active levels capped at the Alpha limit as evidence of an Alpha clone', () => {
    const alpha = analyzeSkills([row(ARCHAEOLOGY, 4, 3), row(MINING_BARGE, 1, 0), row(SCIENCE, 4)], d);
    expect(cloneOverview(alpha, 0, 0)).toMatchObject({ inactiveNow: 2, looksAlpha: true });
    // An active level below the Alpha limit is not that pattern: ESI may simply lag.
    const lag = analyzeSkills([row(SCIENCE, 4, 2)], d);
    expect(cloneOverview(lag, 0, 0).looksAlpha).toBe(false);
  });
});

describe('skill queue', () => {
  const skills = [row(ARCHAEOLOGY, 3), row(SCIENCE, 4), row(SURVEY, 3)];
  const queue: QueueRow[] = [
    { skillId: MINING_BARGE, level: 1, position: 0, start: T0, finish: T0 + 10 * H },
    { skillId: ARCHAEOLOGY, level: 4, position: 1, start: T0 + 10 * H, finish: T0 + 40 * H },
    { skillId: HACKING, level: 3, position: 2, start: T0 + 40 * H, finish: T0 + 50 * H },
  ];

  it('marks each row and asks for the Omega end date', () => {
    const r = analyzeQueue(queue, skills, d, null, T0);
    expect(r.rows.map((x) => x.verdict)).toEqual(['omega', 'above', 'alpha']);
    expect(r.rows.every((x) => !x.afterOmegaEnds)).toBe(true);
    expect(r.advice.join(' ')).toContain('2 з 3');
    expect(r.alternatives.length).toBeGreaterThan(0);
    for (const a of r.alternatives) {
      expect(a.alphaMax).toBeGreaterThan(0);
      expect(a.trained).toBeLessThan(a.alphaMax);
      expect(['Spaceship Command', 'Scanning']).toContain(a.group);
    }
    expect(r.alternatives.some((a) => a.id === ARCHAEOLOGY)).toBe(false);
  });

  it('warns about rows that finish after Omega ends and Omega rows that block Alpha ones', () => {
    const r = analyzeQueue(queue, skills, d, T0 + 20 * H, T0);
    expect(r.rows.map((x) => x.afterOmegaEnds)).toEqual([false, true, true]);
    expect(r.advice.some((a) => a.includes('1 Omega-рядок черги закінчиться'))).toBe(true);
    expect(r.advice.some((a) => a.includes('Перед першою Alpha-навичкою стоять 2 Omega-рядки'))).toBe(true);
  });

  it('says when the entered Omega end date has passed or the queue is empty', () => {
    expect(analyzeQueue(queue, skills, d, T0 - H, T0).advice.join(' ')).toContain('уже минула');
    expect(analyzeQueue([], skills, d, null, T0).advice).toEqual(['Черга навчання порожня або не синхронізована.']);
    const alphaOnly = analyzeQueue([queue[2]!], skills, d, null, T0);
    expect(alphaOnly.advice).toEqual(['Уся черга корисна й на Alpha.']);
    expect(alphaOnly.alternatives).toEqual([]);
  });
});

describe('unallocated SP planner', () => {
  it('orders prerequisites first and keeps the highest level asked', () => {
    const r = requiredLevels([{ kind: 'skill', id: ARCHAEOLOGY, level: 3 }, { kind: 'skill', id: SCIENCE, level: 4 }], d);
    expect(r.order.indexOf(SCIENCE)).toBeLessThan(r.order.indexOf(ARCHAEOLOGY));
    expect(r.order.indexOf(SURVEY)).toBeLessThan(r.order.indexOf(ARCHAEOLOGY));
    expect(r.levels.get(SCIENCE)).toBe(4);
    expect(r.levels.get(ARCHAEOLOGY)).toBe(3);
    expect(r.unknown).toEqual([]);
    const ship = requiredLevels([{ kind: 'type', id: VENTURE }], d);
    expect(ship.levels.get(MINING_FRIGATE)).toBe(1);
    expect(ship.levels.get(SPACESHIP)).toBe(1);
  });

  it('plans a Venture from scratch on Alpha and counts what is left', () => {
    const p = planSp([{ kind: 'type', id: VENTURE }], [], 100_000, d, ATTRS, nameOf);
    expect(p.steps.map((s) => s.id)).toEqual([SPACESHIP, MINING_FRIGATE]);
    expect(p.totalSp).toBe(250 + 500);
    expect(p.remainingUnallocated).toBe(100_000 - 750);
    expect(p).toMatchObject({ alphaOk: true, omegaOnly: [], unknown: [], unlocks: ['Venture'] });
    expect(p.minutesOmega).toBeCloseTo(750 / 30);
    expect(p.minutesAlpha).toBeCloseTo(750 / 15);
  });

  it('counts skill points already in a partly trained level', () => {
    const p = planSp([{ kind: 'skill', id: MINING, level: 2 }], [row(MINING, 1, 1, 1000)], 0, d, null, nameOf);
    expect(p.steps).toEqual([expect.objectContaining({ id: MINING, from: 1, to: 2, sp: 1415 - 1000, minutesOmega: null, minutesAlpha: null })]);
    expect(p.remainingUnallocated).toBe(-415);
    expect(p.minutesOmega).toBeNull();
  });

  it('flags Omega-only targets and unknown types without guessing', () => {
    const p = planSp([{ kind: 'type', id: RETRIEVER }, { kind: 'type', id: 999_999_999 }], [row(MINING, 4), row(SCIENCE, 4)], 0, d, ATTRS, nameOf);
    expect(p.alphaOk).toBe(false);
    expect(p.omegaOnly).toEqual(['Retriever']);
    expect(p.unknown).toEqual(['Type 999999999']);
    expect(p.minutesAlpha).toBeNull();
    expect(p.minutesOmega).not.toBeNull();
    expect(p.steps.find((s) => s.id === MINING_BARGE)?.alphaOk).toBe(false);
    expect(p.steps.find((s) => s.id === ASTROGEOLOGY)).toMatchObject({ to: 3, alphaOk: false, minutesAlpha: null });
  });

  it('turns presets into targets and reports names it cannot find', () => {
    const types: Record<string, number> = { venture: VENTURE, 'relic analyzer i': RELIC_I };
    const find = (n: string) => types[n.toLowerCase()] ?? null;
    const mining = presetTargets('mining', d, find);
    expect(mining.targets).toContainEqual({ kind: 'skill', id: MINING, level: 4 });
    expect(mining.targets).toContainEqual({ kind: 'type', id: VENTURE });
    expect(mining.missing).toEqual(['Miner I']);
    for (const key of Object.keys(PLAN_PRESETS)) expect(presetTargets(key, d, () => null).missing.length).toBe(PLAN_PRESETS[key]!.types.length);
    expect(presetTargets('nope', d, find)).toEqual({ targets: [], missing: [] });
    expect(presetTargets('exploration', d, find).targets).toContainEqual({ kind: 'skill', id: ASTROMETRICS, level: 3 });
  });
});

describe('saved plans', () => {
  it('drops broken rows, caps counts and names', () => {
    expect(readPlans(null)).toEqual([]);
    const plans = readPlans([
      { name: 'Дослідник', targets: [{ kind: 'skill', id: ARCHAEOLOGY, level: 3 }, { kind: 'skill', id: ARCHAEOLOGY, level: 6 }, { kind: 'type', id: VENTURE }, { kind: 'type', id: -1 }, { kind: 'x', id: 1 }, 'junk'] },
      { name: '', targets: 'junk' },
      'junk',
      { name: 'x'.repeat(100), targets: [] },
      {}, {}, {},
    ]);
    expect(plans).toHaveLength(4);
    expect(plans[0]).toEqual({ name: 'Дослідник', targets: [{ kind: 'skill', id: ARCHAEOLOGY, level: 3 }, { kind: 'type', id: VENTURE }] });
    expect(plans[1]!).toEqual({ name: 'План', targets: [] });
    expect(plans[2]!.name).toHaveLength(60);
    const many = readPlans([{ name: 'A', targets: Array.from({ length: 100 }, () => ({ kind: 'type', id: VENTURE })) }]);
    expect(many[0]!.targets).toHaveLength(60);
  });
});

describe('clone export', () => {
  it('builds a report with the affected skills, queue and plan', async () => {
    const { cloneReport } = await import('../src/ui/reports/clone');
    const { buildReport, reportJson, reportMarkdown } = await import('../src/core/report');
    const skills = [row(ARCHAEOLOGY, 4), row(MINING_BARGE, 1), row(SCIENCE, 4)];
    const rows = analyzeSkills(skills, d);
    const plan = planSp([{ kind: 'type', id: RETRIEVER }], skills, 0, d, ATTRS, nameOf);
    const built = cloneReport({
      declared: 'omega', omegaUntil: T0, overview: cloneOverview(rows, 300_000, 0), skills: rows,
      queue: analyzeQueue([], skills, d, T0, T0), plan: { targets: ['Retriever'], result: plan }, skillsAt: T0, attributesAt: null, dataBuiltAt: d.builtAt,
    });
    const r = buildReport({ ...built, character: null }, { now: T0, timezone: 'UTC', anonymize: false });
    const table = r.sections.find((s) => s.title === 'Що вимкнеться на Alpha')!.tables![0]!;
    expect(table.rows.map((x) => x[0])).toEqual(['Archaeology', 'Mining Barge']);
    expect(reportMarkdown(r)).toContain('Перехід клону Omega → Alpha');
    expect(JSON.parse(reportJson(r)).module.id).toBe('clone');
  });
});
