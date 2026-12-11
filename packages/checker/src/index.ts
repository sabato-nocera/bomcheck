export { assessLinks, type CompanionFile } from './linked.js';
import { verifySignature } from './signature.js';
export { parseTrustedAuthor } from './signature.js';
// bomcheck: checks a CycloneDX 1.7 JSON BOM against its schema and the CISA 2026
// Minimum Elements data fields. Pure function; runs in browsers and in Node.
import type { CheckOptions, CheckResult, TrustedAuthor, ElementSummary, ComponentResult, Diagnostic, FieldResult } from './types.js';
import { validateSchema } from './schema.js';
import { checkDocument } from './document.js';
import { checkComponent, collectComponents } from './components.js';
import { buildGraph, reachableFrom } from './graph.js';
import { FIELD_STATES } from './types.js';
import { buildSummaries, zeroCounts } from './summaries.js';
import { indexReferences } from './references.js';
import { lineIndex } from './lines.js';
import { asObject, asString, pathToPointer } from './text.js';
import { REQUIRED_SPEC_VERSION } from './meta.js';

export * from './types.js';
export { diffResults, componentKey } from './diff.js';
export type { ResultDiff } from './diff.js';
export { DOCUMENT_ELEMENTS, COMPONENT_ELEMENTS } from './summaries.js';
export { DOCUMENT_LABELS, REQUIRED_SPEC_VERSION } from './document.js';
export { COMPONENT_LABELS, categoryOf } from './components.js';
export { warmUpSchema } from './schema.js';
export { MARKER_NAMESPACE } from './markers.js';
export { summarizeForStorage } from './summary.js';
export type { StoredSummary } from './summary.js';

import { BOMCHECK_VERSION, RULES_VERSION } from './meta.js';
export { BOMCHECK_VERSION, RULES_VERSION };

function countFields(elements: ElementSummary[]) {
  return elements.reduce((counts, e) => {
    for (const state of FIELD_STATES) counts[state] += e.states[state];
    return counts;
  }, zeroCounts());
}

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

function parseErrorLine(text: string, message: string): number | undefined {
  const lc = /line (\d+) column (\d+)/i.exec(message);
  if (lc) return Number(lc[1]);
  const pos = /position (\d+)/i.exec(message);
  if (pos) {
    const at = Number(pos[1]);
    let line = 1;
    for (let i = 0; i < at && i < text.length; i++) if (text.charCodeAt(i) === 10) line++;
    return line;
  }
  return undefined;
}

function emptyResult(bytes: number, sha256: string | undefined, now: Date, stoppedAt: 'json' | 'standard'): CheckResult {
  return {
    tool: { name: 'bomcheck', version: BOMCHECK_VERSION, rules: RULES_VERSION },
    checkedAt: now.toISOString(),
    input: { bytes, sha256, parsed: false },
    schema: { valid: false, errorCount: 0, errors: [], truncated: false },
    stoppedAt,
    document: null,
    components: [],
    elements: [],
    byCategory: {} as CheckResult['byCategory'],
    byType: {},
    assessment: null,
    diagnostics: [],
    compositions: [],
    stats: { components: 0, targetPresent: false, nestedComponents: 0 },
  };
}

/** Rules of the CycloneDX standard that the JSON schema cannot express. */
const STANDARD_CODES = new Set(['duplicate-bom-ref', 'dependency-unknown-ref']);

function addLineNumbers(text: string, result: CheckResult): void {
  const wanted = new Set<string>();
  for (const c of result.components) wanted.add(pathToPointer(c.path));
  for (const e of result.schema.errors) wanted.add(e.pointer);
  for (const d of result.diagnostics) if (d.path) wanted.add(pathToPointer(d.path));
  const lines = lineIndex(text, wanted);
  for (const c of result.components) c.line = lines.get(pathToPointer(c.path));
  for (const e of result.schema.errors) e.line = lines.get(e.pointer);
  for (const d of result.diagnostics) if (d.path) d.line = lines.get(pathToPointer(d.path));
  result.schema.errors.sort((a, b) => (a.line ?? Infinity) - (b.line ?? Infinity));
}

/**
 * Check a BOM in three stages, stopping at the first that fails:
 *   1. JSON: the file is a JSON object;
 *   2. standard: it conforms to CycloneDX 1.7 (JSON schema, specVersion "1.7", unique bom-refs,
 *      dependency references that resolve);
 *   3. data fields: the CISA 2026 Minimum Elements for the document and every component.
 * Pass the file text (preferred: enables line numbers and exact byte size) or a parsed object.
 */
export function checkBom(input: string | unknown, options: CheckOptions = {}): CheckResult {
  const now = options.now ?? new Date();
  // A UTF-8 byte order mark is not part of the JSON text (browsers drop it when decoding).
  const text = typeof input === 'string' ? input.replace(/^\uFEFF/, '') : undefined;
  const bytes = options.bytes ?? (text !== undefined ? byteLength(text) : 0);
  let bom: unknown = input;

  // Stage 1: JSON.
  if (text !== undefined) {
    try {
      bom = JSON.parse(text);
    } catch (e) {
      const r = emptyResult(bytes, options.sha256, now, 'json');
      const message = e instanceof Error ? e.message : String(e);
      r.input.parseError = message;
      const line = parseErrorLine(text, message);
      r.diagnostics.push({ severity: 'error', code: 'json-parse', message: `The file is not valid JSON: ${message}`, line });
      return r;
    }
  }
  const obj = asObject(bom);
  if (!obj) {
    const r = emptyResult(bytes, options.sha256, now, 'json');
    r.input.parsed = true;
    r.diagnostics.push({ severity: 'error', code: 'not-an-object', message: 'The JSON document is not an object, so it cannot be a CycloneDX BOM.' });
    return r;
  }

  // Stage 2: the CycloneDX 1.7 standard.
  const schema = validateSchema(obj, options.maxSchemaErrors ?? 500);
  const specVersion = asString(obj.specVersion);
  const raws = collectComponents(obj);
  const references = indexReferences(obj);
  const graph = buildGraph(obj, references.paths, references.endpoints);
  const standardProblems = graph.diagnostics.filter((d) => STANDARD_CODES.has(d.code));
  if (!schema.valid || specVersion !== REQUIRED_SPEC_VERSION || standardProblems.length > 0) {
    const r = emptyResult(bytes, options.sha256, now, 'standard');
    r.input = { bytes, sha256: options.sha256, parsed: true, bomFormat: asString(obj.bomFormat), specVersion };
    r.schema = { valid: schema.valid, errorCount: schema.errorCount, errors: schema.errors, truncated: schema.truncated };
    if (typeof obj.spdxVersion === 'string') {
      r.diagnostics.push({ severity: 'info', code: 'outside-format', message: 'SPDX is outside this checker’s CycloneDX 1.7 JSON scope.' });
    }
    if (specVersion !== REQUIRED_SPEC_VERSION) {
      r.diagnostics.push({
        severity: 'error',
        code: 'spec-version',
        message: specVersion === undefined ? 'specVersion is missing; bomcheck checks CycloneDX 1.7.' : `specVersion is ${JSON.stringify(obj.specVersion)}; bomcheck checks CycloneDX 1.7 only.`,
        path: 'specVersion',
      });
    }
    r.diagnostics.push(...standardProblems);
    r.stats = { components: raws.length, targetPresent: raws.some((x) => x.path === 'metadata.component'), nestedComponents: 0 };
    if (text !== undefined && options.lineNumbers !== false) addLineNumbers(text, r);
    return r;
  }

  // Stage 3: CISA 2026 data fields.
  const doc = checkDocument(obj, now);
  const diagnostics: Diagnostic[] = [...doc.diagnostics, ...graph.diagnostics];
  const components: ComponentResult[] = [];
  raws.forEach((rc, i) => {
    const { result, diagnostics: d } = checkComponent(rc, i, graph);
    components.push(result);
    diagnostics.push(...d);
  });

  // Coverage: components the target cannot reach through dependsOn.
  const target = components.find((c) => c.isTarget);
  if (target?.bomRef && graph.entries.has(target.bomRef)) {
    const reach = reachableFrom(graph, target.bomRef);
    for (const c of components) {
      if (c.isTarget || !c.bomRef || reach.has(c.bomRef)) continue;
      c.notes.push({
        severity: 'warning',
        code: 'unreachable',
        message: `Not reachable from the target component (${target.name ?? 'metadata.component'}) through dependencies.`,
        path: c.path,
      });
    }
  }

  // Duplicate components (CISA allows several instances only when their metadata differ).
  const seen = new Map<string, string>();
  for (const c of components) {
    const purl = asString((raws[c.index]!.obj as Record<string, unknown>).purl);
    const key = purl ? `purl:${purl}` : c.name ? `nv:${c.type ?? ''}|${c.name}|${c.version ?? ''}` : undefined;
    if (!key) continue;
    const first = seen.get(key);
    if (first) {
      diagnostics.push({
        severity: 'warning',
        code: 'duplicate-component',
        message: `${c.path} repeats ${purl ? `the PURL ${purl}` : `"${c.name}${c.version ? '@' + c.version : ''}"`} already listed at ${first}.`,
        path: c.path,
      });
    } else seen.set(key, c.path);
  }

  if (!target) {
    diagnostics.push({ severity: 'error', code: 'no-target', message: 'metadata.component (the product the BOM describes) is not present.', path: 'metadata.component' });
  }
  if (components.length === 0) {
    diagnostics.push({ severity: 'error', code: 'no-components', message: 'The BOM lists no components.', path: 'components' });
  }
  if (graph.compositions.length === 0) {
    diagnostics.push({ severity: 'info', code: 'no-compositions', message: 'No completeness declaration (compositions) is present.', path: 'compositions' });
  }

  const summaries = buildSummaries(doc.fields, components);
  const result: CheckResult = {
    tool: { name: 'bomcheck', version: BOMCHECK_VERSION, rules: RULES_VERSION },
    checkedAt: now.toISOString(),
    input: { bytes, sha256: options.sha256, parsed: true, bomFormat: asString(obj.bomFormat), specVersion },
    schema: { valid: schema.valid, errorCount: schema.errorCount, errors: schema.errors, truncated: schema.truncated },
    document: doc.fields,
    components,
    ...summaries,
    assessment: {
      target: target ? { path: target.path, name: target.name, bomRef: target.bomRef } : null,
      signature: {
        presence: obj.signature === undefined ? 'absent' : 'present',
        verification: 'not-performed', attribution: 'not-established',
        detail: obj.signature === undefined ? 'No embedded SBOM Author Signature.' : 'Present. Verification not performed.',
      },
      fields: countFields(summaries.elements),
      linkedBoms: references.linkedBoms,
    },
    diagnostics,
    compositions: graph.compositions,
    stats: {
      components: components.length,
      targetPresent: !!target,
      nestedComponents: components.filter((c) => c.path.split('.components[').length > 2 || c.path.startsWith('metadata.component.components')).length,
    },
  };

  if (text !== undefined && options.lineNumbers !== false) addLineNumbers(text, result);

  // Keep results small: asserted fields need no path, and empty message lists are dropped.
  const compact = (f: FieldResult) => {
    if (f.messages && f.messages.length === 0) delete f.messages;
    if (f.state === 'asserted' && !f.messages) delete f.path;
  };
  for (const f of Object.values(doc.fields)) compact(f);
  for (const c of components) for (const f of Object.values(c.fields)) compact(f);

  return result;
}

// Use the asynchronous entry point for checks on original file text, including
// signature verification in a browser worker or Node.
export async function assessBom(text: string, options: CheckOptions = {}, trusted?: TrustedAuthor): Promise<CheckResult> {
  const result = checkBom(text, options);
  const assessment = result.assessment;
  if (!assessment || !result.document || assessment.signature.presence === 'absent') return result;
  const signature = await verifySignature(text.replace(/^\uFEFF/, ''), trusted);
  assessment.signature = signature;
  const field = result.document.sbomAuthorSignature;
  field.messages = [signature.detail];
  if (signature.verification === 'failed' || signature.attribution === 'matched-trusted-author') {
    field.state = signature.verification === 'failed' ? 'invalid' : 'asserted';
    field.form = signature.verification === 'failed' ? 'jsf-verification-failed' : 'jsf-verified-author';
    const summaries = buildSummaries(result.document, result.components);
    Object.assign(result, summaries);
    assessment.fields = countFields(summaries.elements);
  }
  return result;
}
