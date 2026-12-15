// Global search over static data and a made-up journal.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readIndustry } from '../src/core/industry';
import { emptyOperation } from '../src/core/operations';
import { Sde, type SdeFile } from '../src/core/sde';
import { globalSearch } from '../src/core/search';

const sde = new Sde(JSON.parse(readFileSync('public/sde.json', 'utf8')) as SdeFile);
const ind = readIndustry(JSON.parse(readFileSync('public/industry.json', 'utf8')));
const industry = { buildable: (id: number) => ind.byProduct.has(id), piTier: (id: number) => ind.pi.tier.get(id) ?? null, names: ind.names };
const ops = [{ ...emptyOperation('manufacturing', 0), output: 'Rifter × 3', notes: 'test record' }];
const run = (q: string, withIndustry = true) => globalSearch(q, { sde, operations: ops, date: () => 'd', industry: withIndustry ? industry : undefined });

describe('global search', () => {
  it('finds a wormhole by its code first', () => {
    expect(run('C247')[0]).toMatchObject({ kind: 'wormhole', label: 'C247' });
  });
  it('finds items in English and by their official Russian name', () => {
    expect(run('Tritanium').some((h) => h.kind === 'item' && h.typeId === 34)).toBe(true);
    expect(run('Планетология').some((h) => h.typeId === 2406)).toBe(true);
  });
  it('offers manufacturing only with industry data', () => {
    expect(run('Rifter').some((h) => h.kind === 'blueprint')).toBe(true);
    expect(run('Rifter', false).some((h) => h.kind === 'blueprint')).toBe(false);
  });
  it('finds ore, gas sites, planetary commodities and journal records', () => {
    expect(run('Veldspar').some((h) => h.kind === 'ore')).toBe(true);
    expect(run('Sister').some((h) => h.kind === 'gas-site' || h.kind === 'site')).toBe(true);
    expect(run('Coolant').some((h) => h.kind === 'pi' && h.sub === 'P2')).toBe(true);
    expect(run('Noble Gas').some((h) => h.kind === 'pi' && h.sub === 'P0')).toBe(true);
    expect(run('test record').some((h) => h.kind === 'journal')).toBe(true);
  });
  it('ignores one letter and bounds the list', () => {
    expect(run('a')).toEqual([]);
    expect(run('Ar').length).toBeLessThanOrEqual(24);
  });
});
