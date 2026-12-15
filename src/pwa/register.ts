import { createStore } from '../state/store';

/** Chrome's install prompt. Not in the DOM typings. */
interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export type UpdateCheck = 'latest' | 'found' | 'error' | 'unsupported';

export interface PwaState {
  /** The browser can install the application now, see install(). */
  canInstall: boolean;
  /** Running as an installed application window. */
  installed: boolean;
  /** A new version is downloaded and waits for the player's agreement. */
  updateReady: boolean;
  /** A new version is being downloaded. */
  updating: boolean;
  /** Result of the last update check, for the settings page. */
  lastCheck: { at: number; result: UpdateCheck } | null;
  online: boolean;
  /** The service worker works and the application starts without the network. */
  offlineReady: boolean;
}

const standalone = () => typeof matchMedia !== 'undefined' && (matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: window-controls-overlay)').matches);

export const pwa = createStore<PwaState>({
  canInstall: false,
  installed: standalone(),
  updateReady: false,
  updating: false,
  lastCheck: null,
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
  offlineReady: false,
});
const patch = (p: Partial<PwaState>) => pwa.set((s) => ({ ...s, ...p }));

let deferred: InstallPromptEvent | null = null;
let waiting: ServiceWorker | null = null;
let registration: ServiceWorkerRegistration | null = null;
let lastAuto = 0;
/** Open windows look for a new version this often, and when they come back on screen. */
export const UPDATE_EVERY = 15 * 60_000;
const UPDATE_ON_RETURN = 5 * 60_000;

/** Asks the server for a newer worker. The banner appears once the new version is downloaded. */
export async function checkForUpdate(): Promise<UpdateCheck> {
  const done = (result: UpdateCheck) => {
    patch({ lastCheck: { at: Date.now(), result } });
    return result;
  };
  if (!registration) return done('unsupported');
  if (pwa.get().updateReady) return done('found');
  try {
    await registration.update();
  } catch {
    return done('error');
  }
  return done(registration.installing || registration.waiting ? 'found' : 'latest');
}

function autoCheck(force = false): void {
  if (!registration || pwa.get().updateReady || !navigator.onLine || document.visibilityState !== 'visible') return;
  if (!force && Date.now() - lastAuto < UPDATE_ON_RETURN) return;
  lastAuto = Date.now();
  void registration.update().catch(() => undefined);
}

export async function install(): Promise<boolean> {
  if (!deferred) return false;
  const e = deferred;
  deferred = null;
  patch({ canInstall: false });
  await e.prompt();
  return (await e.userChoice).outcome === 'accepted';
}

/** Switches to the waiting version. The page reloads once the new worker takes over. */
export function applyUpdate(): void {
  waiting?.postMessage({ type: 'SKIP_WAITING' });
}

export function startPwa(): void {
  addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as InstallPromptEvent;
    patch({ canInstall: true });
  });
  addEventListener('appinstalled', () => {
    deferred = null;
    patch({ canInstall: false, installed: true });
  });
  addEventListener('online', () => patch({ online: true }));
  addEventListener('offline', () => patch({ online: false }));
  matchMedia('(display-mode: standalone)').addEventListener('change', () => patch({ installed: standalone() }));

  // Only the build has a worker: in development it would serve stale modules.
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const sw = navigator.serviceWorker;
  let reloading = false;
  // The first install also changes the controller, and that needs no reload: the page is the same version.
  let controlled = !!sw.controller;
  sw.addEventListener('controllerchange', () => {
    if (!controlled) {
      controlled = true;
      return;
    }
    if (reloading) return;
    reloading = true;
    location.reload();
  });
  const watch = (w: ServiceWorker) => {
    if (sw.controller) patch({ updating: true });
    w.addEventListener('statechange', () => {
      if (w.state === 'installed' && sw.controller) {
        waiting = w;
        patch({ updateReady: true, updating: false });
      }
      if (w.state === 'redundant') patch({ updating: false });
      if (w.state === 'activated') patch({ offlineReady: true, updating: false });
    });
  };
  void sw.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL }).then((reg) => {
    registration = reg;
    lastAuto = Date.now();
    if (reg.active) patch({ offlineReady: true });
    if (reg.waiting && sw.controller) {
      waiting = reg.waiting;
      patch({ updateReady: true });
    }
    if (reg.installing) watch(reg.installing);
    reg.addEventListener('updatefound', () => reg.installing && watch(reg.installing));
    // A window left open still learns about new versions: on a timer and whenever it comes back on screen.
    setInterval(() => autoCheck(true), UPDATE_EVERY);
    document.addEventListener('visibilitychange', () => autoCheck());
    addEventListener('focus', () => autoCheck());
    addEventListener('online', () => autoCheck(true));
  }).catch(() => undefined);
}
