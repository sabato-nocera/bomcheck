import type { CheckResult, StoredSummary } from '@bomcheck/checker';

export const MAX_BYTES = 100 * 1024 * 1024;
export const MAX_GZ_BYTES = 50 * 1024 * 1024;

export async function sha256Hex(file: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function gzip(file: Blob): Promise<Blob> {
  const stream = file.stream().pipeThrough(new CompressionStream('gzip'));
  return new Response(stream).blob();
}

export async function gunzipJson<T>(blob: Blob): Promise<T> {
  const stream = blob.stream().pipeThrough(new DecompressionStream('gzip'));
  return JSON.parse(await new Response(stream).text()) as T;
}

export interface CheckOutcome {
  result: CheckResult;
  summary: StoredSummary;
  ms: number;
}

export function checkInWorker(file: File, sha256: string): Promise<CheckOutcome> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (ev) => {
      worker.terminate();
      if (ev.data.ok) resolve({ result: ev.data.result, summary: ev.data.summary, ms: ev.data.ms });
      else reject(new Error(ev.data.error));
    };
    worker.onerror = (ev) => {
      worker.terminate();
      reject(new Error(ev.message || 'The checker stopped unexpectedly (the file may be too large for this browser).'));
    };
    worker.postMessage({ file, sha256 });
  });
}
