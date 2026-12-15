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
export function bootSound(play: BootPlay): () => void {
  const Ctx = typeof window !== 'undefined' ? (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext) : undefined;
  if (!Ctx || play === 'none') return () => undefined;
  let ctx: AudioContext;
  try {
    ctx = new Ctx();
  } catch {
    return () => undefined;
  }
  const close = () => void ctx.close().catch(() => undefined);
  const run = () => {
    const t = ctx.currentTime + 0.02;
    const master = ctx.createGain();
    master.gain.value = 0.5;
    master.connect(ctx.destination);
    const long = play === 'full' ? 2.2 : 0.9;
    // Low swell.
    const low = ctx.createOscillator();
    const lowGain = ctx.createGain();
    low.type = 'sine';
    low.frequency.setValueAtTime(55, t);
    low.frequency.exponentialRampToValueAtTime(82, t + long);
    lowGain.gain.setValueAtTime(0.0001, t);
    lowGain.gain.exponentialRampToValueAtTime(0.08, t + long * 0.4);
    lowGain.gain.exponentialRampToValueAtTime(0.0001, t + long);
    low.connect(lowGain).connect(master);
    low.start(t);
    low.stop(t + long + 0.05);
    // Sweep with the scan line.
    if (play === 'full') {
      const noise = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.7), ctx.sampleRate);
      const data = noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      const src = ctx.createBufferSource();
      src.buffer = noise;
      const band = ctx.createBiquadFilter();
      band.type = 'bandpass';
      band.Q.value = 6;
      band.frequency.setValueAtTime(400, t + 0.3);
      band.frequency.exponentialRampToValueAtTime(3200, t + 0.95);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t + 0.3);
      g.gain.exponentialRampToValueAtTime(0.025, t + 0.55);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 1);
      src.connect(band).connect(g).connect(master);
      src.start(t + 0.3);
    }
    // Chime with the mark.
    const at = t + (play === 'full' ? 1.3 : 0.3);
    for (const [f, v] of [[880, 0.035], [1320, 0.018]] as const) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(v, at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 1.2);
      o.connect(g).connect(master);
      o.start(at);
      o.stop(at + 1.25);
    }
  };
  if (ctx.state === 'running') run();
  else void ctx.resume().then(() => (ctx.state === 'running' ? run() : close()), close);
  const end = setTimeout(close, 4000);
  return () => {
    clearTimeout(end);
    setTimeout(close, 1500);
  };
}
