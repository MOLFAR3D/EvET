import { describe, expect, it } from 'vitest';
import { BOOT_TIMING, bootPlan, DEFAULT_BOOT, readBootPrefs } from '../src/core/boot';

describe('start-up sequence', () => {
  const v = '0.7.0-beta.1';
  it('plays the full sequence once per version in auto mode, then the short one', () => {
    expect(bootPlan(DEFAULT_BOOT, { version: v, reducedMotion: false })).toBe('full');
    expect(bootPlan({ ...DEFAULT_BOOT, fullFor: v }, { version: v, reducedMotion: false })).toBe('minimal');
    expect(bootPlan({ ...DEFAULT_BOOT, fullFor: '0.6.0' }, { version: v, reducedMotion: false })).toBe('full');
  });
  it('follows the chosen mode', () => {
    expect(bootPlan({ ...DEFAULT_BOOT, mode: 'full', fullFor: v }, { version: v, reducedMotion: false })).toBe('full');
    expect(bootPlan({ ...DEFAULT_BOOT, mode: 'minimal' }, { version: v, reducedMotion: false })).toBe('minimal');
    expect(bootPlan({ ...DEFAULT_BOOT, mode: 'off' }, { version: v, reducedMotion: false })).toBe('none');
  });
  it('never moves when reduced motion is asked for', () => {
    for (const mode of ['auto', 'full', 'minimal'] as const) expect(bootPlan({ ...DEFAULT_BOOT, mode }, { version: v, reducedMotion: true })).toBe('still');
    expect(bootPlan({ ...DEFAULT_BOOT, mode: 'off' }, { version: v, reducedMotion: true })).toBe('none');
  });
  it('previews even when switched off', () => {
    expect(bootPlan({ ...DEFAULT_BOOT, mode: 'off' }, { version: v, reducedMotion: false, preview: true })).toBe('full');
    expect(bootPlan({ ...DEFAULT_BOOT, mode: 'off' }, { version: v, reducedMotion: true, preview: true })).toBe('still');
  });
  it('keeps the full sequence near 2–3 seconds and the short one under a second', () => {
    expect(BOOT_TIMING.full).toBeGreaterThanOrEqual(2000);
    expect(BOOT_TIMING.full).toBeLessThanOrEqual(3000);
    expect(BOOT_TIMING.minimal).toBeLessThan(1000);
  });
  it('reads stored preferences safely, sound off by default', () => {
    expect(readBootPrefs(null)).toEqual(DEFAULT_BOOT);
    expect(readBootPrefs({ mode: 'loud', sound: 'yes', fullFor: 5 })).toEqual(DEFAULT_BOOT);
    expect(readBootPrefs({ mode: 'minimal', sound: true, fullFor: v })).toEqual({ mode: 'minimal', sound: true, fullFor: v });
    expect(DEFAULT_BOOT.sound).toBe(false);
  });
});
