// Runs the checker off the main thread so large BOMs do not freeze the page.
import { assessBom, assessLinks, type CompanionFile, parseTrustedAuthor, summarizeForStorage } from '@bomcheck/checker';

self.onmessage = async (ev: MessageEvent<{ bytes: Uint8Array; sha256: string; trust?: string; companions: CompanionFile[] }>) => {
  try {
    const started = performance.now();
    const text = new TextDecoder('utf-8', { fatal: true }).decode(ev.data.bytes);
    const trusted = ev.data.trust ? parseTrustedAuthor(ev.data.trust) : undefined;
    const result = await assessBom(text, { bytes: ev.data.bytes.length, sha256: ev.data.sha256 }, trusted);
    await assessLinks(result, ev.data.companions, {}, trusted);
    const ms = Math.round(performance.now() - started);
    (self as unknown as Worker).postMessage({ ok: true, result, summary: summarizeForStorage(result), ms });
  } catch (e) {
    (self as unknown as Worker).postMessage({ ok: false, error: e instanceof Error ? e.message : String(e) });
  }
};
