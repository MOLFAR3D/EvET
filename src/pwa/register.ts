import { createStore } from '../state/store';

/** Chrome's install prompt. Not in the DOM typings. */
interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export interface PwaState {
  /** The browser can install the application now, see install(). */
  canInstall: boolean;
  /** Running as an installed application window. */
  installed: boolean;
  /** A new version is downloaded and waits for the player's agreement. */
  updateReady: boolean;
  online: boolean;
  /** The service worker works and the application starts without the network. */
  offlineReady: boolean;
}

const standalone = () => typeof matchMedia !== 'undefined' && (matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: window-controls-overlay)').matches);

export const pwa = createStore<PwaState>({
  canInstall: false,
  installed: standalone(),
  updateReady: false,
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
  offlineReady: false,
});
const patch = (p: Partial<PwaState>) => pwa.set((s) => ({ ...s, ...p }));

let deferred: InstallPromptEvent | null = null;
let waiting: ServiceWorker | null = null;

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
    w.addEventListener('statechange', () => {
      if (w.state === 'installed' && sw.controller) {
        waiting = w;
        patch({ updateReady: true });
      }
      if (w.state === 'activated') patch({ offlineReady: true });
    });
  };
  void sw.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL }).then((reg) => {
    if (reg.active) patch({ offlineReady: true });
    if (reg.waiting && sw.controller) {
      waiting = reg.waiting;
      patch({ updateReady: true });
    }
    if (reg.installing) watch(reg.installing);
    reg.addEventListener('updatefound', () => reg.installing && watch(reg.installing));
    // A tab left open for days still learns about new versions.
    setInterval(() => document.visibilityState === 'visible' && void reg.update().catch(() => undefined), 60 * 60_000);
  }).catch(() => undefined);
}
