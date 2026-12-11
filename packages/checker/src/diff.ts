// Comparison between two check results (e.g. a group's consecutive uploads).
import type { CheckResult, ComponentElementId, ComponentResult, DocumentElementId, FieldState } from './types.js';
import { COMPONENT_ELEMENTS, DOCUMENT_ELEMENTS } from './scores.js';

export interface FieldChange {
  component?: string;
  element: DocumentElementId | ComponentElementId;
  from: FieldState;
  to: FieldState;
  fromForm?: string;
  toForm?: string;
}

export interface ResultDiff {
  /** Null where that check stopped before the data fields. */
  scores: { compliance: [number | null, number | null]; completeness: [number | null, number | null] };
  compliant: [boolean, boolean];
  schemaErrors: [number, number];
  componentsAdded: string[];
  componentsRemoved: string[];
  changes: FieldChange[];
  /** Number of (component, element) pairs whose state improved / worsened. */
  improved: number;
  worsened: number;
}

const ORDER: Record<FieldState, number> = {
  'missing': 0,
  'empty': 1,
  'placeholder': 2,
  'invalid': 3,
  'declared-not-applicable': 4,
  'declared-withheld': 5,
  'declared-unknown': 6,
  'asserted': 7,
};

/** Key that survives regenerated bom-refs: type and name, numbered when repeated. */
export function componentKey(c: ComponentResult, occurrence = 0): string {
  const base = c.isTarget ? 'target' : c.name ? `${c.type ?? ''}|${c.name}` : c.bomRef ? `ref|${c.bomRef}` : `path|${c.path}`;
  return occurrence ? `${base}#${occurrence + 1}` : base;
}

function keyed(components: ComponentResult[]): Map<string, ComponentResult> {
  const out = new Map<string, ComponentResult>();
  const counts = new Map<string, number>();
  for (const c of components) {
    const base = componentKey(c);
    const n = counts.get(base) ?? 0;
    counts.set(base, n + 1);
    out.set(componentKey(c, n), c);
  }
  return out;
}

const label = (c: ComponentResult) => (c.isTarget ? `${c.name ?? 'target'} (target)` : `${c.name ?? c.path}${c.version ? '@' + c.version : ''}`);

export function diffResults(prev: CheckResult, curr: CheckResult): ResultDiff {
  const changes: FieldChange[] = [];
  let improved = 0;
  let worsened = 0;
  const note = (ch: FieldChange) => {
    changes.push(ch);
    if (ORDER[ch.to] > ORDER[ch.from]) improved++;
    else if (ORDER[ch.to] < ORDER[ch.from]) worsened++;
  };

  if (prev.document && curr.document) {
    for (const id of DOCUMENT_ELEMENTS) {
      const a = prev.document[id];
      const b = curr.document[id];
      if (a && b && (a.state !== b.state || a.form !== b.form)) note({ element: id, from: a.state, to: b.state, fromForm: a.form, toForm: b.form });
    }
  }

  const before = keyed(prev.components);
  const after = keyed(curr.components);
  const added: string[] = [];
  const removed: string[] = [];
  for (const [k, c] of after) {
    const p = before.get(k);
    if (!p) {
      added.push(label(c));
      continue;
    }
    for (const id of COMPONENT_ELEMENTS) {
      const a = p.fields[id];
      const b = c.fields[id];
      if (a.state !== b.state || a.form !== b.form) note({ component: label(c), element: id, from: a.state, to: b.state, fromForm: a.form, toForm: b.form });
    }
  }
  for (const [k, c] of before) if (!after.has(k)) removed.push(label(c));

  return {
    scores: {
      compliance: [prev.scores?.compliance ?? null, curr.scores?.compliance ?? null],
      completeness: [prev.scores?.completeness ?? null, curr.scores?.completeness ?? null],
    },
    compliant: [prev.compliant, curr.compliant],
    schemaErrors: [prev.schema.errorCount, curr.schema.errorCount],
    componentsAdded: added,
    componentsRemoved: removed,
    changes,
    improved,
    worsened,
  };
}
