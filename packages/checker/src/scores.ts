// Element summaries and the two scores.
import type {
  Category,
  CheckResult,
  ComponentElementId,
  ComponentResult,
  DocumentElementId,
  ElementSummary,
  FieldResult,
  FieldState,
  StateCounts,
} from './types.js';
import { FIELD_STATES, PASSING_STATES } from './types.js';
import { COMPONENT_ELEMENTS, COMPONENT_LABELS, DOCUMENT_ELEMENTS, DOCUMENT_LABELS, UNSCORED } from './meta.js';

export { COMPONENT_ELEMENTS, DOCUMENT_ELEMENTS, UNSCORED };


export function zeroCounts(): StateCounts {
  return Object.fromEntries(FIELD_STATES.map((s) => [s, 0])) as StateCounts;
}

function summarise(id: string, label: string, level: 'document' | 'component', fields: FieldResult[]): ElementSummary {
  const states = zeroCounts();
  let pass = 0;
  let asserted = 0;
  for (const f of fields) {
    states[f.state]++;
    if (PASSING_STATES.has(f.state)) pass++;
    if (f.state === 'asserted') asserted++;
  }
  return {
    id: id as ElementSummary['id'],
    label,
    level,
    scored: !UNSCORED.has(id),
    total: fields.length,
    pass,
    asserted,
    states,
  };
}

export function buildSummaries(
  document: Record<DocumentElementId, FieldResult>,
  components: ComponentResult[],
): Pick<CheckResult, 'elements' | 'byCategory' | 'byType' | 'scores'> {
  const elements: ElementSummary[] = [
    ...DOCUMENT_ELEMENTS.map((id) => summarise(id, DOCUMENT_LABELS[id], 'document', [document[id]])),
    ...COMPONENT_ELEMENTS.map((id) => summarise(id, COMPONENT_LABELS[id], 'component', components.map((c) => c.fields[id]))),
  ];

  const emptyElements = () =>
    Object.fromEntries(COMPONENT_ELEMENTS.map((id) => [id, zeroCounts()])) as Record<ComponentElementId, StateCounts>;
  const byCategory = {} as CheckResult['byCategory'];
  for (const cat of ['software', 'hardware', 'ai', 'unknown'] as Category[]) byCategory[cat] = { components: 0, elements: emptyElements() };
  const byType: CheckResult['byType'] = {};
  for (const c of components) {
    const typeKey = c.type ?? '(none)';
    byType[typeKey] ??= { components: 0, elements: emptyElements() };
    byCategory[c.category].components++;
    byType[typeKey].components++;
    for (const id of COMPONENT_ELEMENTS) {
      const s: FieldState = c.fields[id].state;
      byCategory[c.category].elements[id][s]++;
      byType[typeKey].elements[id][s]++;
    }
  }

  // Each scored element counts equally; a component-level element counts the share of components.
  const scored = elements.filter((e) => e.scored);
  const share = (num: number, den: number) => (den === 0 ? 0 : num / den);
  const compliance = scored.reduce((acc, e) => acc + share(e.pass, e.total), 0) / scored.length;
  const completeness = scored.reduce((acc, e) => acc + share(e.asserted, e.total), 0) / scored.length;
  // Rounded down to one decimal, so a score shows 100 only when nothing is missing.
  const round = (x: number) => Math.floor(x * 1000 + 1e-9) / 10;

  return { elements, byCategory, byType, scores: { compliance: round(compliance), completeness: round(completeness) } };
}
