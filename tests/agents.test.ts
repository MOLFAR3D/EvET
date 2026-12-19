import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_FILTER, displaySecurity, findAgents, readAgentData, secBand, viewAgent } from '../src/core/missions/agents';

// The real directory built from the SDE (public/agents.json).
const data = readAgentData(JSON.parse(readFileSync(new URL('../public/agents.json', import.meta.url), 'utf8')));

describe('agent directory', () => {
  it('reads the whole SDE directory', () => {
    expect(data.agents.length).toBeGreaterThan(10_000);
    expect(data.build).toMatch(/^\d{8}T\d{6}Z$/);
    expect(new Set(data.agents.map((a) => a.level))).toEqual(new Set([1, 2, 3, 4, 5]));
  });
  it('resolves corporation, faction, station and system of an agent', () => {
    // Antaken Kamola, the first agent in the SDE: Caldari Provisions, Distribution, level 1.
    const a = data.agents.find((x) => x.id === 3008416)!;
    const v = viewAgent(data, a);
    expect(v).toMatchObject({ name: 'Antaken Kamola', level: 1, division: 'Доставка', faction: 'Caldari State' });
    expect(v.station).toContain(v.system!);
    expect(v.security).not.toBeNull();
  });
  it('filters by level, division and security and searches names and places', () => {
    const l4 = findAgents(data, { ...DEFAULT_AGENT_FILTER, level: 4, division: 'Security', sec: 'high' }, 5000);
    expect(l4.total).toBeGreaterThan(50);
    expect(l4.rows.every((r) => r.level === 4 && r.division === 'Безпека' && secBand(r.security!) === 'high')).toBe(true);
    const named = findAgents(data, { ...DEFAULT_AGENT_FILTER, query: 'antaken' });
    expect(named.rows.map((r) => r.id)).toContain(3008416);
    expect(findAgents(data, { ...DEFAULT_AGENT_FILTER, query: 'zzzz qqqq' }).total).toBe(0);
  });
  it('rounds security the way the game shows it', () => {
    expect(displaySecurity(0.9458)).toBe(0.9);
    expect(displaySecurity(0.45)).toBe(0.5);
    expect(displaySecurity(0.03)).toBe(0.1);
    expect(displaySecurity(0)).toBe(0);
    expect(displaySecurity(-0.3)).toBe(-0.3);
    expect(secBand(0.45)).toBe('high');
    expect(secBand(0.44)).toBe('low');
    expect(secBand(-0.01)).toBe('null');
  });
  it('rejects a file of another format and skips broken rows', () => {
    expect(() => readAgentData({ format: 2 })).toThrow();
    expect(readAgentData({ format: 1, agents: [[1, 'x', 2, null, 1, 2, 0, null, null], ['bad'], [3]] }).agents).toHaveLength(1);
  });
});
