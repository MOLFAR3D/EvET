import { describe, expect, it } from 'vitest';
import { omegaProgress, readGoal } from '../src/core/omega';
import { buildReport, reportJson, reportMarkdown } from '../src/core/report';
import { searchReference } from '../src/core/intel/search';
import { commandReport } from '../src/ui/reports/command';
import { explorationReport } from '../src/ui/reports/exploration';

const T0 = Date.UTC(2026, 11, 1);
const empty = omegaProgress(readGoal({}), { plexPrice: null, balance: null, tradingBudget: 0, plexInAssets: null, omegaUntil: null }, [], T0);
const opts = { now: T0, timezone: 'UTC', anonymize: false };

describe('command center export', () => {
  it('names what is missing instead of inventing money', () => {
    const built = commandReport({ balance: null, journalAt: null, today: null, month: null, income: null, expenses: null, omega: empty, omegaUntil: null, plex: null, cloneState: null, ledger: null, notices: [] });
    expect(built.missing!.join(' ')).toMatch(/Баланс/);
    expect(built.missing!.join(' ')).toMatch(/Omega/);
    const money = built.sections[0]!.facts!;
    expect(money.every((f) => f.value === null)).toBe(true);
    const r = buildReport({ ...built, character: null }, opts);
    expect(reportMarkdown(r)).toContain('Командний центр');
    expect(JSON.parse(reportJson(r)).module.id).toBe('command');
  });

  it('keeps fractional ISK below a thousand', () => {
    const built = commandReport({ balance: { value: 812.25, fetchedAt: T0 }, journalAt: T0, today: null, month: null, income: null, expenses: null, omega: empty, omegaUntil: null, plex: null, cloneState: 'omega', ledger: null, notices: ['Тест'] });
    expect(built.sections[0]!.facts![0]!.value).toBe(812.25);
  });
});

describe('exploration export', () => {
  const r = searchReference('Crumbling');
  const base = { query: 'Crumbling', sites: r.sites, wormholes: r.wormholes, cloneState: null, virus: { analyzer: 'Relic Analyzer I', coherence: 40, strength: 40, skill: 3, skillFromEsi: false }, checklist: { done: 2, all: 10 }, mine: null };

  it('reports found sites with the ship verdict and no loot price', () => {
    expect(r.sites.length).toBeGreaterThan(0);
    const built = explorationReport({ ...base, ship: { name: 'Heron', path: 'Ship / Frigate', at: T0 } });
    const table = built.sections[0]!.tables![0]!;
    expect(table.rows.length).toBe(Math.min(r.sites.length, 20));
    expect(table.columns).toContain('Корабель');
    expect(table.rows[0]![8]).not.toBeNull();
    expect(JSON.stringify(built)).not.toMatch(/ціна здобичі: \d/i);
    const md = reportMarkdown(buildReport({ ...built, character: null }, opts));
    expect(md).toContain('Heron');
  });

  it('leaves the ship and own results empty when unknown', () => {
    const built = explorationReport({ ...base, ship: null });
    expect(built.sections[0]!.tables![0]!.rows[0]![8]).toBeNull();
    const sortie = built.sections.find((s) => s.title === 'Мій виліт')!.facts!;
    expect(sortie.find((f) => f.label.startsWith('Разом'))!.value).toBeNull();
    expect(built.parameters!.find((f) => f.label === 'Поточний корабель')!.value).toBeNull();
  });

  it('never carries tokens', () => {
    const built = explorationReport({ ...base, ship: null });
    expect(JSON.stringify(built)).not.toMatch(/token|refresh|secret/i);
  });
});
