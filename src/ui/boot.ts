// The start-up sequence: plain DOM and CSS animations, so it runs while React and the data load, and costs
// nothing once it is gone. Statuses show only what is known: nothing here claims ESI, login or market data.

import { BOOT_TIMING, bootPlan, readBootPrefs, type BootPlay, type BootPrefs } from '../core/boot';
import { BRAND, STORAGE } from '../core/brand';
import { localStore } from '../state/store';

export const bootStore = localStore<BootPrefs>('nexora.boot', readBootPrefs);

type Line = 'system' | 'interface' | 'modules';
type State = 'wait' | 'ok' | 'fail';
const LINES: [Line, string][] = [
  ['system', 'SYSTEM INITIALIZATION'],
  ['interface', 'ESTABLISHING NEURAL INTERFACE'],
  ['modules', 'LOADING INTELLIGENCE MODULES'],
];
const STATE_TEXT: Record<Line, Record<State, string>> = {
  system: { wait: '…', ok: 'OK', fail: 'ПОМИЛКА' },
  // The local databases of this device: the only «interface» that can be checked before the app starts.
  interface: { wait: '…', ok: 'ЛОКАЛЬНІ ДАНІ', fail: 'СХОВИЩЕ НЕДОСТУПНЕ' },
  modules: { wait: '…', ok: 'ГОТОВО', fail: 'ПОМИЛКА' },
};

const MARK = '<svg class="boot-mark" viewBox="0 0 24 24" aria-hidden="true"><path class="s1" pathLength="1" d="M4.500 21V3l5 6"/><path class="s2" pathLength="1" d="M19.500 3v18l-5-6"/><path class="dia" d="m12 8.500 3.500 3.500-3.500 3.500L8.500 12z"/></svg>';

export interface BootHandle {
  /** Marks one start-up step; the sequence waits for «modules» before it hands over. */
  status(line: Line, state: State): void;
  /** The application has rendered under the overlay. */
  ready(): void;
}

const NOOP: BootHandle = { status: () => undefined, ready: () => undefined };
let current: HTMLElement | null = null;

/** The system setting, or «Без анімацій» in NEXORA (read raw: the settings store is not loaded yet). */
function reducedMotion(): boolean {
  if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) return true;
  try {
    return (JSON.parse(localStorage.getItem(STORAGE.settings) ?? 'null') as { reduceMotion?: unknown } | null)?.reduceMotion === true;
  } catch {
    return false;
  }
}

/** Starts the sequence over the page. Returns a no-op handle when it is switched off or already running. */
export function playBoot(o: { preview?: boolean } = {}): BootHandle {
  if (current || typeof document === 'undefined') return NOOP;
  const prefs = bootStore.get();
  const play: BootPlay = bootPlan(prefs, { version: BRAND.version, reducedMotion: reducedMotion(), preview: o.preview });
  if (play === 'none') return NOOP;
  if (play === 'full' && !o.preview && prefs.mode === 'auto') bootStore.set({ ...prefs, fullFor: BRAND.version });

  const el = document.createElement('div');
  el.className = `boot-seq ${play}`;
  el.setAttribute('role', 'status');
  el.setAttribute('aria-label', `${BRAND.name} запускається`);
  el.innerHTML = `
    <div class="boot-grid"></div><div class="boot-core"></div>${play === 'full' ? '<div class="boot-scan"></div>' + '<i class="boot-dot"></i>'.repeat(18) : ''}
    <div class="boot-frame"><span></span><span></span><span></span><span></span></div>
    <div class="boot-center">${MARK}
      <h1 class="boot-name">${[...BRAND.name].map((c, i) => `<span style="--i:${i}">${c}</span>`).join('')}</h1>
      <p class="boot-sub">NEW EDEN INTELLIGENCE SYSTEM</p>
      <p class="boot-motto">${BRAND.tagline.replace(/\.$/, "")}</p>
    </div>
    <ol class="boot-lines">${LINES.map(([k, t], i) => `<li data-line="${k}" style="--i:${i}"><span>${t}</span><b data-state="wait">…</b></li>`).join('')}</ol>
    <p class="boot-net" hidden>OFFLINE MODE · локальні довідники</p>
    <button type="button" class="boot-skip">Пропустити</button>`;
  // Particles get their places once, not per frame.
  el.querySelectorAll<HTMLElement>('.boot-dot').forEach((d, i) => {
    d.style.setProperty('--x', `${(i * 37 + 11) % 100}%`);
    d.style.setProperty('--y', `${(i * 61 + 23) % 100}%`);
    d.style.setProperty('--d', `${(i % 6) * 0.35}s`);
  });
  if (typeof navigator !== 'undefined' && navigator.onLine === false) el.querySelector<HTMLElement>('.boot-net')!.hidden = false;
  document.body.append(el);
  current = el;
  document.documentElement.classList.add('booting');

  const started = performance.now();
  let modulesDone = !!o.preview;
  let appReady = !!o.preview;
  let leaving = false;
  const timers: number[] = [];
  const stopSound = prefs.sound ? bootSound(play) : () => undefined;

  const set = (line: Line, state: State) => {
    const b = el.querySelector<HTMLElement>(`[data-line="${line}"] b`);
    if (!b) return;
    b.dataset.state = state;
    b.textContent = STATE_TEXT[line][state];
  };
  const leave = () => {
    if (leaving) return;
    leaving = true;
    timers.forEach(clearTimeout);
    el.classList.add('out');
    document.documentElement.classList.remove('booting');
    document.documentElement.classList.add('awaken');
    const done = () => {
      el.remove();
      if (current === el) current = null;
      stopSound();
      setTimeout(() => document.documentElement.classList.remove('awaken'), 900);
    };
    el.addEventListener('transitionend', done, { once: true });
    timers.push(window.setTimeout(done, 700));
  };
  const maybeLeave = () => {
    if (leaving || !modulesDone || !appReady) return;
    const left = BOOT_TIMING[play] - (performance.now() - started);
    if (left <= 0) leave();
    else timers.push(window.setTimeout(leave, left));
  };
  const skip = (e: Event) => {
    e.preventDefault();
    if (modulesDone && appReady) leave();
    else el.classList.add('skipped');
  };
  el.addEventListener('click', skip);
  const onKey = (e: KeyboardEvent) => {
    if (!current) return document.removeEventListener('keydown', onKey);
    if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') skip(e);
  };
  document.addEventListener('keydown', onKey);

  set('system', 'ok');
  if (o.preview) {
    set('interface', 'ok');
    set('modules', 'ok');
    maybeLeave();
  }
  return {
    status(line, state) {
      set(line, state);
      if (line === 'modules' && state !== 'wait') {
        modulesDone = true;
        // A failure is shown by the error screen under the overlay: get out of its way at once.
        if (state === 'fail') {
          appReady = true;
          leave();
        }
        if (el.classList.contains('skipped') && appReady) leave();
        maybeLeave();
      }
    },
    ready() {
      appReady = true;
      if (el.classList.contains('skipped') && modulesDone) leave();
      maybeLeave();
    },
  };
}

/**
 * A short, quiet start sound made on the fly: a low swell, a filtered sweep with the scan and a soft chime with
 * the mark. Browsers may refuse sound before the player touches the page: then it stays silent.
 */
/** Length in seconds of the sound graph for a play kind. */
export const SOUND_LENGTH = { full: 2.8, minimal: 1.6, still: 1.6, none: 0 } as const;

/**
 * Schedules the start-up sound on any audio context, so the same graph can be
 * rendered offline for loudness checks. Levels and pitches are chosen for
 * phone speakers, which barely reproduce anything below ~150 Hz.
 */
export function scheduleBootSound(ctx: BaseAudioContext, play: BootPlay, t: number): void {
  if (play === 'none') return;
  const full = play === 'full';
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -10;
  limiter.knee.value = 6;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.25;
  const master = ctx.createGain();
  master.gain.value = 0.9;
  limiter.connect(master).connect(ctx.destination);

  const env = (g: GainNode, start: number, peak: number, rise: number, end: number) => {
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(peak, start + rise);
    g.gain.exponentialRampToValueAtTime(0.0001, end);
  };
  const tone = (type: OscillatorType, f0: number, f1: number, start: number, end: number, peak: number, rise: number) => {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, start);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, start + (end - start) * 0.8);
    env(g, start, peak, rise, end);
    o.connect(g).connect(limiter);
    o.start(start);
    o.stop(end + 0.05);
  };

  // Power-up swell: a rising chord of soft triangles in the range phones can play.
  const swell = full ? 1.5 : 0.5;
  for (const [f, v] of [[110, 0.16], [165, 0.12], [220, 0.1], [330, 0.06]] as const) tone('triangle', f, f * 1.5, t, t + swell, v, swell * 0.7);

  // Scan sweep with the scan line.
  if (full) {
    const len = 0.9;
    const noise = ctx.createBuffer(1, Math.floor(ctx.sampleRate * len), ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.Q.value = 4;
    band.frequency.setValueAtTime(600, t + 0.25);
    band.frequency.exponentialRampToValueAtTime(4000, t + 0.25 + len * 0.85);
    const g = ctx.createGain();
    env(g, t + 0.25, 0.35, 0.3, t + 0.25 + len);
    src.connect(band).connect(g).connect(limiter);
    src.start(t + 0.25);
  }

  // Chime when the mark locks in.
  const at = t + (full ? 1.3 : 0.35);
  for (const [f, v] of [[880, 0.3], [1320, 0.14], [1760, 0.07]] as const) tone('sine', f, f, at, at + 1.4, v, 0.015);
}

let unlockPending: (() => void) | null = null;

/**
 * Plays the start-up sound. Inside a click or key handler it always starts.
 * At launch the browser may hold audio back until the first touch: then the
 * chime plays on the first touch while the boot screen is still shown.
 */
export function bootSound(play: BootPlay): () => void {
  const Ctx = typeof window !== 'undefined' ? (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext) : undefined;
  if (!Ctx || play === 'none') return () => undefined;
  let ctx: AudioContext;
  try {
    ctx = new Ctx();
  } catch {
    return () => undefined;
  }
  let closed = false;
  let started = false;
  const close = () => {
    if (closed) return;
    closed = true;
    removeUnlock();
    void ctx.close().catch(() => undefined);
  };
  let endTimer = 0;
  const run = (kind: BootPlay) => {
    if (started || closed) return;
    started = true;
    removeUnlock();
    scheduleBootSound(ctx, kind, ctx.currentTime + 0.03);
    clearTimeout(endTimer);
    endTimer = window.setTimeout(close, (SOUND_LENGTH[kind] + 0.5) * 1000);
  };
  const onGesture = () => {
    void ctx.resume().then(() => run('minimal'), close);
  };
  const removeUnlock = () => {
    if (unlockPending !== remove) return;
    unlockPending = null;
    remove();
  };
  const remove = () => {
    window.removeEventListener('pointerdown', onGesture, true);
    window.removeEventListener('keydown', onGesture, true);
  };
  if (ctx.state === 'running') run(play);
  else {
    unlockPending?.();
    unlockPending = remove;
    window.addEventListener('pointerdown', onGesture, true);
    window.addEventListener('keydown', onGesture, true);
    void ctx.resume().then(() => {
      if (ctx.state === 'running') run(play);
    }, () => undefined);
    // Give up if nobody touches the page while it starts.
    endTimer = window.setTimeout(close, 6000);
  }
  return () => {
    // The boot screen has gone: drop a pending unlock, let a playing sound finish.
    // A tap on "Пропустити" may be the unlocking gesture, so wait a moment.
    if (!started) window.setTimeout(() => { if (!started) close(); }, 500);
  };
}
