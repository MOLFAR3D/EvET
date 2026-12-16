// Start-up sequence: which version of it to play. Pure: the device facts come in as parameters.

export type BootMode = 'auto' | 'full' | 'minimal' | 'off';
export type BootPlay = 'full' | 'minimal' | 'still' | 'none';

export interface BootPrefs {
  mode: BootMode;
  /** Off by default: a sound must never surprise the player. */
  sound: boolean;
  /** Version that last played the full sequence, for «auto». */
  fullFor: string | null;
  /** Sound volume from 0 to 1. */
  volume: number;
}

export const DEFAULT_BOOT: BootPrefs = { mode: 'auto', sound: false, fullFor: null, volume: 0.6 };

export const BOOT_MODE_LABELS: Record<BootMode, string> = {
  auto: 'Автоматично: CINEMATIC вперше й після оновлення, далі QUICK',
  full: 'CINEMATIC: повна, близько 3 с, щоразу',
  minimal: 'QUICK: лише знак, менше секунди',
  off: 'INSTANT: без заставки',
};

export function readBootPrefs(v: unknown): BootPrefs {
  const r = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return {
    mode: (['auto', 'full', 'minimal', 'off'] as const).includes(r.mode as BootMode) ? (r.mode as BootMode) : 'auto',
    sound: r.sound === true,
    fullFor: typeof r.fullFor === 'string' && r.fullFor.length < 40 ? r.fullFor : null,
    volume: typeof r.volume === 'number' && Number.isFinite(r.volume) ? Math.min(1, Math.max(0, r.volume)) : DEFAULT_BOOT.volume,
  };
}

/**
 * What to play at start. Reduced motion never gets movement: only a still frame that fades. «auto» plays the
 * full sequence once per version and the short one after that.
 */
export function bootPlan(p: BootPrefs, o: { version: string; reducedMotion: boolean; preview?: boolean }): BootPlay {
  if (p.mode === 'off' && !o.preview) return 'none';
  const wanted: BootPlay = o.preview ? 'full' : p.mode === 'full' ? 'full' : p.mode === 'minimal' ? 'minimal' : p.fullFor === o.version ? 'minimal' : 'full';
  return o.reducedMotion ? 'still' : wanted;
}

/**
 * The five phases of the full sequence (AWAKENING V2), in seconds. Animation and sound both follow this table.
 * The hand-over starts with TRANSITION, so the screen is gone at the end of it.
 */
export const BOOT_PHASES = [
  { id: 'dormant', at: 0, length: 0.4 },
  { id: 'signal', at: 0.4, length: 0.6 },
  { id: 'core', at: 1.0, length: 0.8 },
  { id: 'online', at: 1.8, length: 0.7 },
  { id: 'transition', at: 2.5, length: 0.5 },
] as const;

/** Milliseconds each play takes before the hand-over, if the application is already ready. */
export const BOOT_TIMING: Record<BootPlay, number> = { full: 2500, minimal: 800, still: 500, none: 0 };
