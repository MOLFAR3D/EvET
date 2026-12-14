import type { Hub } from '../core/types';
import { EsiClient } from './esi';
import { scanRegion, type ScanProgress, type Snapshot } from './scan';

export type ScanMessage = { type: 'progress'; progress: ScanProgress } | { type: 'done'; snapshot: Snapshot } | { type: 'error'; message: string };

const post = (m: ScanMessage) => self.postMessage(m);

// Parsing 400 pages of orders would freeze the page, so it happens here. Cancelling means terminating the worker.
self.onmessage = async (e: MessageEvent<Hub>) => {
  try {
    const snapshot = await scanRegion(new EsiClient({ concurrency: 12 }), e.data, { onProgress: (progress) => post({ type: 'progress', progress }) });
    post({ type: 'done', snapshot });
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
