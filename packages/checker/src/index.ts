// bomcheck: checks a CycloneDX 1.7 JSON BOM against its schema and the CISA 2026
// Minimum Elements data fields. Pure function; runs in browsers and in Node.
import type { CheckOptions, CheckResult, ComponentResult, Diagnostic, FieldResult } from './types.js';
import { validateSchema } from './schema.js';
import { checkDocument } from './document.js';
import { checkComponent, collectComponents } from './components.js';
import { buildGraph, collectServiceRefs, reachableFrom } from './graph.js';
import { buildSummaries } from './scores.js';
import { lineIndex } from './lines.js';
import { asObject, asString, pathToPointer } from './text.js';
import { PASSING_STATES } from './types.js';

export * from './types.js';
export { diffResults, componentKey } from './diff.js';
export type { ResultDiff } from './diff.js';
export { DOCUMENT_ELEMENTS, COMPONENT_ELEMENTS, UNSCORED } from './scores.js';
export { DOCUMENT_LABELS, REQUIRED_SPEC_VERSION } from './document.js';
export { COMPONENT_LABELS, categoryOf } from './components.js';
export { warmUpSchema } from './schema.js';
export { MARKER_NAMESPACE } from './markers.js';
export { summarizeForStorage } from './summary.js';
export type { StoredSummary } from './summary.js';

import { BOMCHECK_VERSION, RULES_VERSION } from './meta.js';
export { BOMCHECK_VERSION, RULES_VERSION };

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

function emptyResult(bytes: number, sha256: string | undefined, now: Date): CheckResult {
  return {
    tool: { name: 'bomcheck', version: BOMCHECK_VERSION, rules: RULES_VERSION },
    checkedAt: now.toISOString(),
    input: { bytes, sha256, parsed: false },
    schema: { valid: false, errorCount: 0, errors: [], truncated: false },
    document: {} as CheckResult['document'],
    components: [],
    elements: [],
    byCategory: {} as CheckResult['byCategory'],
    byType: {},
    scores: { compliance: 0, completeness: 0 },
    compliant: false,
    diagnostics: [],
    compositions: [],
    stats: { components: 0, targetPresent: false, nestedComponents: 0 },
  };
}

/**
 * Check a BOM. Pass the file text (preferred: enables line numbers and exact byte size)
 * or an already parsed object.
 */
export function checkBom(input: string | unknown, options: CheckOptions = {}): CheckResult {
  const now = options.now ?? new Date();
  const text = typeof input === 'string' ? input : undefined;
  const bytes = options.bytes ?? (text !== undefined ? byteLength(text) : 0);
  let bom: unknown = input;

  if (text !== undefined) {
    try {
      bom = JSON.parse(text);
    } catch (e) {
      const r = emptyResult(bytes, options.sha256, now);
      const message = e instanceof Error ? e.message : String(e);
      r.input.parseError = message;
      const line = parseErrorLine(text, message);
      r.diagnostics.push({ severity: 'error', code: 'json-parse', message: `The file is not valid JSON: ${message}`, line });
      return r;
    }
  }

  const obj = asObject(bom);
  if (!obj) {
    const r = emptyResult(bytes, options.sha256, now);
    r.input.parsed = true;
    r.diagnostics.push({ severity: 'error', code: 'not-an-object', message: 'The JSON document is not an object.' });
    return r;
  }

  const schema = validateSchema(obj, options.maxSchemaErrors ?? 500);
  const doc = checkDocument(obj, now);

  // bom-refs of components and services, for the dependency graph.
  const raws = collectComponents(obj);
  const refPaths = new Map<string, string[]>();
  for (const rc of raws) {
    const ref = asString(rc.obj['bom-ref']);
    if (ref) refPaths.set(ref, [...(refPaths.get(ref) ?? []), rc.path]);
  }
  collectServiceRefs(obj.services, refPaths);
  const graph = buildGraph(obj, refPaths);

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
    diagnostics.push({ severity: 'warning', code: 'no-target', message: 'metadata.component (the product the BOM describes) is not present.', path: 'metadata.component' });
  }
  if (components.length === 0) {
    diagnostics.push({ severity: 'error', code: 'no-components', message: 'The BOM lists no components.', path: 'components' });
  }
  if (graph.compositions.length === 0) {
    diagnostics.push({ severity: 'info', code: 'no-compositions', message: 'No completeness declaration (compositions) is present.', path: 'compositions' });
  }

  const summaries = buildSummaries(doc.fields, components);
  const specVersion = asString(obj.specVersion);
  const allPass = summaries.elements.filter((e) => e.scored).every((e) => e.pass === e.total);
  const compliant = schema.valid && specVersion === '1.7' && components.length > 0 && allPass;

  const result: CheckResult = {
    tool: { name: 'bomcheck', version: BOMCHECK_VERSION, rules: RULES_VERSION },
    checkedAt: now.toISOString(),
    input: { bytes, sha256: options.sha256, parsed: true, bomFormat: asString(obj.bomFormat), specVersion },
    schema: { valid: schema.valid, errorCount: schema.errorCount, errors: schema.errors, truncated: schema.truncated },
    document: doc.fields,
    components,
    ...summaries,
    compliant,
    diagnostics,
    compositions: graph.compositions,
    stats: {
      components: components.length,
      targetPresent: !!target,
      nestedComponents: components.filter((c) => c.path.split('.components[').length > 2 || c.path.startsWith('metadata.component.components')).length,
    },
  };

  // Line numbers for components, schema errors and diagnostics.
  if (text !== undefined && options.lineNumbers !== false) {
    const wanted = new Set<string>();
    for (const c of components) wanted.add(pathToPointer(c.path));
    for (const e of schema.errors) wanted.add(e.pointer);
    for (const d of diagnostics) if (d.path) wanted.add(pathToPointer(d.path));
    const lines = lineIndex(text, wanted);
    for (const c of components) c.line = lines.get(pathToPointer(c.path));
    for (const e of result.schema.errors) e.line = lines.get(e.pointer);
    result.schema.errors.sort((a, b) => (a.line ?? Infinity) - (b.line ?? Infinity));
    for (const d of diagnostics) if (d.path) d.line = lines.get(pathToPointer(d.path));
  }

  // Keep results small: asserted fields need no path, and empty message lists are dropped.
  const compact = (f: FieldResult) => {
    if (f.messages && f.messages.length === 0) delete f.messages;
    if (f.state === 'asserted' && !f.messages) delete f.path;
  };
  for (const f of Object.values(result.document)) compact(f);
  for (const c of components) for (const f of Object.values(c.fields)) compact(f);

  void PASSING_STATES;
  return result;
}
