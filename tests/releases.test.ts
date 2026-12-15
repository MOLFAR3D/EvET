import { describe, expect, it } from 'vitest';
import { BRAND } from '../src/core/brand';
import { RELEASES } from '../src/ui/releases';

describe('release notes', () => {
  it('start with the current version and list each version once', () => {
    expect(RELEASES[0]!.version).toBe(BRAND.version);
    expect(new Set(RELEASES.map((r) => r.version)).size).toBe(RELEASES.length);
    for (const r of RELEASES) expect(r.items.length).toBeGreaterThan(0);
  });
});
