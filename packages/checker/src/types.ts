// Result types for bomcheck.
// A "field" is one CISA 2026 data field, either at document level or for one component.

/** The eight states a CISA data field can be in. */
export type FieldState =
  | 'asserted' // a value that passes the format checks
  | 'declared-unknown' // the author states the value is unknown to them
  | 'declared-withheld' // the author states the value is known but purposefully withheld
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

/**
 * States that satisfy a CISA 2026 element. CISA asks authors to state explicitly whether
 * information is unknown or withheld, so both explicit statements count for compliance.
 */
export const PASSING_STATES: ReadonlySet<FieldState> = new Set<FieldState>(['asserted', 'declared-unknown', 'declared-withheld']);

export type Severity = 'error' | 'warning' | 'info';

export interface Diagnostic {
  severity: Severity;
  code: string;
  message: string;
  path?: string;
  line?: number;
  column?: number;
  /** The text of the line, for showing where the problem is. */
  excerpt?: string;
  /** Position of the problem within excerpt (0-based). */
  caret?: number;
  /** What to do about it. */
  hint?: string;
}

export interface FieldResult {
  state: FieldState;
  /** How the value was given, e.g. "spdx-id", "name+url", "purl", "sentinel:NOASSERTION". */
  form: string;
  /** JSON path where the field is (or would be). Omitted for asserted fields to keep results small. */
  path?: string;
  /** Short excerpt of the value, when there is one. */
  value?: string;
  /** Neutral diagnostics: what was found and where; no advice. Omitted when empty. */
  messages?: string[];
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
}

/** What the top-level signature check found, signer by signer. */
export interface SignatureInfo {
  form: 'single' | 'signers' | 'chain';
  signers: {
    ok: boolean;
    /** False when the BOM gives no public key or certificate to verify with. */
    verifiable: boolean;
    algorithm?: string;
    /** SHA-256 of the key's RFC 7638 thumbprint input, hex. */
    fingerprint?: string;
    /** Common name of the signing certificate, when one is given. */
    subject?: string;
    problem?: string;
  }[];
}

export type StateCounts = Record<FieldState, number>;

export interface ElementSummary {
  id: ElementId;
  label: string;
  level: 'document' | 'component';
  /** Whether the element counts towards the scores (all CISA 2026 elements do). */
  scored: boolean;
  /** 1 for document-level elements; number of components for component-level elements. */
  total: number;
  /** Items in a passing state (asserted or declared unknown). */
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
    /** 0–100: share of required CISA elements satisfied (asserted or declared unknown count). */
    compliance: number;
    /** 0–100: same, but only asserted values count. */
    completeness: number;
  } | null;
  /** Conforms to CycloneDX 1.7, lists components, and every scored element is satisfied for every item. */
  compliant: boolean;
  /** Why checking stopped at stage 1 or 2 (JSON or CycloneDX 1.7 problems). Empty otherwise. */
  diagnostics: Diagnostic[];
  /** The top-level signature, signer by signer; null when there is none or checking stopped. */
  signature: SignatureInfo | null;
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
  /**
   * Text to take line numbers from, when it differs only in layout from the input (e.g. the
   * file the student selected, before bomcheck signed and re-wrote it).
   */
  linesFrom?: string;
}
