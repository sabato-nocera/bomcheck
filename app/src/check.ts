import type { CompanionFile } from '@bomcheck/checker';
import CheckerWorker from './worker?worker&inline';
import type { CheckResult, StoredSummary } from '@bomcheck/checker/meta';

export const MAX_BYTES = 100 * 1024 * 1024;

export interface CheckOutcome {
  result: CheckResult;
  summary: StoredSummary;
  ms: number;
}

/** Run the checker in a Web Worker so large files do not freeze the page. */
export function checkInWorker(bytes: Uint8Array, sha256: string, trust?: string, companions: CompanionFile[] = []): Promise<CheckOutcome> {
  return new Promise((resolve, reject) => {
    const worker = new CheckerWorker();
    worker.onmessage = (ev) => {
      worker.terminate();
      if (ev.data.ok) resolve({ result: ev.data.result, summary: ev.data.summary, ms: ev.data.ms });
      else reject(new Error(ev.data.error));
    };
    worker.onerror = (ev) => {
      worker.terminate();
      reject(new Error(ev.message || 'The checker stopped unexpectedly (the file may be too large for this browser).'));
    };
    worker.postMessage({ bytes, sha256, trust, companions });
  });
}
