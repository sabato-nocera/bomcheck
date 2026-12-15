// Runs the checker and the signing off the main thread so large BOMs do not freeze the page.
//
// The selected file is checked as it is first. Only a file that passes stages 1 and 2 (valid
// JSON, valid CycloneDX 1.7) is signed, and only if rewriting it keeps every value (no key
// written twice, no number that would be rounded). It is signed with a key created for this
// check only, which exists in memory and is discarded afterwards; nothing is stored in the
// browser. The signed file is then checked, with line numbers taken from the selected file.
import { checkBom, scanJson, signBom, summarizeForStorage, type CheckResult } from '@bomcheck/checker';
import { generateSigningKey } from '@bomcheck/checker/signature';

export interface WorkerRequest {
  bytes: Uint8Array;
  sha256: string;
}

export interface WorkerResponse {
  ok: true;
  result: CheckResult;
  summary: ReturnType<typeof summarizeForStorage>;
  ms: number;
  /** The signed BOM, when it could be signed. */
  signed?: { text: string; bytes: number; sha256: string };
  /** Why the BOM was not signed. */
  notSigned?: string[];
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

self.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  try {
    const started = performance.now();
    const { bytes, sha256 } = ev.data;
    const text = new TextDecoder('utf-8').decode(bytes);
    const original = await checkBom(text, { bytes: bytes.length, sha256 });
    let result = original;
    let signed: WorkerResponse['signed'];
    let notSigned: string[] | undefined;
    if (original.stoppedAt) {
      notSigned = [
        original.stoppedAt === 'json'
          ? 'The file is not a valid JSON object, so it was not signed.'
          : 'The file does not conform to CycloneDX 1.7, so it was not signed.',
      ];
    } else {
      const body = text.replace(/^﻿/, '');
      const scan = scanJson(body);
      const risks = [...scan.duplicateKeys.map((d) => `Line ${d.line}: ${d.message}`), ...scan.inexactNumbers.map((d) => `Line ${d.line}: ${d.message}`)];
      if (risks.length) {
        notSigned = ['Signing rewrites the file, and these values would change, so it was not signed. Fix them first:', ...risks.slice(0, 10)];
        if (risks.length > 10) notSigned.push(`…and ${risks.length - 10} more.`);
      } else {
        const signedText = await signBom(JSON.parse(body) as Record<string, unknown>, await generateSigningKey());
        const signedBytes = new TextEncoder().encode(signedText);
        const signedSha = await sha256Hex(signedBytes);
        result = await checkBom(signedText, { bytes: signedBytes.length, sha256: signedSha, linesFrom: body });
        signed = { text: signedText, bytes: signedBytes.length, sha256: signedSha };
      }
    }
    const ms = Math.round(performance.now() - started);
    const out: WorkerResponse = { ok: true, result, summary: summarizeForStorage(result), ms, signed, notSigned };
    (self as unknown as Worker).postMessage(out);
  } catch (e) {
    (self as unknown as Worker).postMessage({ ok: false, error: e instanceof Error ? e.message : String(e) });
  }
};
