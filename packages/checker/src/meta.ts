// Constants and labels with no heavy dependencies, for user interfaces that show results
// without running the checker (import from '@bomcheck/checker/meta').
import type { Category, ComponentElementId, DocumentElementId } from './types.js';

export { FIELD_STATES, PASSING_STATES } from './types.js';
export type * from './types.js';
export type { StoredSummary } from './summary.js';
export type { ResultDiff, FieldChange } from './diff.js';

export const BOMCHECK_VERSION = '0.1.0';
/** Bump when a rule changes, so stored results can be told apart. */
export const RULES_VERSION = 'cisa2026-cdx1.7-r5';
export const REQUIRED_SPEC_VERSION = '1.7';

export const DOCUMENT_LABELS: Record<DocumentElementId, string> = {
  sbomAuthor: 'SBOM Author',
  sbomAuthorSignature: 'SBOM Author Signature',
  dataFormatName: 'SBOM Data Format Name',
  dataFormatVersion: 'SBOM Data Format Version',
  generationContext: 'SBOM Generation Context',
  timestamp: 'SBOM Timestamp',
  toolName: 'SBOM Tool Name',
  toolVersion: 'SBOM Tool Version',
  sbomVersion: 'SBOM Version',
};

export const COMPONENT_LABELS: Record<ComponentElementId, string> = {
  producer: 'Component Producer',
  name: 'Component Name',
  version: 'Component Version',
  identifiers: 'Component Identifiers',
  hashValue: 'Component Hash Value',
  hashAlgorithm: 'Component Hash Algorithm',
  license: 'Component License',
  dependencies: 'Component Dependency Relationship',
};

export const DOCUMENT_ELEMENTS: DocumentElementId[] = [
  'sbomAuthor',
  'sbomAuthorSignature',
  'dataFormatName',
  'dataFormatVersion',
  'generationContext',
  'timestamp',
  'toolName',
  'toolVersion',
  'sbomVersion',
];

export const COMPONENT_ELEMENTS: ComponentElementId[] = [
  'producer',
  'name',
  'version',
  'identifiers',
  'hashValue',
  'hashAlgorithm',
  'license',
  'dependencies',
];

/** Elements reported but not scored. Empty: every CISA 2026 element counts. */
export const UNSCORED: ReadonlySet<string> = new Set();

/** hardware = device; ai = machine-learning-model and data; software = every other type. */
export function categoryOf(type: string | undefined): Category {
  if (!type) return 'unknown';
  if (type === 'device') return 'hardware';
  if (type === 'machine-learning-model' || type === 'data') return 'ai';
  return 'software';
}
export { GUIDE, CISA_DOCUMENT } from './guide.js';
export type { ElementGuide } from './guide.js';
