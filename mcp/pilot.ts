// Clone, fleet, capital and snapshot tools of Neural Link (OPERATION IMMORTALITY). They run the same
// core engines as the NEXORA pages on the snapshot data, with the skill and ship data bundled from
// public/capsuleer.json. Read-only like the rest of the server.
import type { z as Z } from 'zod';
import { capitalBreakdown, effectiveBudget } from '../src/core/capital';
import { ACTIVITY_LABELS, ACTIVITY_NOTES, buildLedger, CONFIDENCE_LABELS, DISPOSITION_LABELS, ledgerCapital, MOVE_LABELS, PROVENANCE_LABELS, reconcileInventory, resultsByActivity, TRADE_STATUS_LABELS, type TradeCycle, type InventoryRow, type Ledger } from '../src/core/ledger';
import { FEE_LINK_LABELS } from '../src/core/fees';
import { itemClassOf } from '../src/core/pilotData';
import { periodRange } from '../src/core/wallet';
import type { SkillRow } from '../src/core/capsuleer';
import { analyzeQueue, analyzeSkills, cloneOverview, STATUS_HINTS, STATUS_LABELS } from '../src/core/clone';
import { boostedSkills, fleetJson, ownedDependents, READINESS_LABELS, reconstructFleet, refitSuggestions, shipReadiness, toEft, type Scenario, type ShipFit } from '../src/core/fleet';
import { summarizeJournal, summarizeTrade } from '../src/core/journal';
import type { PilotData } from '../src/core/pilotData';
import type { Snapshot, SnapshotCharacter } from '../src/core/snapshot';

export interface PilotDeps {
  tool: <S extends Record<string, Z.ZodType>>(name: string, description: string, shape: S, run: (a: Z.infer<Z.ZodObject<S>>) => Promise<unknown> | unknown, web?: boolean) => void;
  z: typeof Z;
  pilot: PilotData | null;
  snapshot: () => Snapshot;
  character: (who?: string) => SnapshotCharacter;
  snapMeta: (extra?: Record<string, unknown>) => Record<string, unknown>;
  nameOf: (id: number) => string | null;
  now: () => number;
  iso: (t: number | null | undefined) => string | null;
  Problem: new (message: string) => Error;
}

const SCENARIOS: Scenario[] = ['current', 'alpha', 'omega'];
const ALPHA_SOURCE_NOTE = 'Alpha limits: CCP static data (cloneGrades), the same for every race. Trained skill points are never lost on Alpha; levels above the limit stop working until Omega returns.';

/** The financial engine for one character of the snapshot, shared with the older wallet tools. */
export interface PilotApi { ledgerFor: (c: SnapshotCharacter) => { ledger: Ledger; inventory: InventoryRow[] } | null }

export function registerPilot(d: PilotDeps): PilotApi {
  const { tool, z, Problem } = d;
  const who = z.string().max(100).optional().describe('Character name or id from the snapshot. Default: the first one.');
  const data = (): PilotData => {
    if (!d.pilot) throw new Problem('Дані навичок і кораблів не вбудовані в цей сервер.');
    return d.pilot;
  };
  const name = (id: number) => d.nameOf(id) ?? data().skills.get(id)?.name ?? data().names.get(id) ?? `Type ${id}`;
  const skillsOf = (c: SnapshotCharacter) => {
    const s = c.data.skills;
    if (!s) throw new Problem(`Навичок персонажа ${c.name} немає у знімку: гравець не поділився категорією «Навички».`);
    return s;
  };
  const pilotMeta = (c: SnapshotCharacter, extra: Record<string, unknown> = {}) => d.snapMeta({
    staticData: `${data().sdeBuild}; ${data().alphaSource}`, cloneStateSource: c.cloneState === 'unknown' ? 'not set' : 'set by the player in NEXORA (ESI does not report it)', ...extra,
  });
  const fleetOf = (c: SnapshotCharacter): ShipFit[] => {
    const a = c.data.assets;
    if (!a) throw new Problem(`Майна персонажа ${c.name} немає у знімку: гравець не поділився категорією «Майно».`);
    return reconstructFleet(a.value, data(), name, c.data.assetNames?.value);
  };
  const rows = (c: SnapshotCharacter): readonly SkillRow[] => c.data.skills?.value.skills ?? [];
  const implants = (c: SnapshotCharacter) => c.data.implants?.value ?? [];
  const shipArg = z.union([z.string().min(1).max(120), z.number().int().positive()]).describe('Ship item id, its given name or the hull name.');
  const findShip = (c: SnapshotCharacter, q: string | number) => {
    const list = fleetOf(c);
    const s = String(q).toLowerCase();
    const hit = list.find((f) => String(f.itemId) === s) ?? list.find((f) => f.name?.toLowerCase() === s) ?? list.find((f) => f.hull.toLowerCase() === s) ?? list.find((f) => f.hull.toLowerCase().includes(s) || (f.name?.toLowerCase().includes(s) ?? false));
    if (!hit) throw new Problem(`Корабля «${q}» немає серед майна. Є: ${list.slice(0, 30).map((f) => f.name ?? f.hull).join(', ')}.`);
    return hit;
  };

  const ledgerFor = (c: SnapshotCharacter) => {
    const x = c.data;
    if (!x.transactions || !x.journal) return null;
    const s = d.snapshot();
    const ledger = buildLedger({
      transactions: x.transactions.value, journal: x.journal.value, orders: [...(x.orders?.value ?? []), ...(x.orderHistory?.value ?? [])], experiments: s.experiments, notes: s.ledgerNotes,
      method: s.costMethod, salesTaxRate: s.settings.fees.salesTax, item: itemClassOf(d.pilot), now: d.now(),
      operations: s.operations, assets: x.assets?.value ?? null,
    });
    return { ledger, inventory: reconcileInventory(ledger, x.assets?.value ?? null, x.orders?.value ?? [], s.ledgerNotes) };
  };
  const needLedger = (c: SnapshotCharacter) => {
    const b = ledgerFor(c);
    if (!b) throw new Problem('Угод і журналу гаманця немає у знімку: гравець не поділився категорією «Гаманець».');
    return b;
  };
  const cycleJson = (c: TradeCycle) => ({
    key: c.key, item: name(c.typeId), typeId: c.typeId, source: c.source, link: c.link, experiment: c.experiment, start: d.iso(c.start), end: d.iso(c.end), durationHours: Math.round(c.durationMs / 36e5 * 10) / 10,
    activity: ACTIVITY_LABELS[c.classification.activity], classifiedBy: PROVENANCE_LABELS[c.classification.provenance], classificationReason: c.classification.reason, suggestedActivity: c.classification.suggested && ACTIVITY_LABELS[c.classification.suggested],
    boughtQty: c.boughtQty, acquisitionCost: c.acquisitionCost, soldQty: c.soldQty, matchedQty: c.matchedQty, unmatchedQty: c.unmatchedQty, grossRevenue: c.grossRevenue, matchedCost: c.matchedCost,
    salesTax: c.salesTax, brokerFees: c.brokerFees, totalTradingCosts: c.totalTradingCosts, expensesIncurred: c.expensesIncurred,
    confirmedSubtotal: c.confirmedSubtotal, estimatedAdjustment: c.estimatedAdjustment, realizedNet: c.realizedNet, netPerUnit: c.netPerUnit, investedCapital: c.investedCapital, roiPercent: c.roi, roiPerDayPercent: c.roiPerDay,
    remainingQty: c.remainingQty, remainingCost: c.remainingCost, confidence: CONFIDENCE_LABELS[c.confidence], missing: c.missing, estimates: c.estimates,
    sales: c.sales.map((x) => ({ transactionId: x.transactionId, date: d.iso(x.date), qty: x.qty, matchedQty: x.matchedQty, gross: x.gross, cost: x.cost, tax: x.taxOfMatched, taxSource: x.tax ? FEE_LINK_LABELS[x.tax.link] : 'немає запису, оцінка за ставкою' })),
    buyTransactionIds: c.buyTransactionIds, orderIds: c.orderIds,
  });
  const METHOD = {
    realizedNet: 'Gross revenue − cost of the sold units (FIFO or average cost inside the cycle) − sales tax − broker fees. Buy-side broker fees count in proportion to the units sold.',
    roi: 'Realized net ÷ (cost of sold units + their buy-side broker fees) × 100.',
    fees: 'Sales tax: the journal entry linked by ESI context or booked in the same second as the sale. Broker fee: tied to the order placed or changed in that second; ESI shows only the last change of an order, so earlier fees are split by the day\'s turnover (ESTIMATED).',
    links: 'Transactions linked to a trading experiment belong to it alone; FIFO never moves them.',
  };

  tool('get_trade_cycles', 'Station trading cycles from the NEXORA financial engine: trades the player registered in NEXORA (wallet transactions tied by the player or matched automatically) and items the player marked as trading. Each registered trade has a lifecycle status. Realized net with confidence (CONFIRMED / ESTIMATED / INCOMPLETE), fees, taxes and what is missing. Ordinary market sales and purchases are not trading and are not here.', {
    character: who, item: z.string().max(120).optional(), experimentOnly: z.boolean().default(false), limit: z.number().int().min(1).max(200).default(30),
  }, ({ character: c, item, experimentOnly, limit }) => {
    const ch = d.character(c);
    const { ledger } = needLedger(ch);
    const q = item?.toLowerCase();
    const list = ledger.cycles.filter((x) => (!experimentOnly || x.source === 'experiment') && (!q || name(x.typeId).toLowerCase().includes(q)));
    return {
      meta: d.snapMeta({ method: METHOD, costMethod: ledger.method, transactionsFetchedAt: d.iso(ch.data.transactions?.fetchedAt), note: 'Realized means sold. Only registered trading is here; other market sales are «Продаж луту та майна», other purchases «Загальні витрати» (see get_activity_results).' }),
      total: list.length, cycles: list.slice(0, limit).map(cycleJson), warnings: ledger.warnings,
      trades: ledger.trades.map((t) => ({ ...t, statusLabel: TRADE_STATUS_LABELS[t.status], stageLabel: TRADE_STATUS_LABELS[t.stage], item: name(t.typeId) })),
      awaitingConfirmation: ledger.ambiguous.map((a) => ({ ...a, date: d.iso(a.date), item: name(a.typeId) })),
    };
  });

  tool('get_activity_results', 'Income, expenses and net result by economic activity (trading, PvE, mining, PLEX, personal expenses…) for a period, with confidence. Unclassified results are counted apart, never as trading.', {
    character: who, period: z.enum(['today', '24h', '7d', '30d']).default('30d'),
  }, ({ character: c, period }) => {
    const ch = d.character(c);
    const { ledger } = needLedger(ch);
    const r = periodRange(period, d.now());
    const j = ch.data.journal!.value;
    const oldest = j.length ? Math.min(...j.map((e) => e.date)) : null;
    const res = resultsByActivity(ledger, j, d.snapshot().ledgerNotes, r.from, r.to, oldest);
    return { meta: d.snapMeta({ period, from: d.iso(r.from), to: d.iso(r.to), partial: res.partial, note: 'Only station trading (registered in NEXORA) has a realized profit: isProfit true. Other lines are money in and out by activity: «Продаж луту та майна» is revenue minus taxes and fees with an unknown cost of goods, not profit; «Загальні витрати» are purchases outside registered trading. Purchases of registered trading are capital put into goods (purchasesHeld), not expenses. capitalMoves (transfers, corporation payments, contracts) are not income.' }), ...res,
      lines: res.lines.map((l) => ({ ...l, activity: ACTIVITY_LABELS[l.activity], meaning: ACTIVITY_NOTES[l.activity] ?? null, confidence: CONFIDENCE_LABELS[l.confidence] })),
      capitalMoves: { ...res.capitalMoves, kinds: res.capitalMoves.kinds.map((k) => ({ ...k, label: MOVE_LABELS[k.kind] })) }, confidence: CONFIDENCE_LABELS[res.confidence] };
  });

  tool('get_inventory_reconciliation', 'Goods the wallet history says are held, compared with the real ESI assets and sell orders: where they are, and units that are missing (phantom inventory). NEXORA never decides where missing units went; only the player can.', { character: who }, ({ character: c }) => {
    const ch = d.character(c);
    const { inventory } = needLedger(ch);
    return {
      meta: d.snapMeta({ assetsFetchedAt: d.iso(ch.data.assets?.fetchedAt), note: ch.data.assets ? 'Accounting inventory comes from known purchases minus sales; ESI keeps about 30 days of transactions.' : 'Assets not shared: physical inventory unknown.' }),
      rows: inventory.map((r) => ({ ...r, item: name(r.typeId), disposed: r.disposed.map((x) => ({ ...x, label: DISPOSITION_LABELS[x.kind] })) })),
    };
  });

  tool('get_snapshot_metadata', 'What the NEXORA snapshot holds: version, profile, shared categories, export time, places hidden or not, data provenance and known limitations.', {}, () => {
    const s = d.snapshot();
    return {
      format: s.format, version: s.version, app: s.app, profile: s.profile, exportedAt: s.exportedAt, ageMinutes: Math.round((d.now() - Date.parse(s.exportedAt)) / 60_000), placesHidden: s.placesHidden, categories: s.categories,
      characters: s.characters.map((c) => ({ id: c.characterId, name: c.name, cloneState: c.cloneState, synced: Object.fromEntries(Object.entries(c.data).filter(([, v]) => v && typeof v === 'object' && 'fetchedAt' in v).map(([k, v]) => [k, d.iso((v as { fetchedAt: number }).fetchedAt)])) })),
      operations: s.operations.length, experiments: s.experiments.length, provenance: s.provenance, limitations: s.limitations,
    };
  });

  tool('get_alpha_skill_restrictions', 'Alpha clone limit of skills from CCP static data. With a character, also trained and active levels and what changes on Alpha. Filter by name or group.', {
    character: who, filter: z.string().max(60).optional(), onlyAffected: z.boolean().default(false).describe('Only skills the character trained above the Alpha limit.'),
  }, ({ character: c, filter, onlyAffected }) => {
    const f = filter?.toLowerCase();
    const hit = (n: string, g: string) => !f || n.toLowerCase().includes(f) || g.toLowerCase().includes(f);
    let ch: SnapshotCharacter | null = null;
    try {
      ch = d.character(c);
    } catch {
      ch = null;
    }
    if (ch?.data.skills) {
      const list = analyzeSkills(rows(ch), data()).filter((r) => hit(r.name, r.group) && (!onlyAffected || r.status !== 'full'));
      return { meta: pilotMeta(ch, { note: ALPHA_SOURCE_NOTE }), statuses: STATUS_HINTS, skills: list.slice(0, 400).map((r) => ({ skillId: r.id, name: r.name, group: r.group, trained: r.trained, active: r.active, alphaMax: r.alphaMax, afterAlpha: r.afterAlpha, lostLevels: r.lost, status: STATUS_LABELS[r.status] })), total: list.length };
    }
    const all = [...data().skills.values()].filter((s) => hit(s.name, s.group));
    return { meta: { source: data().alphaSource, note: ALPHA_SOURCE_NOTE }, skills: all.slice(0, 400).map((s) => ({ skillId: s.id, name: s.name, group: s.group, alphaMax: s.alphaMax, omegaOnly: s.alphaMax === 0 })), total: all.length };
  });

  tool('get_clone_transition_report', 'What changes if the character drops from Omega to Alpha: skill points that keep working, skills partially or fully inactive, owned ships and modules affected, and the skill queue. Clone state and the Omega end date are set by the player.', { character: who }, ({ character: c }) => {
    const ch = d.character(c);
    const s = skillsOf(ch);
    let owned = new Map<number, string[]>();
    try {
      owned = ownedDependents(fleetOf(ch), data());
    } catch {
      owned = new Map();
    }
    const list = analyzeSkills(s.value.skills, data(), owned);
    const until = d.snapshot().omegaUntil;
    return {
      meta: pilotMeta(ch, { skillsFetchedAt: d.iso(s.fetchedAt), omegaUntil: d.iso(until), omegaUntilSource: until ? 'typed by the player' : 'unknown', note: ALPHA_SOURCE_NOTE }),
      cloneState: ch.cloneState, overview: cloneOverview(list, s.value.totalSp, s.value.unallocatedSp), expertSystemsOrBoosts: boostedSkills(s.value.skills, data()),
      affected: list.filter((r) => r.status !== 'full').map((r) => ({ skillId: r.id, name: r.name, trained: r.trained, active: r.active, alphaMax: r.alphaMax, afterAlpha: r.afterAlpha, status: STATUS_LABELS[r.status], affects: r.affects })),
      queue: ch.data.queue ? analyzeQueue(ch.data.queue.value, s.value.skills, data(), until, d.now()) : null,
    };
  });

  tool('get_skill_queue_analysis', 'Skill queue against Alpha limits: what stays useful on Alpha, what trains above the limit, what finishes after Omega ends, and Alpha-compatible alternatives. Never changes the queue.', { character: who }, ({ character: c }) => {
    const ch = d.character(c);
    const q = ch.data.queue;
    if (!q) throw new Problem('Черги навчання немає у знімку.');
    const until = d.snapshot().omegaUntil;
    return { meta: pilotMeta(ch, { queueFetchedAt: d.iso(q.fetchedAt), omegaUntil: d.iso(until) }), ...analyzeQueue(q.value, rows(ch), data(), until, d.now()) };
  });

  tool('get_fleet_overview', 'Ships the character owns, with readiness now, as Alpha and as Omega (trained levels). Packaged hulls are reported as HULL AVAILABLE.', { character: who }, ({ character: c }) => {
    const ch = d.character(c);
    const list = fleetOf(ch);
    const hide = d.snapshot().placesHidden;
    return {
      meta: pilotMeta(ch, { assetsFetchedAt: d.iso(ch.data.assets?.fetchedAt), skillsFetchedAt: d.iso(ch.data.skills?.fetchedAt), note: 'CPU and powergrid use SDE modifiers of skills, implants, rigs and role bonuses; hull bonuses per ship skill level are not counted.' }),
      ships: list.map((f) => ({
        itemId: f.itemId, hull: f.hull, name: f.name, assembled: f.assembled, qty: f.qty, ...(hide ? {} : { locationId: f.locationId }),
        readiness: Object.fromEntries(SCENARIOS.map((sc) => [sc, READINESS_LABELS[shipReadiness(f, rows(ch), data(), sc, implants(ch)).readiness]])),
      })),
    };
  });

  tool('get_ship_fitting', 'One ship with its modules, drones, cargo, CPU and powergrid, readiness in each clone scenario with reasons, and the fit in EFT text.', { character: who, ship: shipArg }, ({ character: c, ship }) => {
    const ch = d.character(c);
    const f = findShip(ch, ship);
    const rs = SCENARIOS.map((sc) => shipReadiness(f, rows(ch), data(), sc, implants(ch)));
    return { meta: pilotMeta(ch), ...fleetJson(f, rs, [], d.snapshot().placesHidden), resources: Object.fromEntries(rs.map((r) => [r.scenario, r.resources])), notes: Object.fromEntries(rs.map((r) => [r.scenario, r.notes])), eft: toEft(f, data()) };
  });

  tool('get_ship_refit_candidates', 'Modules of one ship that an Alpha clone cannot use, with same-slot replacements the character can use on Alpha. Suggestions only, not a verified fit.', { character: who, ship: shipArg }, ({ character: c, ship }) => {
    const ch = d.character(c);
    const f = findShip(ch, ship);
    return { meta: pilotMeta(ch, { note: 'Candidates are checked for skills and slot; fitting resources of the whole new fit are not re-checked. No market prices.' }), ship: f.name ?? f.hull, suggestions: refitSuggestions(f, rows(ch), data(), name, () => null, 5, implants(ch)) };
  });

  tool('get_capital_breakdown', 'Trading budget and where the ISK is: wallet, reserve, escrow, buy orders still to fill, goods listed, goods held at cost, free for new trades, realized profit of 30 days. Uses the budget as NEXORA showed it when the snapshot was exported.', { character: who }, ({ character: c }) => {
    const s = d.snapshot();
    const ch = d.character(c);
    if (s.capital && (!c || s.characters[0] === ch)) return { meta: d.snapMeta({ source: 'computed by NEXORA at export' }), ...s.capital };
    const bal = ch.data.balance;
    const budget = effectiveBudget(s.settings, bal ? { balance: bal.value, fetchedAt: bal.fetchedAt, character: ch.name } : null);
    const b = ledgerFor(ch);
    const ledger = b ? ledgerCapital(b.ledger, b.inventory, d.now()) : null;
    return { meta: d.snapMeta({ source: 'computed by the server from the snapshot with NEXORA formulas' }), budget, breakdown: capitalBreakdown(budget.balance, ch.data.orders?.value ?? [], budget, s.settings.budgetReserve, ledger), phantomInventoryCost: ledger?.phantomCost ?? null };
  });

  tool('get_trading_experiments', 'Trading experiments the player tracks in NEXORA: buys and sells per item, realized and unrealized results.', { limit: z.number().int().min(1).max(100).default(20) }, ({ limit }) => {
    const list = d.snapshot().experiments;
    if (!d.snapshot().categories.includes('experiments')) throw new Problem('Гравець не поділився категорією «Торгові експерименти».');
    return {
      meta: d.snapMeta({ note: 'Realized results only for sold quantities; unrealized is at planned prices, not guaranteed.' }), summary: summarizeJournal(list),
      experiments: [...list].sort((a, b) => b.createdAt - a.createdAt).slice(0, limit).map((e) => ({ name: e.name, createdAt: d.iso(e.createdAt), startingCapital: e.startingCapital, untrusted_text_notes: e.notes, trades: e.trades.map((t) => ({ item: t.name, typeId: t.typeId, ...summarizeTrade(t) })) })),
    };
  });

  tool('get_omega_status', 'Omega end date typed by the player, time left and the clone state set in NEXORA. ESI reports neither the clone state nor the subscription end.', { character: who }, ({ character: c }) => {
    const s = d.snapshot();
    const ch = d.character(c);
    const until = s.omegaUntil;
    const left = until ? until - d.now() : null;
    return {
      meta: d.snapMeta({ source: 'typed by the player in NEXORA', note: 'Not verified by CCP data.' }), cloneState: ch.cloneState, omegaUntil: d.iso(until),
      daysLeft: left === null ? null : Math.max(0, Math.floor(left / 86_400_000)), expired: left !== null && left <= 0, goal: s.omega,
    };
  });
  return { ledgerFor };
}
