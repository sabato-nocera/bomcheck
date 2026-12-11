// Runs the checker off the main thread so large BOMs do not freeze the page.
import { checkBom, summarizeForStorage } from '@bomcheck/checker';

self.onmessage = async (ev: MessageEvent<{ file: File; sha256: string }>) => {
  try {
    const started = performance.now();
    const text = await ev.data.file.text();
    const result = checkBom(text, { bytes: ev.data.file.size, sha256: ev.data.sha256 });
    const ms = Math.round(performance.now() - started);
    (self as unknown as Worker).postMessage({ ok: true, result, summary: summarizeForStorage(result), ms });
  } catch (e) {
    (self as unknown as Worker).postMessage({ ok: false, error: e instanceof Error ? e.message : String(e) });
  }
};
