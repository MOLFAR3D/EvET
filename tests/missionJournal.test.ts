// Runs and wallet entries below are made up for the tests.
import { describe, expect, it } from 'vitest';
import type { WalletEntry } from '../src/core/capsuleer';
import { emptyRun, groupRuns, linkWallet, readRuns, runError, runResult, suggestWallet, typed, type MissionRun } from '../src/core/missions/journal';

const T0 = Date.UTC(2026, 11, 1, 12);
const MIN = 60_000;
const run = (p: Partial<MissionRun>): MissionRun => ({ ...emptyRun('r1', T0), missionName: 'Test Mission', outcome: 'completed', completedAt: T0 + 30 * MIN, ...p });
const entry = (id: number, refType: string, amount: number, at: number): WalletEntry => ({ id, date: at, refType, amount, balance: null, description: '', contextId: null, contextType: null, tax: null });

describe('mission run result', () => {
  it('adds typed reward, bonus and bounties, keeps LP out of ISK and marks the result as estimated', () => {
    const r = runResult(run({ reward: typed(1_000_000), bonus: typed(500_000), bounties: typed(2_000_000.55), lp: 1200, expenses: 100_000 }));
    expect(r).toMatchObject({ realized: 3_500_000.55, unrealized: 0, expenses: 100_000, net: 3_400_000.55, lp: 1200, minutes: 30, confidence: 'estimated' });
    expect(r.iskPerHour).toBe(6_800_001.1);
    expect(r.notes.join(' ')).toContain('LP не входять');
  });
  it('counts loot once: the sale replaces the estimate', () => {
    const held = runResult(run({ reward: typed(1000), lootEstimate: 5000 }));
    expect([held.realized, held.unrealized, held.net]).toEqual([1000, 5000, 6000]);
    const sold = runResult(run({ reward: typed(1000), lootEstimate: 5000, lootSold: 4200, salvageEstimate: 300 }));
    expect([sold.realized, sold.unrealized, sold.net]).toEqual([5200, 300, 5500]);
  });
  it('counts travel and preparation in the second ISK/hour only', () => {
    const r = runResult(run({ reward: typed(600_000), overheadMinutes: 30 }));
    expect([r.iskPerHour, r.iskPerHourTotal, r.minutesTotal]).toEqual([1_200_000, 600_000, 60]);
  });
  it('subtracts a lost ship and is incomplete without its value', () => {
    expect(runResult(run({ reward: typed(1000), shipLost: true, lossValue: 3000, outcome: 'failed' })).net).toBe(-2000);
    expect(runResult(run({ reward: typed(1000), shipLost: true, lossValue: 3000, outcome: 'failed' })).iskPerHour).toBe(-4000);
    expect(runResult(run({ reward: typed(1000), shipLost: true, outcome: 'failed' })).confidence).toBe('incomplete');
    expect(runResult(run({})).confidence).toBe('incomplete');
  });
  it('is confirmed when every amount comes from the wallet', () => {
    const r = linkWallet(run({}), 'reward', [entry(11, 'agent_mission_reward', 750_000, T0 + 31 * MIN)]);
    expect(runResult({ ...r, expenses: 0 }).confidence).toBe('confirmed');
  });
});

describe('wallet matching', () => {
  const journal = [
    entry(1, 'agent_mission_reward', 750_000, T0 + 31 * MIN),
    entry(2, 'agent_mission_time_bonus_reward', 400_000, T0 + 31 * MIN),
    entry(3, 'bounty_prizes', 1_234_567.89, T0 + 45 * MIN),
    entry(4, 'bounty_prizes', 999, T0 + 2 * 60 * MIN),
    entry(5, 'market_transaction', 5_000_000, T0 + 10 * MIN),
  ];
  it('suggests the reward, bonus and bounty ticks inside the window', () => {
    const s = suggestWallet(run({}), journal, []);
    expect(s.map((x) => [x.field, x.total, x.confidence])).toEqual([
      ['reward', 750_000, 'confirmed'], ['bonus', 400_000, 'confirmed'], ['bounties', 1_234_567.89, 'estimated'],
    ]);
  });
  it('never links one wallet entry to two runs', () => {
    const other = linkWallet(run({ id: 'r0' }), 'reward', [journal[0]!]);
    expect(suggestWallet(run({}), journal, [other]).map((x) => x.field)).toEqual(['bonus', 'bounties']);
  });
  it('replaces the typed amount instead of adding to it', () => {
    const r = linkWallet(run({ reward: typed(800_000) }), 'reward', [journal[0]!]);
    expect(r.reward).toEqual({ value: 750_000, refs: [1] });
    expect(runResult(r).realized).toBe(750_000);
  });
  it('asks the player when several rewards fall in the window and suggests nothing for a running mission', () => {
    const two = [...journal, entry(6, 'agent_mission_reward', 100, T0 + 20 * MIN)];
    expect(suggestWallet(run({}), two, [])[0]).toMatchObject({ field: 'reward', confidence: 'incomplete' });
    expect(suggestWallet(run({ completedAt: null, outcome: 'running' }), journal, [])).toEqual([]);
  });
});

describe('journal storage and analytics', () => {
  it('reads back what it saved and drops broken or duplicate runs', () => {
    const r = run({ reward: typed(1000), lp: 50, notes: 'x' });
    expect(readRuns(JSON.parse(JSON.stringify([r, r, { id: 'no-start' }, 'junk', { ...r, id: 'r2', reward: { value: -5, refs: ['a', 7] } }])))).toEqual([
      r, { ...r, id: 'r2', reward: { value: null, refs: [7] } },
    ]);
    expect(readRuns(null)).toEqual([]);
  });
  it('validates a run before saving', () => {
    expect(runError(emptyRun('x', T0))).toContain('назву');
    expect(runError(run({ completedAt: T0 - 1 }))).toContain('раніше');
    expect(runError(run({ shipLost: true, outcome: 'running' }))).toContain('Корабель');
    expect(runError(run({}))).toBeNull();
  });
  it('groups finished runs and counts ISK/hour only over timed completed runs', () => {
    const runs = [
      run({ id: 'a', ship: 'Drake', reward: typed(1_000_000) }),
      run({ id: 'b', ship: 'Drake', reward: typed(2_000_000), completedAt: T0 + 60 * MIN }),
      run({ id: 'c', ship: 'Drake', outcome: 'failed', shipLost: true, lossValue: 500_000 }),
      run({ id: 'd', ship: 'Raven', outcome: 'running', completedAt: null }),
    ];
    const [drake, ...rest] = groupRuns(runs, (r) => r.ship);
    expect(rest).toEqual([]);
    expect(drake).toMatchObject({ key: 'Drake', runs: 3, completed: 2, failed: 1, losses: 1, net: 2_500_000, fastest: 30, minutes: 90 });
    expect(drake!.iskPerHour).toBe(2_000_000);
    expect(drake!.avgNet).toBe(1_250_000);
  });
});
