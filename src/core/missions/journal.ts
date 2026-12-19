// The player's mission runs and what they earned. Rules against double counting:
// - Reward, time bonus and bounties: a wallet entry, once linked to a run, replaces the amount the
//   player typed; it is never added to it. A wallet entry is linked to one run at most.
// - Loot and salvage: either an estimate of what is held (unrealized) or the amount it sold for
//   (realized). Once a sale is recorded, the estimate is no longer counted.
// - LP is never ISK. Its value at the LP store is "potential" until the player sells what LP bought.
// Every sum goes through core/finance.ts.

import type { WalletEntry } from '../capsuleer';
import { diffIsk, perHour, perUnit, sumIsk } from '../finance';
import type { Confidence } from '../ledger';

export type RunOutcome = 'running' | 'completed' | 'failed' | 'declined' | 'abandoned';
export const OUTCOME_LABELS: Record<RunOutcome, string> = { running: 'Триває', completed: 'Виконано', failed: 'Провалено', declined: 'Відмова', abandoned: 'Покинуто' };

/** An amount the player typed, or one taken from the wallet journal (then refs name the entries). */
export interface Amount { value: number | null; refs: number[] }
const amount = (v: unknown): Amount => {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const value = typeof o.value === 'number' && Number.isFinite(o.value) && o.value >= 0 && o.value < 1e15 ? o.value : null;
  const refs = Array.isArray(o.refs) ? o.refs.filter((r): r is number => typeof r === 'number' && Number.isSafeInteger(r)).slice(0, 200) : [];
  return { value, refs };
};
export const typed = (value: number | null): Amount => ({ value, refs: [] });

export interface MissionRun {
  id: string;
  /** Id in the mission database, or null for a mission that is not there. */
  missionId: string | null;
  missionName: string;
  level: number | null;
  characterId: number | null;
  agentId: number | null;
  startedAt: number;
  completedAt: number | null;
  /** Minutes spent travelling and preparing, outside the run itself. */
  overheadMinutes: number;
  ship: string;
  fit: string;
  outcome: RunOutcome;
  reward: Amount;
  bonus: Amount;
  bounties: Amount;
  lp: number | null;
  /** Estimate of loot still held, at the time the player valued it. */
  lootEstimate: number | null;
  /** What loot actually sold for, after taxes. */
  lootSold: number | null;
  salvageEstimate: number | null;
  salvageSold: number | null;
  /** Ammunition, drones, fuel, other costs of this run. */
  expenses: number | null;
  shipLost: boolean;
  /** Value of the ship and fit lost, after insurance. */
  lossValue: number | null;
  notes: string;
}

export const emptyRun = (id: string, now: number): MissionRun => ({
  id, missionId: null, missionName: '', level: null, characterId: null, agentId: null, startedAt: now, completedAt: null, overheadMinutes: 0,
  ship: '', fit: '', outcome: 'running', reward: typed(null), bonus: typed(null), bounties: typed(null), lp: null,
  lootEstimate: null, lootSold: null, salvageEstimate: null, salvageSold: null, expenses: null, shipLost: false, lossValue: null, notes: '',
});

const OUTCOMES = new Set<RunOutcome>(['running', 'completed', 'failed', 'declined', 'abandoned']);
const s = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
const n = (v: unknown, max = 1e15): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < max ? v : null);
const id = (v: unknown): number | null => (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : null);

/** Reads runs from storage or an imported file. Broken runs are dropped, unknown fields ignored. */
export function readRuns(v: unknown): MissionRun[] {
  if (!Array.isArray(v)) return [];
  const out: MissionRun[] = [];
  const seen = new Set<string>();
  for (const x of v) {
    if (!x || typeof x !== 'object') continue;
    const o = x as Record<string, unknown>;
    const rid = s(o.id, 60);
    const started = n(o.startedAt, 1e14);
    if (!rid || seen.has(rid) || started === null) continue;
    seen.add(rid);
    const done = n(o.completedAt, 1e14);
    out.push({
      id: rid, missionId: s(o.missionId, 120) || null, missionName: s(o.missionName, 120), level: n(o.level, 6) !== null ? Math.round(o.level as number) : null,
      characterId: id(o.characterId), agentId: id(o.agentId), startedAt: started, completedAt: done !== null && done >= started ? done : null,
      overheadMinutes: n(o.overheadMinutes, 10_000) ?? 0, ship: s(o.ship, 120), fit: s(o.fit, 10_000),
      outcome: OUTCOMES.has(o.outcome as RunOutcome) ? (o.outcome as RunOutcome) : 'running',
      reward: amount(o.reward), bonus: amount(o.bonus), bounties: amount(o.bounties), lp: n(o.lp, 1e9),
      lootEstimate: n(o.lootEstimate), lootSold: n(o.lootSold), salvageEstimate: n(o.salvageEstimate), salvageSold: n(o.salvageSold),
      expenses: n(o.expenses), shipLost: o.shipLost === true, lossValue: n(o.lossValue), notes: s(o.notes, 4000),
    });
  }
  return out;
}

export function runError(r: MissionRun): string | null {
  if (!r.missionName.trim()) return 'Вкажіть назву місії.';
  if (r.completedAt !== null && r.completedAt < r.startedAt) return 'Кінець раніше за початок.';
  if (r.shipLost && r.outcome === 'running') return 'Корабель втрачено: оберіть, чим закінчилась місія.';
  return null;
}

// ---------- wallet

/** Wallet journal types that belong to missions. Bounties are paid in ticks, not per mission. */
export const RUN_REF_TYPES = {
  reward: ['agent_mission_reward'],
  bonus: ['agent_mission_time_bonus_reward'],
  bounties: ['bounty_prizes', 'ess_escrow_transfer'],
} as const;
/** Bounty ticks arrive up to this long after the kill. */
export const BOUNTY_LAG = 20 * 60_000;
/** Mission rewards arrive at completion; allow for a clock that the player set a little late. */
export const REWARD_LAG = 10 * 60_000;

export interface WalletSuggestion { field: 'reward' | 'bonus' | 'bounties'; entries: WalletEntry[]; total: number; confidence: Confidence; why: string }

/**
 * Wallet entries that may belong to a run, by time. Entries already linked to another run are left out.
 * A reward is unambiguous only when exactly one reward entry falls in the window; bounty ticks may
 * also pay for kills outside the mission, so they are only ESTIMATED.
 */
export function suggestWallet(run: MissionRun, journal: readonly WalletEntry[], runs: readonly MissionRun[]): WalletSuggestion[] {
  if (run.completedAt === null) return [];
  const taken = new Set(runs.filter((r) => r.id !== run.id).flatMap((r) => [...r.reward.refs, ...r.bonus.refs, ...r.bounties.refs]));
  const pick = (types: readonly string[], from: number, to: number) =>
    journal.filter((e) => types.includes(e.refType) && e.amount > 0 && e.date >= from && e.date <= to && !taken.has(e.id));
  const out: WalletSuggestion[] = [];
  const end = run.completedAt;
  for (const field of ['reward', 'bonus'] as const) {
    const found = pick(RUN_REF_TYPES[field], run.startedAt, end + REWARD_LAG);
    if (!found.length) continue;
    out.push({
      field, entries: found, total: sumIsk(found.map((e) => e.amount)),
      confidence: found.length === 1 ? 'confirmed' : 'incomplete',
      why: found.length === 1 ? 'Один запис гаманця за час місії.' : `${found.length} записи за час місії: можливо, ви здали кілька місій. Оберіть самі.`,
    });
  }
  const ticks = pick(RUN_REF_TYPES.bounties, run.startedAt, end + BOUNTY_LAG);
  if (ticks.length) out.push({ field: 'bounties', entries: ticks, total: sumIsk(ticks.map((e) => e.amount)), confidence: 'estimated', why: 'Баунті приходять пакетами кожні 20 хв і можуть містити вбивства поза місією.' });
  return out;
}

/** Links wallet entries to a run: their sum replaces what was typed. */
export const linkWallet = (r: MissionRun, field: 'reward' | 'bonus' | 'bounties', entries: readonly WalletEntry[]): MissionRun => ({
  ...r, [field]: { value: sumIsk(entries.map((e) => e.amount)), refs: entries.map((e) => e.id) },
});

// ---------- results

export interface RunResult {
  /** Paid in ISK: wallet-confirmed or typed reward, bonus and bounties, and sold loot and salvage. */
  realized: number;
  /** Loot and salvage still held, at the player's estimate. */
  unrealized: number;
  expenses: number;
  losses: number;
  /** realized + unrealized - expenses - losses. LP is not in it. */
  net: number;
  lp: number;
  minutes: number | null;
  /** Including travel and preparation. */
  minutesTotal: number | null;
  iskPerHour: number | null;
  iskPerHourTotal: number | null;
  confidence: Confidence;
  notes: string[];
}

/** ISK per hour, exact to 0.01 ISK; a loss stays a loss. */
const hourly = (net: number, minutes: number) => perHour(net, minutes * 60_000);
const minutesOf = (r: MissionRun) => (r.completedAt === null ? null : (r.completedAt - r.startedAt) / 60_000);

export function runResult(r: MissionRun): RunResult {
  const notes: string[] = [];
  const loot = r.lootSold ?? r.lootEstimate;
  const salvage = r.salvageSold ?? r.salvageEstimate;
  const realized = sumIsk([r.reward.value, r.bonus.value, r.bounties.value, r.lootSold, r.salvageSold]);
  const unrealized = sumIsk([r.lootSold === null ? r.lootEstimate : null, r.salvageSold === null ? r.salvageEstimate : null]);
  const expenses = sumIsk([r.expenses]);
  const losses = r.shipLost ? sumIsk([r.lossValue]) : 0;
  const net = diffIsk(sumIsk([realized, unrealized]), sumIsk([expenses, losses]));
  const minutes = minutesOf(r);
  const minutesTotal = minutes === null ? null : minutes + r.overheadMinutes;
  const rate = (m: number | null) => (m === null || m < 1 ? null : hourly(net, m));

  let confidence: Confidence = 'confirmed';
  const typedMoney = [r.reward, r.bonus, r.bounties].some((a) => a.value !== null && a.refs.length === 0);
  if (typedMoney) {
    confidence = 'estimated';
    notes.push('Частину сум введено вручну, без запису гаманця.');
  }
  if (r.bounties.refs.length) {
    confidence = 'estimated';
    notes.push('Баунті зіставлено за часом: пакет може містити інші вбивства.');
  }
  if (unrealized > 0) {
    confidence = 'estimated';
    notes.push('Здобич ще не продана: її вартість лише оцінка.');
  }
  if (r.reward.value === null && r.outcome === 'completed') {
    confidence = 'incomplete';
    notes.push('Нагороду не вказано і не знайдено в гаманці.');
  }
  if (r.expenses === null && r.outcome === 'completed') notes.push('Витрати не вказано: прибуток може бути завищеним.');
  if (r.shipLost && r.lossValue === null) {
    confidence = 'incomplete';
    notes.push('Корабель втрачено, але вартість втрати не вказано.');
  }
  if (loot === null && salvage === null && r.outcome === 'completed') notes.push('Здобич і сальваж не враховано.');
  if (r.lp) notes.push('LP не входять у прибуток: це потенційна вартість до обміну й продажу.');
  return { realized, unrealized, expenses, losses, net, lp: r.lp ?? 0, minutes, minutesTotal, iskPerHour: rate(minutes), iskPerHourTotal: rate(minutesTotal), confidence, notes };
}

// ---------- personal analytics

export interface GroupStats {
  key: string;
  runs: number;
  completed: number;
  failed: number;
  losses: number;
  net: number;
  lp: number;
  /** Over completed runs with a known duration. */
  minutes: number;
  iskPerHour: number | null;
  avgNet: number | null;
  fastest: number | null;
  expenses: number;
}

/** Groups finished runs; ISK/hour counts only runs with a duration, so a missing time never inflates it. */
export function groupRuns(runs: readonly MissionRun[], keyOf: (r: MissionRun) => string | null): GroupStats[] {
  const groups = new Map<string, MissionRun[]>();
  for (const r of runs) {
    if (r.outcome === 'running') continue;
    const k = keyOf(r);
    if (k === null) continue;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  return [...groups].map(([key, list]) => {
    const results = list.map((r) => [r, runResult(r)] as const);
    const timed = results.filter(([r, x]) => r.outcome === 'completed' && x.minutes !== null && x.minutes >= 1);
    const minutes = timed.reduce((a, [, x]) => a + (x.minutes ?? 0), 0);
    const timedNet = sumIsk(timed.map(([, x]) => x.net));
    const net = sumIsk(results.map(([, x]) => x.net));
    const completed = list.filter((r) => r.outcome === 'completed').length;
    return {
      key, runs: list.length, completed, failed: list.filter((r) => r.outcome === 'failed' || r.outcome === 'abandoned').length,
      losses: list.filter((r) => r.shipLost).length, net, lp: results.reduce((a, [, x]) => a + x.lp, 0), minutes,
      iskPerHour: minutes >= 1 ? hourly(timedNet, minutes) : null,
      avgNet: completed ? perUnit(net, completed) : null,
      fastest: timed.length ? Math.min(...timed.map(([, x]) => x.minutes!)) : null,
      expenses: sumIsk(results.map(([, x]) => x.expenses)),
    };
  });
}

/** A personal ranking needs enough runs: fewer than this and the row is marked as too little data. */
export const MIN_RUNS_FOR_RANK = 3;
