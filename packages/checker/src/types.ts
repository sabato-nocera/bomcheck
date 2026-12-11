// Result types for bomcheck.
// A "field" is one CISA 2026 data field, either at document level or for one component.

/** The eight states a CISA data field can be in. */
export type FieldState =
  | 'asserted' // a value that passes the format checks
  | 'declared-unknown' // the author states the value is unknown to them
  | 'declared-withheld' // the author states the value is known but deliberately not given
  | 'declared-not-applicable' // the author states the field does not apply (not a CISA 2026 option)
  | 'placeholder' // a value that declares nothing, e.g. "TBD", "N/A", an example.com address
  | 'invalid' // a value that is present but malformed or not acceptable
  | 'empty' // the field is present but blank
  | 'missing'; // the field is absent

export const FIELD_STATES: FieldState[] = [
  'asserted',
  'declared-unknown',
  'declared-withheld',
  'declared-not-applicable',
  'placeholder',
  'invalid',
  'empty',
  'missing',
];

/** States that satisfy a CISA 2026 element (CISA allows explicit unknown and withheld information). */
export const PASSING_STATES: ReadonlySet<FieldState> = new Set<FieldState>([
  'asserted',
  'declared-unknown',
  'declared-withheld',
]);

export type MarkerKind = 'unknown' | 'withheld' | 'not-applicable';

export interface Marker {
  kind: MarkerKind;
  reason?: string;
  /** JSON path of the property that carries the marker. */
  source: string;
}

export type Severity = 'error' | 'warning' | 'info';

export interface Diagnostic {
  severity: Severity;
  code: string;
  message: string;
  path?: string;
  line?: number;
}

export interface FieldResult {
  state: FieldState;
  /** How the value was given, e.g. "spdx-id", "name+url", "purl", "sentinel:NOASSERTION", "marker". */
  form: string;
  /** JSON path where the field is (or would be). Omitted for asserted fields to keep results small. */
  path?: string;
  /** Short excerpt of the value, when there is one. */
  value?: string;
  /** Neutral diagnostics: what was found and where; no advice. Omitted when empty. */
  messages?: string[];
  marker?: Marker;
  line?: number;
}

export type DocumentElementId =
  | 'sbomAuthor'
  | 'sbomAuthorSignature'
  | 'dataFormatName'
  | 'dataFormatVersion'
  | 'generationContext'
  | 'timestamp'
  | 'toolName'
  | 'toolVersion'
  | 'sbomVersion';

export type ComponentElementId =
  | 'producer'
  | 'name'
  | 'version'
  | 'identifiers'
  | 'hashValue'
  | 'hashAlgorithm'
  | 'license'
  | 'dependencies';

export type ElementId = DocumentElementId | ComponentElementId;

export type Category = 'software' | 'hardware' | 'ai' | 'unknown';

export interface ComponentResult {
  /** Position in the result list (0-based). */
  index: number;
  /** JSON path of the component, e.g. "metadata.component" or "components[3].components[0]". */
  path: string;
  line?: number;
  bomRef?: string;
  name?: string;
  version?: string;
  /** CycloneDX component type, as written. */
  type?: string;
  category: Category;
  /** True for metadata.component, the product the BOM describes. */
  isTarget: boolean;
  fields: Record<ComponentElementId, FieldResult>;
  /** Warnings and notes that do not change a field's state. */
  notes: Diagnostic[];
}

export type StateCounts = Record<FieldState, number>;

export interface ElementSummary {
  id: ElementId;
  label: string;
  level: 'document' | 'component';
  /** Whether the element counts towards the scores (the signature does not). */
  scored: boolean;
  /** 1 for document-level elements; number of components for component-level elements. */
  total: number;
  /** Items in a passing state (asserted, declared unknown, declared withheld). */
  pass: number;
  /** Items in the asserted state. */
  asserted: number;
  states: StateCounts;
}

export interface SchemaError {
  path: string;
  pointer: string;
  keyword: string;
  message: string;
  line?: number;
}

export interface CheckResult {
  tool: { name: 'bomcheck'; version: string; rules: string };
  checkedAt: string;
  input: {
    bytes: number;
    sha256?: string;
    parsed: boolean;
    parseError?: string;
    bomFormat?: string;
    specVersion?: string;
  };
  schema: { valid: boolean; errorCount: number; errors: SchemaError[]; truncated: boolean };
  /**
   * Where checking stopped: 'json' when the file is not a JSON object, 'standard' when it does
   * not conform to CycloneDX 1.7 (schema, specVersion, bom-ref rules). Absent when the CISA data
   * fields were checked. The data fields are checked only for files that pass both stages.
   */
  stoppedAt?: 'json' | 'standard';
  /** Null when checking stopped before the data fields. */
  document: Record<DocumentElementId, FieldResult> | null;
  components: ComponentResult[];
  elements: ElementSummary[];
  /** Field states per category and component-level element. */
  byCategory: Record<Category, { components: number; elements: Record<ComponentElementId, StateCounts> }>;
  /** Field states per CycloneDX component type and component-level element. */
  byType: Record<string, { components: number; elements: Record<ComponentElementId, StateCounts> }>;
  /** Null when checking stopped before the data fields. */
  scores: {
    /** 0–100: share of required CISA elements satisfied (asserted, declared unknown or withheld count). */
    compliance: number;
    /** 0–100: same, but only asserted values count. */
    completeness: number;
  } | null;
  /** Conforms to CycloneDX 1.7, lists components, and every scored element is satisfied for every item. */
  compliant: boolean;
  /** Document-level diagnostics (duplicates, graph problems, completeness declarations, markers). */
  diagnostics: Diagnostic[];
  /** Completeness declarations found in compositions. */
  compositions: { aggregate: string; scope: string }[];
  stats: { components: number; targetPresent: boolean; nestedComponents: number };
}

export interface CheckOptions {
  /** SHA-256 of the input bytes, if the caller computed it. */
  sha256?: string;
  /** Reference time for "timestamp in the future" (defaults to now). */
  now?: Date;
  /** Maximum number of schema errors kept in the result (default 500). */
  maxSchemaErrors?: number;
  /** Map JSON paths to line numbers (default true). */
  lineNumbers?: boolean;
  /** Size of the input in bytes, if known (avoids re-encoding large texts). */
  bytes?: number;
}
