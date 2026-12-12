import type { WorkerRequest, WorkerResponse } from './worker';

export const MAX_BYTES = 100 * 1024 * 1024;

export type CheckOutcome = Omit<WorkerResponse, 'ok'>;

/** Run the checker (and signing, if asked) in a Web Worker so large files do not freeze the page. */
export function checkInWorker(req: WorkerRequest): Promise<CheckOutcome> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (ev) => {
      worker.terminate();
      if (ev.data.ok) {
        const { ok: _ok, ...rest } = ev.data as WorkerResponse;
        resolve(rest);
      } else reject(new Error(ev.data.error));
    };
    worker.onerror = (ev) => {
      worker.terminate();
      reject(new Error(ev.message || 'The checker stopped unexpectedly (the file may be too large for this browser).'));
    };
    worker.postMessage(req);
  });
}
