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
  assessment: CheckResult['assessment'];
  components: number;
  targetPresent: boolean;
  elements: Pick<ElementSummary, 'id' | 'total' | 'asserted' | 'states'>[];
  documentStates: Record<string, { state: string; form: string }>;
  byCategory: Record<string, { components: number; elements: Record<string, StateCounts> }>;
  /** Same as byCategory, per CycloneDX component type (at most 40 types). */
  byType: Record<string, { components: number; elements: Record<string, StateCounts> }>;
  diagnostics: { error: number; warning: number; info: number };
}

export function summarizeForStorage(r: CheckResult): StoredSummary {
  const diag = { error: 0, warning: 0, info: 0 };
  for (const d of r.diagnostics) diag[d.severity]++;
  for (const c of r.components) for (const n of c.notes) diag[n.severity]++;
  const documentStates: StoredSummary['documentStates'] = {};
  for (const [k, f] of Object.entries(r.document ?? {})) documentStates[k] = { state: f.state, form: f.form };
  return {
    rules: r.tool.rules,
    checkedAt: r.checkedAt,
    parsed: r.input.parsed,
    specVersion: r.input.specVersion,
    schemaValid: r.schema.valid,
    schemaErrors: r.schema.errorCount,
    assessment: r.assessment,
    stoppedAt: r.stoppedAt,
    components: r.stats.components,
    targetPresent: r.stats.targetPresent,
    elements: r.elements.map(({ id, total, asserted, states }) => ({ id, total, asserted, states })),
    documentStates,
    byCategory: r.byCategory,
    byType: Object.fromEntries(Object.entries(r.byType).slice(0, 40)),
    diagnostics: diag,
  };
}
