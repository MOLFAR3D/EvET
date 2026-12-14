import { describe, expect, it } from 'vitest';
import { SOURCES } from '../src/core/intel/common';
import { virusOf } from '../src/core/intel/hacking';
import { searchReference } from '../src/core/intel/search';
import { SIGNATURES } from '../src/core/intel/signatures';
import { findSites, SITES } from '../src/core/intel/sites';
import { destinationText, originText, sizeOf, WORMHOLES } from '../src/core/intel/wormholes';
import { totalLoot, valueLoot } from '../src/core/loot';
import { emptyBook } from '../src/core/orderIndex';
import { Sde } from '../src/core/sde';
import { DEFAULT_SETTINGS } from '../src/core/settings';
import type { BookEntry, Level } from '../src/core/types';

const book = (buys: Level[], sells: Level[]): BookEntry => ({ book: { ...emptyBook(1), buys, sells }, fetchedAt: 0, lastModified: 0, expires: 0 });

describe('site reference', () => {
  it('has unique ids and a known source for every entry', () => {
    expect(new Set(SITES.map((s) => s.id)).size).toBe(SITES.length);
    for (const s of SITES) expect(SOURCES[s.source]).toBeDefined();
    for (const s of SIGNATURES) expect(SOURCES[s.source]).toBeDefined();
  });
  it('finds a pirate site by the full scanner name with any faction', () => {
    expect(findSites('Ruined Angel Temple Site').map((s) => s.name)).toEqual(['Ruined (фракція) Temple Site']);
    expect(findSites('Local Guristas Data Terminal').map((s) => s.name)).toEqual(['Local (фракція) Data Terminal']);
    expect(findSites('Central Blood Raider Survey Site')).toHaveLength(1);
  });
  it('warns about sites that only look like hacking sites', () => {
    for (const name of ['Superior Sansha Covert Research Facility', 'Besieged Covert Research Facility', 'Unsecured Frontier Database', 'Forgotten Core Data Field', 'Superior Sleeper Cache']) {
      const found = findSites(name);
      expect(found, name).toHaveLength(1);
      expect(found[0]!.threat, name).toBe('danger');
      expect(found[0]!.unarmed, name).toBe('no');
    }
  });
  it('never calls a place safe', () => {
    expect(JSON.stringify(SITES)).not.toMatch(/цілком безпечн|повністю безпечн/i);
    for (const s of SITES.filter((x) => x.threat === 'calm')) expect(s.hazard.length).toBeGreaterThan(10);
  });
  it('returns nothing for an unknown name', () => expect(findSites('Qwerty Station')).toHaveLength(0));
});

describe('wormholes', () => {
  const of = (code: string) => WORMHOLES.find((w) => w.code === code)!;
  it('keeps values of the static data export', () => {
    expect(of('B274')).toMatchObject({ target: 7, lifetime: 24, totalMass: 2_000_000, jumpMass: 375_000, from: 'C2' });
    expect(destinationText(of('B274'))).toBe('Highsec');
    expect(originText(of('N944'))).toBe('Lowsec, Nullsec');
  });
  it('derives the hull size from the jump mass', () => {
    expect([5_000, 62_000, 375_000, 1_000_000, 2_000_000].map((m) => sizeOf(m).id)).toEqual(['small', 'medium', 'large', 'xlarge', 'xlarge']);
  });
  it('is found by code, and K162 is explained instead of guessed', () => {
    expect(searchReference('b274').wormholes).toHaveLength(1);
    const k = searchReference('K162');
    expect(k.wormholes).toHaveLength(0);
    expect(k.other[0]!.title).toBe('K162');
  });
});

it('adds up virus coherence and strength', () => expect(virusOf(40, 20, 3, 5, 1)).toEqual({ coherence: 80, strength: 25 }));

describe('loot valuation', () => {
  const s = DEFAULT_SETTINGS; // 7.5% tax, 2.4% broker
  const x = { typeId: 1, name: 'A', volume: 0.01, history: null };
  it('walks down the buy orders and takes the tax', () => {
    const r = valueLoot({ ...x, qty: 15, book: book([[100_000, 10, 1], [90_000, 10, 1]], [[120_000, 5, 1]]) }, s);
    expect(r.grossNow).toBeCloseTo(1_450_000);
    expect(r.netNow).toBeCloseTo(1_341_250);
    expect(r.netOrder).toBeCloseTo(15 * 120_000 * 0.901);
    expect(r.relevantUnits).toBe(10);
  });
  it('counts only what visible buyers take', () => {
    const r = valueLoot({ ...x, qty: 50, book: book([[100, 10, 1]], []) }, s);
    expect(r).toMatchObject({ soldNow: 10, grossNow: 1000, grossOrder: null });
    expect(r.warnings.length).toBeGreaterThan(1);
  });
  it('charges the 100 ISK minimum broker fee on a cheap order', () => {
    expect(valueLoot({ ...x, qty: 1, book: book([], [[1000, 5, 1]]) }, s).netOrder).toBeCloseTo(825);
  });
  it('does not invent a price without data', () => {
    const t = totalLoot([valueLoot({ ...x, qty: 1, book: null }, s), valueLoot({ ...x, qty: 1, book: book([], []) }, s)]);
    expect(t).toMatchObject({ grossNow: 0, grossOrder: 0, noData: 1, noBuyers: 1, noSellers: 1 });
  });
});

it('recognises Russian item names and keeps English ones first', () => {
  const sde = new Sde({ builtAt: '', source: '', hubs: [], groups: [], types: [[1, 'Diplomacy', 1, 0.01], [2, 'Other', 1, 1]], ru: [[1, 'Дипломатические отношения'], [2, 'Diplomacy']] });
  expect(sde.find('дипломатические отношения')!.id).toBe(1);
  expect(sde.find('Diplomacy')!.id).toBe(1);
  expect(sde.search('дипл').map((t) => t.name)).toEqual(['Diplomacy']);
});
