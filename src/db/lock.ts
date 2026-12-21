const LOCK_NAME = 'shop-ledger-db-write-lock';
const CHANNEL_NAME = 'shop-ledger-tab-sync';

let inProcessQueue: Promise<unknown> = Promise.resolve();
let broadcastChannel: BroadcastChannel | null = null;
const listeners = new Set<() => void>();

function getChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  if (!broadcastChannel) {
    broadcastChannel = new BroadcastChannel(CHANNEL_NAME);
    broadcastChannel.onmessage = (ev) => {
      if (ev.data?.type === 'db-mutated') {
        listeners.forEach((cb) => cb());
      }
    };
  }
  return broadcastChannel;
}

export function subscribeCrossTabChanges(cb: () => void): () => void {
  getChannel();
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function notifyDataChanged(localOnly = false): void {
  listeners.forEach((cb) => cb());
  if (!localOnly) {
    try {
      getChannel()?.postMessage({ type: 'db-mutated', at: Date.now() });
    } catch {
      // ignore if channel closed
    }
  }
}

/**
 * Serializes all DB write operations across tabs (Web Locks API) and within the same tab.
 * Prevents concurrent stock deductions or invoice number collisions across open tabs.
 */
export async function withWriteLock<T>(fn: () => Promise<T>): Promise<T> {
  const runInProcess = () => {
    const next = inProcessQueue.then(fn, fn);
    inProcessQueue = next.catch(() => undefined);
    return next;
  };

  if (typeof navigator !== 'undefined' && navigator.locks?.request) {
    return navigator.locks.request(LOCK_NAME, { mode: 'exclusive' }, async () => {
      const result = await runInProcess();
      notifyDataChanged(false);
      return result;
    });
  }

  const result = await runInProcess();
  notifyDataChanged(false);
  return result;
}
