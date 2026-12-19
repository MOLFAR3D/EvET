// Fixture missions are invented ("Test …") and exist only to test reading and search.
import { describe, expect, it } from 'vitest';
import { DEFAULT_MISSION_FILTER, readMissionData, searchMissions } from '../src/core/missions/data';
import { coverage, missionId } from '../src/core/missions/model';

const src = { id: 'fixture', title: 'Test fixture', url: 'https://example.invalid/x', retrieved: '2026-12-19', revision: '1', license: 'n/a', kind: 'community' };
const m = (p: Record<string, unknown>) => ({ category: 'security', sources: [src], enemies: [], ...p });
const file = {
  format: 1,
  builtAt: '2026-12-19T00:00:00Z',
  sources: [src],
  missions: [
    m({ id: 'test-convoy-l1', name: 'Test Convoy', level: 1, enemies: ['Serpentis'], damageDealt: ['kinetic', 'thermal', 'bogus'], ewar: ['web', 'nope'], names: { uk: 'Тестовий конвой', ru: 'Тестовый конвой' } }),
    m({ id: 'test-convoy-l4-angel', name: 'Test Convoy', level: 4, variant: 'Angel Cartel', enemies: ['Angel Cartel'], ewar: ['scram'], omegaOnly: true }),
    m({ id: 'test-convoy-l4-guristas', name: 'Test Convoy', level: 4, variant: 'Guristas', enemies: ['Guristas Pirates'], ewar: [] }),
    m({ id: 'test-convoy-l1', name: 'Duplicate id', level: 1 }),
    m({ name: 'Test Courier Run', category: 'distribution', level: 2 }),
    m({ name: 'No sources', sources: [] }),
    m({ name: 'Bad category', category: 'raid' }),
    { name: 'Test Ore Hunt', category: 'mining', level: 3, sources: [{ ...src, url: 'http://insecure.invalid' }] },
  ],
};
const data = readMissionData(file);

describe('mission database', () => {
  it('keeps valid records, drops duplicates and records without a source or category', () => {
    expect(data.missions.map((x) => x.id)).toEqual(['test-convoy-l1', 'test-convoy-l4-angel', 'test-convoy-l4-guristas', 'test-courier-run-l2', 'test-ore-hunt-l3']);
    expect(data.byId.get('test-convoy-l1')!.name).toBe('Test Convoy');
  });
  it('keeps unknown facts unknown instead of empty', () => {
    const one = data.byId.get('test-convoy-l1')!;
    expect(one.damageDealt).toEqual(['kinetic', 'thermal']);
    expect(one.ewar).toEqual(['web']);
    expect([one.damageToDeal, one.objective, one.pockets, one.omegaOnly, one.reference.reward]).toEqual([null, null, null, null, null]);
    expect(data.byId.get('test-courier-run-l2')!.ewar).toBeNull();
    expect(data.byId.get('test-convoy-l4-guristas')!.ewar).toEqual([]);
    expect(data.byId.get('test-ore-hunt-l3')!.sources[0]!.url).toBeNull();
  });
  it('rejects another format', () => {
    expect(() => readMissionData({ format: 2 })).toThrow();
  });
  it('counts coverage from what is actually known', () => {
    const c = coverage(data.missions);
    expect(c).toMatchObject({ total: 5, byCategory: { security: 3, distribution: 1, mining: 1 }, byLevel: { 1: 1, 2: 1, 3: 1, 4: 2 } });
    expect(c.known).toMatchObject({ enemies: 3, damageDealt: 1, ewar: 3 });
    expect(c.verification.unverified).toBe(5);
    expect([c.oldestSource, c.newestSource]).toEqual(['2026-12-19', '2026-12-19']);
  });
  it('builds stable ids for variants of one name', () => {
    expect(missionId('The Test: Part 2', 4, 'Blood Raiders')).toBe('the-test-part-2-l4-blood-raiders');
  });
});

describe('mission search', () => {
  const find = (p: Partial<typeof DEFAULT_MISSION_FILTER>) => searchMissions(data.missions, { ...DEFAULT_MISSION_FILTER, ...p }).map((x) => x.id);
  it('finds by English and localized name, prefix and typo', () => {
    expect(find({ query: 'test convoy' }).slice(0, 3)).toEqual(['test-convoy-l1', 'test-convoy-l4-angel', 'test-convoy-l4-guristas']);
    expect(find({ query: 'конвой' })).toEqual(['test-convoy-l1']);
    expect(find({ query: 'cour' })).toEqual(['test-courier-run-l2']);
    expect(find({ query: 'convoi' })).toContain('test-convoy-l1');
    expect(find({ query: 'zzz' })).toEqual([]);
  });
  it('lists every variant of a shared name and filters them', () => {
    expect(find({ query: 'convoy', levels: [4] })).toEqual(['test-convoy-l4-angel', 'test-convoy-l4-guristas']);
    expect(find({ query: 'convoy', enemy: 'angel' })).toEqual(['test-convoy-l4-angel']);
    expect(find({ query: 'convoy', clone: 'alpha' })).toEqual(['test-convoy-l1', 'test-convoy-l4-guristas']);
    expect(find({ ewar: 'warp' })).toEqual(['test-convoy-l4-angel']);
    expect(find({ categories: ['mining', 'distribution'] })).toEqual(['test-courier-run-l2', 'test-ore-hunt-l3']);
  });
});

describe('bundled mission database', async () => {
  const { readFileSync } = await import('node:fs');
  const real = readMissionData(JSON.parse(readFileSync(new URL('../public/missions.json', import.meta.url), 'utf8')));
  it('holds the wiki mission reports with sources and revisions', () => {
    expect(real.missions.length).toBeGreaterThan(1000);
    expect(real.missions.every((x) => x.sources.length > 0 && x.page !== null)).toBe(true);
    expect(real.sources.map((s) => s.id)).toEqual(['eveuni', 'sde', 'ccp-alpha']);
  });
  it('keeps faction variants of one mission apart', () => {
    const blockade = searchMissions(real.missions, { ...DEFAULT_MISSION_FILTER, query: 'The Blockade', levels: [4] }).filter((x) => x.name === 'The Blockade');
    expect(blockade.length).toBeGreaterThanOrEqual(4);
    expect(new Set(blockade.map((x) => x.variant)).size).toBe(blockade.length);
  });
  it('finds a mission by its Russian name from the SDE', () => {
    expect(searchMissions(real.missions, { ...DEFAULT_MISSION_FILTER, query: 'Блокада' }).some((x) => x.name === 'The Blockade')).toBe(true);
  });
  it('marks level 4 and 5 agent missions as Omega only and lower ones as open to Alpha', () => {
    expect(real.missions.filter((x) => x.level !== null && x.level >= 4).every((x) => x.omegaOnly === true)).toBe(true);
    expect(real.missions.filter((x) => x.level !== null && x.level <= 3).every((x) => x.omegaOnly === false)).toBe(true);
  });
});
