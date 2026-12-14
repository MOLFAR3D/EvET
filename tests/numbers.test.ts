import { describe, expect, it } from 'vitest';
import { fmtPct, fmtPrice, fmtShort, plural } from '../src/core/format';
import { parseNumber } from '../src/core/parseNumber';

describe('number input', () => {
  it.each([
    ['30000000', 30_000_000], ['30 000 000', 30_000_000], ['30\u00a0000\u202f000', 30_000_000], ['30,000,000', 30_000_000], ['30.000.000', 30_000_000],
    ['7,5', 7.5], ['7.5', 7.5], ['1,234.56', 1234.56], ['1.234,56', 1234.56], ['30m', 30_000_000], ['1.5k', 1500], ['0', 0],
  ])('reads %s', (text, n) => expect(parseNumber(text)).toBe(n));
  it.each(['', 'abc', '-5', '1.2.3', '1,2,3', 'NaN', 'Infinity', '1e5'])('refuses %j', (text) => expect(parseNumber(text)).toBeNull());
});

describe('number output', () => {
  const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ');
  it('keeps exact prices and shortens large amounts', () => {
    expect(plain(fmtPrice(1_234_567))).toBe('1 234 567');
    expect(plain(fmtPrice(44.4))).toBe('44,40');
    expect(plain(fmtShort(30_700_000))).toBe('30,7 млн');
    expect(fmtPct(12.345)).toBe('12,3%');
    expect(fmtPrice(null)).toBe('—');
  });
  it('declines Ukrainian nouns', () => {
    const f = (n: number) => plural(n, 'предмет', 'предмети', 'предметів');
    expect([1, 2, 5, 11, 21, 22, 112].map(f)).toEqual(['предмет', 'предмети', 'предметів', 'предметів', 'предмет', 'предмети', 'предметів']);
  });
});
