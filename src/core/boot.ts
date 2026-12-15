// Start-up sequence: which version of it to play. Pure: the device facts come in as parameters.

export type BootMode = 'auto' | 'full' | 'minimal' | 'off';
export type BootPlay = 'full' | 'minimal' | 'still' | 'none';

export interface BootPrefs {
  mode: BootMode;
  /** Off by default: a sound must never surprise the player. */
  sound: boolean;
  /** Version that last played the full sequence, for «auto». */
  fullFor: string | null;
}

export const DEFAULT_BOOT: BootPrefs = { mode: 'auto', sound: false, fullFor: null };

export const BOOT_MODE_LABELS: Record<BootMode, string> = {
  auto: 'Автоматично: повна вперше й після оновлення, далі коротка',
  full: 'Повна, щоразу',
  minimal: 'Коротка',
  off: 'Вимкнена',
};

export function readBootPrefs(v: unknown): BootPrefs {
  const r = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return {
    mode: (['auto', 'full', 'minimal', 'off'] as const).includes(r.mode as BootMode) ? (r.mode as BootMode) : 'auto',
    sound: r.sound === true,
    fullFor: typeof r.fullFor === 'string' && r.fullFor.length < 40 ? r.fullFor : null,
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

/** Milliseconds each play takes before the hand-over, if the application is already ready. */
export const BOOT_TIMING: Record<BootPlay, number> = { full: 2600, minimal: 900, still: 500, none: 0 };
