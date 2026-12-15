import { describe, expect, it } from 'vitest';
import { dueSections } from '../src/core/autosync';

const rules = { location: { field: 'location', seconds: 60 }, wallet: { field: 'balance', seconds: 300 } };
const at = (t: number) => ({ value: 1, fetchedAt: t });

describe('automatic sync', () => {
  it('asks for everything without data', () => expect(dueSections(rules, ['location', 'wallet'], undefined, {}, 1_000_000)).toEqual(['location', 'wallet']));
  it('waits for each interval', () => {
    const data = { location: at(0), balance: at(0) };
    expect(dueSections(rules, ['location', 'wallet'], data, {}, 50_000)).toEqual([]);
    // The next one-minute tick lands just before 60 s after the stamp and must not skip a minute.
    expect(dueSections(rules, ['location', 'wallet'], data, {}, 59_200)).toEqual(['location']);
    expect(dueSections(rules, ['location', 'wallet'], data, {}, 60_000)).toEqual(['location']);
    expect(dueSections(rules, ['location', 'wallet'], data, {}, 300_000)).toEqual(['location', 'wallet']);
  });
  it('does not retry a failed section every minute', () => {
    expect(dueSections(rules, ['wallet'], {}, { wallet: 100_000 }, 200_000)).toEqual([]);
    expect(dueSections(rules, ['wallet'], {}, { wallet: 100_000 }, 390_000)).toEqual([]);
    expect(dueSections(rules, ['wallet'], {}, { wallet: 100_000 }, 400_000)).toEqual(['wallet']);
  });
  it('asks only for allowed sections', () => expect(dueSections(rules, ['wallet'], undefined, {}, 1_000_000)).toEqual(['wallet']));
  it('ignores a broken stamp', () => expect(dueSections(rules, ['location'], { location: { fetchedAt: 'x' } }, {}, 60_000)).toEqual(['location']));
});
