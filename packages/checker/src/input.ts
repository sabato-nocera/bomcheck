// Plain-language explanations for files that are not a CycloneDX 1.7 JSON object.
import type { Diagnostic } from './types.js';
import { excerptAt, lineColumn, scanJson } from './jsonscan.js';
import { sentinelOf } from './text.js';

/** Recognise files that are not JSON text at all (before trying to parse them). */
export function describeNonJson(text: string): Diagnostic | undefined {
  const body = text.replace(/^﻿/, '');
  if (body.trim() === '') return { severity: 'error', code: 'empty-file', message: 'The file is empty.', hint: 'Select the BOM file itself; make sure it was saved before uploading.' };
  const head = body.slice(0, 400);
  const start = body.trimStart();
  const nuls = (head.match(/\u0000/g) ?? []).length;
  const magic = start.startsWith('%PDF')
    ? 'a PDF document'
    : start.startsWith('PK\u0003\u0004')
      ? 'a ZIP archive (extract the BOM from it first)'
      : /^\uFFFDPNG/.test(start)
        ? 'a PNG image'
        : /^\uFFFD\uFFFD\uFFFD/.test(start)
          ? 'an image or another binary file'
          : undefined;
  if (!magic && nuls > 0) {
    // UTF-16 text decoded as UTF-8: every other character is NUL.
    let odd = 0;
    let even = 0;
    for (let k = 0; k < head.length; k++) if (head.charCodeAt(k) === 0) (k % 2 ? odd++ : even++);
    if (Math.max(odd, even) >= head.length * 0.35) {
      return {
        severity: 'error',
        code: 'utf-16',
        message: 'The file is encoded as UTF-16, not UTF-8.',
        hint: 'Save it again as UTF-8: in most editors, "Save with encoding" → UTF-8. In PowerShell, use Out-File -Encoding utf8 instead of the > redirection.',
      };
    }
  }
  const kind = magic ?? (nuls > 0 || (head.match(/\uFFFD/g) ?? []).length > 8 ? 'a binary file' : undefined);
  if (kind) return { severity: 'error', code: 'binary', message: `This is not a text file: it looks like ${kind}.`, hint: 'Select the CycloneDX JSON file of your BOM.' };
  if (start.startsWith('<')) {
    const cdx = /cyclonedx\.org\/schema\/bom/.test(head);
    return {
      severity: 'error',
      code: 'xml',
      message: cdx ? 'This is a CycloneDX XML document; bomcheck checks the JSON format.' : 'This is an XML or HTML document, not JSON.',
      hint: cdx
        ? 'Export the BOM as JSON from your tool (most generators have a JSON output option), or convert it with CycloneDX CLI (cyclonedx convert).'
        : 'Select the CycloneDX JSON file of your BOM. If you downloaded it from a web page, make sure you saved the file, not the page.',
    };
  }
  return undefined;
}

/** A JSON syntax error, located and explained independently of the browser's own message. */
export function describeParseError(text: string, engineMessage: string): Diagnostic {
  const scan = scanJson(text);
  if (scan.error) {
    const { excerpt, caret } = excerptAt(text, scan.error.pos);
    return {
      severity: 'error',
      code: 'json-parse',
      message: scan.error.message,
      line: scan.error.line,
      column: scan.error.column,
      excerpt,
      caret,
    };
  }
  // The scanner found nothing (should not happen): fall back to the browser's message.
  const pos = /position (\d+)/i.exec(engineMessage);
  const lc = /line (\d+) column (\d+)/i.exec(engineMessage);
  const where = lc ? { line: Number(lc[1]), column: Number(lc[2]) } : pos ? lineColumn(text, Number(pos[1])) : undefined;
  return { severity: 'error', code: 'json-parse', message: `The file is not valid JSON: ${engineMessage}`, ...where };
}

/** Explanations for JSON objects that are not CycloneDX 1.7, added to the stage-2 result. */
export function describeNotCycloneDx(obj: Record<string, unknown>): Diagnostic[] {
  const out: Diagnostic[] = [];
  const isSpdx = 'spdxVersion' in obj || 'SPDXID' in obj || (typeof obj['@context'] === 'string' && /spdx/i.test(obj['@context'] as string));
  if (isSpdx) {
    out.push({
      severity: 'error',
      code: 'spdx',
      message: 'This is an SPDX document, not CycloneDX.',
      hint: 'bomcheck checks CycloneDX 1.7 JSON. Generate the BOM in CycloneDX format (most tools have a CycloneDX output option).',
    });
    return out;
  }
  // Generation context: "phase" accepts only the values CycloneDX defines; anything else
  // (including NOASSERTION) is written as a custom lifecycle with "name".
  const PHASES = ['design', 'pre-build', 'build', 'post-build', 'operations', 'discovery', 'decommission'];
  const meta = obj.metadata;
  const lcs = meta && typeof meta === 'object' && !Array.isArray(meta) ? (meta as Record<string, unknown>).lifecycles : undefined;
  if (Array.isArray(lcs)) {
    lcs.forEach((lc, i) => {
      if (!lc || typeof lc !== 'object' || Array.isArray(lc)) return;
      const o = lc as Record<string, unknown>;
      const path = `metadata.lifecycles[${i}]`;
      if (o.phase !== undefined && o.name !== undefined) {
        out.push({
          severity: 'error',
          code: 'lifecycle',
          message: `${path} has both "phase" and "name".`,
          hint: `Each lifecycle entry has either "phase" (one of the seven CycloneDX phases) or "name" (any other phase, NOASSERTION or WITHHELD), not both. Keep the one that is true: { "phase": ${JSON.stringify(o.phase)} } or { "name": ${JSON.stringify(o.name)} }.`,
          path,
        });
      } else if (o.phase !== undefined && !(typeof o.phase === 'string' && PHASES.includes(o.phase))) {
        out.push({
          severity: 'error',
          code: 'lifecycle',
          message: `${path}.phase is ${JSON.stringify(o.phase)}, which is not a CycloneDX phase.`,
          hint: `"phase" accepts only ${PHASES.join(', ')}. ${lifecycleSuggestion(o.phase, PHASES)}`,
          path: `${path}.phase`,
        });
      } else if (o.phase !== undefined && o.description !== undefined) {
        out.push({
          severity: 'error',
          code: 'lifecycle',
          message: `${path} has "description" next to "phase".`,
          hint: `A "description" is allowed only in an entry with "name". Remove "description" and keep { "phase": ${JSON.stringify(o.phase)} }, or, if you meant a phase of your own, write { "name": "…", "description": "…" }.`,
          path,
        });
      }
    });
  }
  const sv = obj.specVersion;
  if (sv === undefined) {
    out.push({ severity: 'error', code: 'spec-version', message: 'specVersion is missing.', hint: 'Add "specVersion": "1.7" at the top level, next to "bomFormat": "CycloneDX".', path: 'specVersion' });
  } else if (typeof sv !== 'string') {
    out.push({ severity: 'error', code: 'spec-version', message: `specVersion is written as ${JSON.stringify(sv)}, not as text.`, hint: 'Write it in quotes: "specVersion": "1.7".', path: 'specVersion' });
  } else if (sv !== '1.7') {
    const older = /^1\.[0-6]$/.test(sv);
    out.push({
      severity: 'error',
      code: 'spec-version',
      message: `specVersion is "${sv}"; bomcheck checks CycloneDX 1.7 only.`,
      hint: older
        ? 'Regenerate the BOM with a tool version that writes CycloneDX 1.7, or change specVersion to "1.7" and fix what the 1.7 schema then reports.'
        : 'Write exactly "specVersion": "1.7".',
      path: 'specVersion',
    });
  }
  return out;
}

/** What to write instead of an invalid "phase", repeating the author's own value. */
function lifecycleSuggestion(phase: unknown, phases: string[]): string {
  if (typeof phase !== 'string' || phase.trim() === '') {
    return 'For any other phase write "name" instead of "phase", for example { "name": "before build" }; to declare it unknown, { "name": "NOASSERTION" }.';
  }
  const lower = phase.trim().toLowerCase();
  const near = phases.find((x) => x === lower || x.replace('-', ' ') === lower || x.replace('-', '') === lower);
  if (near) return `Write it exactly as CycloneDX does: { "phase": "${near}" }.`;
  const s = sentinelOf(phase);
  if (s === 'WITHHELD') return 'To state that you know the phase but choose not to disclose it, write "name" instead of "phase": { "name": "WITHHELD" }.';
  if (s) return 'To declare the phase unknown, write "name" instead of "phase": { "name": "NOASSERTION" }.';
  return `For a phase of your own, write "name" instead of "phase": { "name": ${JSON.stringify(phase)} }; or use one of the seven phases if one fits.`;
}
