// The start-up sequence: plain DOM and CSS animations, so it runs while React and the data load, and costs
// nothing once it is gone. Statuses show only what is known: nothing here claims ESI, login or market data.

import { BOOT_PHASES, BOOT_TIMING, bootPlan, DEFAULT_BOOT, readBootPrefs, type BootPlay, type BootPrefs } from '../core/boot';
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
    <p class="boot-mute" hidden>Звук вимкнено браузером · торкніться, щоб увімкнути</p>
    <button type="button" class="boot-skip">Пропустити</button>`;
  // Particles get their places once, not per frame.
  el.querySelectorAll<HTMLElement>('.boot-dot').forEach((d, i) => {
    d.style.setProperty('--x', `${(i * 37 + 11) % 100}%`);
    d.style.setProperty('--y', `${(i * 61 + 23) % 100}%`);
    d.style.setProperty('--d', `${(i % 6) * 0.06}s`);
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
  const mute = el.querySelector<HTMLElement>('.boot-mute')!;
  const stopSound = prefs.sound ? bootSound(play, { volume: prefs.volume, onBlocked: (b) => { mute.hidden = !b; } }) : () => undefined;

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

/** Length in seconds of the sound graph for a play kind. */
export const SOUND_LENGTH = { full: 3.2, minimal: 1.6, still: 1.6, none: 0 } as const;

/**
 * Schedules the start-up sound on any audio context, so the same graph can be rendered offline for loudness
 * checks. The full sound follows BOOT_PHASES: hum in DORMANT, a rising pulse and scan texture in SIGNAL,
 * resonance and assembling clicks in CORE, the NEXORA chord in ONLINE, release in TRANSITION. Levels and
 * pitches are chosen for phone speakers, which barely reproduce anything below ~150 Hz. Synthesized: no files.
 */
export function scheduleBootSound(ctx: BaseAudioContext, play: BootPlay, t: number, volume = DEFAULT_BOOT.volume): void {
  if (play === 'none' || volume <= 0) return;
  const full = play === 'full';
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -10;
  limiter.knee.value = 6;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.25;
  const master = ctx.createGain();
  master.gain.value = 1.5 * volume;
  limiter.connect(master).connect(ctx.destination);
  const P = Object.fromEntries(BOOT_PHASES.map((p) => [p.id, p.at])) as Record<(typeof BOOT_PHASES)[number]['id'], number>;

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
  const noise = (start: number, len: number, f0: number, f1: number, q: number, peak: number, rise: number) => {
    const buf = ctx.createBuffer(1, Math.max(1, Math.floor(ctx.sampleRate * len)), ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.Q.value = q;
    band.frequency.setValueAtTime(f0, start);
    if (f1 !== f0) band.frequency.exponentialRampToValueAtTime(f1, start + len * 0.85);
    const g = ctx.createGain();
    env(g, start, peak, rise, start + len);
    src.connect(band).connect(g).connect(limiter);
    src.start(start);
  };
  // The NEXORA chord: Cmaj9 voiced high enough for phone speakers.
  const chord = (at: number, len: number, scale: number) => {
    for (const [f, v] of [[261.63, 0.12], [392, 0.1], [523.25, 0.16], [659.25, 0.11], [987.77, 0.06], [1174.66, 0.04]] as const) tone('sine', f, f, at, at + len, v * scale, 0.03);
    tone('triangle', 130.81, 130.81, at, at + len * 0.8, 0.1 * scale, 0.05);
  };

  if (!full) {
    noise(t, 0.05, 2500, 2500, 2, 0.25, 0.005);
    tone('sine', 1760, 1760, t + 0.2, t + 0.9, 0.08, 0.01);
    chord(t + 0.25, 1.3, 0.8);
    return;
  }
  // 01 DORMANT: a low hum that grows out of silence.
  tone('triangle', 150, 165, t + P.dormant, t + P.core + 0.1, 0.12, 0.38);
  tone('sine', 220, 247, t + P.dormant + 0.1, t + P.core + 0.1, 0.06, 0.3);
  // 02 SIGNAL: a soft rising pulse and the scan texture moving with the scan line.
  tone('sine', 440, 880, t + P.signal, t + P.core + 0.05, 0.09, 0.45);
  noise(t + P.signal, 0.6, 600, 4200, 4, 0.3, 0.25);
  // 03 CORE: resonance building as the mark assembles, with a click for each fragment.
  for (const [f, v] of [[196, 0.1], [293.66, 0.08], [392, 0.06]] as const) tone('triangle', f, f * 1.0595, t + P.core, t + P.online + 0.15, v, 0.7);
  for (const dt of [0, 0.15, 0.55]) noise(t + P.core + dt, 0.04, 3200, 3200, 3, 0.35, 0.003);
  // 04 ONLINE: the signature chord with the name, ringing out through 05 TRANSITION.
  chord(t + P.online, 1.35, 1);
  tone('sine', 1567.98, 1567.98, t + P.online + 0.12, t + P.online + 1.1, 0.035, 0.02);
}

let unlockPending: (() => void) | null = null;

/**
 * Plays the start-up sound. Inside a click or key handler it always starts.
 * At launch the browser may hold audio back until the first touch: then the
 * chime plays on the first touch while the boot screen is still shown.
 */
export function bootSound(play: BootPlay, o: { volume?: number; onBlocked?: (blocked: boolean) => void } = {}): () => void {
  const volume = o.volume ?? bootStore.get().volume;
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
    o.onBlocked?.(false);
    scheduleBootSound(ctx, kind, ctx.currentTime + 0.03, volume);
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
    o.onBlocked?.(true);
    unlockPending?.();
    unlockPending = remove;
    window.addEventListener('pointerdown', onGesture, true);
    window.addEventListener('keydown', onGesture, true);
    void ctx.resume().then(() => {
      if (ctx.state === 'running') run(play);
      else o.onBlocked?.(true);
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
