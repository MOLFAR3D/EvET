// Stored data from older versions and broken values must read without errors and keep what is valid.
import { describe, expect, it } from 'vitest';
import { readMiningPrefs } from '../src/state/app';
import { readIndustryPrefs } from '../src/state/industry';

const junk: unknown[] = [null, undefined, 'text', 42, [], { crystal: 'Z9', boost: 'x', rigs: 'a', implants: [1e30] }];

describe('stored preferences from older versions', () => {
  it('reads mining prefs saved before boosts and crystals with defaults', () => {
    const old = { oreKind: 'mercoxit', shipId: 17478, moduleId: 0, count: 2, upgrades: [], skills: { Mining: 5, Astrogeology: 9 } };
    const r = readMiningPrefs(old);
    expect(r.oreKind).toBe('mercoxit');
    expect(r.count).toBe(2);
    expect(r.skills).toEqual({ Mining: 5 });
    expect(r.crystal).toBe('A2');
    expect(r.boost.on).toBe(false);
    expect(readMiningPrefs({ ...old, crystal: '' }).crystal).toBe('');
    expect(readMiningPrefs({ ...old, crystal: 'B1' }).crystal).toBe('B1');
  });

  it('reads industry prefs saved before slot and player time with zero cost', () => {
    const r = readIndustryPrefs({ runs: 3, me: 10, te: 20, refinery: { kind: 'tatara', implant: 2 } });
    expect(r).toMatchObject({ runs: 3, slotHourIsk: 0, playerHourIsk: 0, activeMinutes: 5 });
    expect(readIndustryPrefs({ playerHourIsk: -5, activeMinutes: 1e9 })).toMatchObject({ playerHourIsk: 0, activeMinutes: 5 });
  });

  it('never throws on broken values', () => {
    for (const v of junk) {
      expect(() => readMiningPrefs(v)).not.toThrow();
      expect(() => readIndustryPrefs(v)).not.toThrow();
    }
    expect(readMiningPrefs({ crystal: 'Z9' }).crystal).toBe('A2');
  });
});
