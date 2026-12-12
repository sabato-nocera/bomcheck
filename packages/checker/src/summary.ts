// Compact summary of a result, small enough to store in a database row.
import type { CheckResult, ElementSummary, StateCounts } from './types.js';

export interface StoredSummary {
  rules: string;
  checkedAt: string;
  parsed: boolean;
  specVersion?: string;
  schemaValid: boolean;
  schemaErrors: number;
  /** Where checking stopped ('json' or 'standard'); absent when the data fields were checked. */
  stoppedAt?: 'json' | 'standard';
  compliant: boolean;
  /** Null when checking stopped before the data fields. */
  compliance: number | null;
  completeness: number | null;
  components: number;
  targetPresent: boolean;
  elements: Pick<ElementSummary, 'id' | 'total' | 'pass' | 'asserted' | 'states'>[];
  documentStates: Record<string, { state: string; form: string }>;
  byCategory: Record<string, { components: number; elements: Record<string, StateCounts> }>;
  /** Same as byCategory, per CycloneDX component type (at most 40 types). */
  byType: Record<string, { components: number; elements: Record<string, StateCounts> }>;
  diagnostics: { error: number; warning: number; info: number };
  /** Fingerprints of the keys that signed the BOM (verified or not). */
  signatureKeys?: string[];
}

export function summarizeForStorage(r: CheckResult): StoredSummary {
  const diag = { error: 0, warning: 0, info: 0 };
  for (const d of r.diagnostics) diag[d.severity]++;
  const documentStates: StoredSummary['documentStates'] = {};
  for (const [k, f] of Object.entries(r.document ?? {})) documentStates[k] = { state: f.state, form: f.form };
  return {
    rules: r.tool.rules,
    checkedAt: r.checkedAt,
    parsed: r.input.parsed,
    specVersion: r.input.specVersion,
    schemaValid: r.schema.valid,
    schemaErrors: r.schema.errorCount,
    compliant: r.compliant,
    stoppedAt: r.stoppedAt,
    compliance: r.scores?.compliance ?? null,
    completeness: r.scores?.completeness ?? null,
    components: r.stats.components,
    targetPresent: r.stats.targetPresent,
    elements: r.elements.map(({ id, total, pass, asserted, states }) => ({ id, total, pass, asserted, states })),
    documentStates,
    byCategory: r.byCategory,
    byType: Object.fromEntries(Object.entries(r.byType).slice(0, 40)),
    diagnostics: diag,
    signatureKeys: r.signature?.signers.map((x) => x.fingerprint).filter((x): x is string => !!x),
  };
}
