import { describe, expect, it } from 'vitest';
import { MODULES, PAGES, groupOf, moduleOf } from '../src/ui/modules';
import { notices } from '../src/ui/pages/Brief';
import type { Ledger, TradeLifecycle } from '../src/core/ledger';

// Every page id published in 0.8.0-beta.4. Saved links, exports and Neural Link hints use them.
const PUBLISHED = ['assets', 'basket', 'builder', 'calculator', 'clone', 'discover', 'exploration', 'fleet', 'gas', 'industry-scan', 'invention', 'journal', 'logistics',
  'manufacturing', 'neural', 'news', 'omega', 'operations', 'orders', 'ore', 'overview', 'pilot', 'planetary', 'portfolio', 'reactions', 'refining', 'scanner', 'settings',
  'trading', 'wallet', 'watchlist'];

describe('CLARITY navigation', () => {
  it('keeps every published page id reachable', () => {
    for (const id of PUBLISHED) expect(PAGES.has(id), id).toBe(true);
  });
  it('puts every page in exactly one section and one tab', () => {
    for (const id of PAGES.keys()) {
      expect(MODULES.filter((m) => m.pages.some((p) => p.page === id)), id).toHaveLength(1);
      const m = moduleOf(id);
      expect(m.groups.filter((g) => g.pages.some((p) => p.page === id)), id).toHaveLength(1);
      expect(groupOf(m, id).pages.some((p) => p.page === id)).toBe(true);
    }
  });
  it('has nine sections (ORACLE added Місії) and at most four phone tabs', () => {
    expect(MODULES).toHaveLength(9);
    expect(MODULES.filter((m) => m.tab).length).toBeLessThanOrEqual(4);
  });
  it('sends unknown pages to the economy section instead of failing', () => {
    expect(moduleOf('item').id).toBe('economy');
    expect(moduleOf('no-such-page').id).toBe('economy');
  });
});

const trade = (p: Partial<TradeLifecycle>): TradeLifecycle => ({
  key: 'e1:t1', experimentId: 'e1', experimentName: 'E', tradeId: 't1', tradeName: 'Tritanium', typeId: 34, plannedQty: 10, boughtQty: 10, soldQty: 10,
  status: 'completed', stage: 'completed', link: 'auto', cycleKey: null, buyOrderOpen: false, sellOrderOpen: false, attention: [], ...p,
});
const ledger = (trades: TradeLifecycle[], ambiguous = 0) => ({ trades, ambiguous: Array.from({ length: ambiguous }, (_, i) => ({ transactionId: i })) }) as unknown as Ledger;
const base = { auth: null, omegaLeft: null, cloneState: 'omega', ledger: null };
const DAY = 86_400_000;

describe('Command Center notifications', () => {
  it('stays silent when nothing needs attention', () => {
    expect(notices(base)).toEqual([]);
  });
  it('warns about stopped and ending PI extractors', () => {
    const H = 3_600_000;
    expect(notices({ ...base, extractorsLeft: [48 * H] })).toEqual([]);
    const ending = notices({ ...base, extractorsLeft: [48 * H, 5 * H + 1] });
    expect(ending).toHaveLength(1);
    expect(ending[0]!.tone).toBe('amber');
    expect(ending[0]!.text).toMatch(/6 год/);
    const stopped = notices({ ...base, extractorsLeft: [-1, 5 * H] });
    expect(stopped).toHaveLength(1);
    expect(stopped[0]!.tone).toBe('neg');
    expect(stopped[0]!.href).toBe('#/planetary');
  });
  it('warns about Omega only within seven days, from the date the player entered', () => {
    expect(notices({ ...base, omegaLeft: 8 * DAY })).toEqual([]);
    const n = notices({ ...base, omegaLeft: 3 * DAY - 1000 });
    expect(n).toHaveLength(1);
    expect(n[0]!.text).toMatch(/3 дні/);
    expect(notices({ ...base, omegaLeft: -1 })[0]!.text).toMatch(/минула/);
  });
  it('puts problems before good news', () => {
    const n = notices({ ...base, auth: 'токен відкликано', ledger: ledger([trade({}), trade({ key: 'e1:t2', status: 'attention', attention: ['Продано більше, ніж куплено'] })], 2) });
    expect(n.map((x) => x.tone)).toEqual(['neg', 'neg', 'neg', 'pos']);
    expect(n[0]!.href).toBe('#/pilot');
    expect(n.at(-1)!.key).toBe('completed:e1:t1');
  });
  it('gives a changed attention reason a new key, so a closed notice can come back', () => {
    const a = notices({ ...base, ledger: ledger([trade({ status: 'attention', attention: ['A'] })]) })[0]!.key;
    const b = notices({ ...base, ledger: ledger([trade({ status: 'attention', attention: ['B'] })]) })[0]!.key;
    expect(a).not.toBe(b);
  });
  it('reports unexplained inventory and the last sync time, sync last', () => {
    const n = notices({ ...base, phantom: [{ name: 'Large Skill Injector', qty: 7 }], syncedAt: Date.UTC(2026, 11, 16, 9, 21) });
    expect(n.map((x) => x.text)).toEqual(['Не знайдено в майні: 7 × Large Skill Injector (потребує пояснення)', 'Фінансова синхронізація завершена (ESI: 09:21 EVE)']);
  });
  it('shows no sync notice without a character or a sync', () => {
    expect(notices({ ...base, syncedAt: null })).toEqual([]);
  });
});
