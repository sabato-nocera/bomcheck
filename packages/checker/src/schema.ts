// Validation against the official CycloneDX 1.7 JSON schema (Apache-2.0, CycloneDX/specification).
import Ajv, { type ErrorObject, type ValidateFunction } from 'ajv';
import addFormats from 'ajv-formats';
import { fullFormats } from 'ajv-formats/dist/formats.js';
import bomSchema from '../schemas/bom-1.7.schema.json' with { type: 'json' };
import spdxSchema from '../schemas/spdx.schema.json' with { type: 'json' };
import jsfSchema from '../schemas/jsf-0.82.schema.json' with { type: 'json' };
import cryptoSchema from '../schemas/cryptography-defs.schema.json' with { type: 'json' };
import type { SchemaError } from './types.js';
import { pointerToPath } from './text.js';

let validator: ValidateFunction | undefined;
let rootSchema: Record<string, unknown> | undefined;

/** Stable JSON text with sorted keys, so equal values give equal strings. */
function canonical(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  const o = v as Record<string, unknown>;
  return '{' + Object.keys(o).sort().map((k) => JSON.stringify(k) + ':' + canonical(o[k])).join(',') + '}';
}

/** 53-bit string hash (cyrb53). */
function hash53(str: string): number {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/**
 * Ajv's built-in uniqueItems compares objects pairwise (quadratic), which takes hours on
 * BOMs with 100,000 components. The schemas are rewritten to use this linear version.
 */
function fastUnique(schema: boolean, data: unknown[]): boolean {
  if (!schema || !Array.isArray(data)) return true;
  const seen = new Map<number, number[]>();
  for (let i = 0; i < data.length; i++) {
    const text = canonical(data[i]);
    const h = hash53(text);
    const prev = seen.get(h);
    if (prev) {
      for (const j of prev) {
        if (canonical(data[j]) === text) {
          (fastUnique as unknown as { errors: unknown[] }).errors = [
            { keyword: 'uniqueItems', message: 'must NOT have duplicate items', params: { i, j } },
          ];
          return false;
        }
      }
      prev.push(i);
    } else seen.set(h, [i]);
  }
  return true;
}

function rewriteUniqueItems<T>(node: T): T {
  if (Array.isArray(node)) return node.map(rewriteUniqueItems) as T;
  if (!node || typeof node !== 'object') return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
    if (k === 'uniqueItems' && v === true) out.bomcheckUniqueItems = true;
    else out[k] = rewriteUniqueItems(v);
  }
  return out as T;
}

const URI_REFERENCE = fullFormats['uri-reference'] as RegExp;

/**
 * RFC 3987 IRI-reference: map the IRI to a URI by percent-encoding its non-ASCII characters
 * (RFC 3987, section 3.1) and check the result against RFC 3986. C1 controls and Unicode
 * noncharacters are not allowed in IRIs.
 */
export function isIriReference(s: string): boolean {
  let ascii = '';
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    if (cp < 0x80) {
      ascii += ch;
      continue;
    }
    if (cp <= 0x9f || (cp >= 0xfdd0 && cp <= 0xfdef) || (cp & 0xfffe) === 0xfffe || (cp >= 0xd800 && cp <= 0xdfff)) return false;
    ascii += encodeURIComponent(ch);
  }
  // A relative reference cannot have ':' in its first path segment (RFC 3986, path-noscheme).
  if (!/^[a-z][a-z0-9+\-.]*:/i.test(ascii) && /^[^/?#]*:/.test(ascii)) return false;
  if (!authorityOk(ascii)) return false;
  return URI_REFERENCE.test(ascii);
}

/** RFC 3986 details that ajv-formats' patterns let through: one '@' in the authority, a numeric
 * port, and square brackets only around an IP literal host. */
function authorityOk(ascii: string): boolean {
  const m = /^(?:[a-z][a-z0-9+\-.]*:)?\/\/([^/?#]*)(.*)$/is.exec(ascii);
  const rest = m ? m[2]! : ascii.replace(/^[a-z][a-z0-9+\-.]*:/i, '');
  if (/[[\]]/.test(rest)) return false;
  if (!m) return true;
  const authority = m[1]!;
  if ((authority.match(/@/g)?.length ?? 0) > 1) return false;
  const hostPort = authority.slice(authority.lastIndexOf('@') + 1);
  let port = '';
  if (hostPort.startsWith('[')) {
    const close = hostPort.indexOf(']');
    if (close < 0) return false;
    port = hostPort.slice(close + 1);
  } else {
    if (/[[\]]/.test(hostPort)) return false;
    const colon = hostPort.indexOf(':');
    port = colon >= 0 ? hostPort.slice(colon) : '';
  }
  return port === '' || /^:\d*$/.test(port);
}

const AJV_URI = fullFormats.uri as (s: string) => boolean;

export function isUri(s: string): boolean {
  return AJV_URI(s) && authorityOk(s);
}

const RFC3339_DATE_TIME = /^\d{4}-\d{2}-\d{2}[Tt](?:[01]\d|2[0-3]):[0-5]\d:(?:[0-5]\d|60)(?:\.\d+)?(?:[Zz]|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;
const AJV_DATE_TIME = (fullFormats['date-time'] as { validate: (s: string) => boolean }).validate;

/** RFC 3339 date-time (section 5.6), with valid calendar dates and leap seconds only at 23:59:60 UTC. */
export function isDateTime(s: string): boolean {
  // Long second fractions are valid; ajv-formats only needs the first digits.
  return RFC3339_DATE_TIME.test(s) && AJV_DATE_TIME(s.replace(/\.(\d{3})\d+/, '.$1'));
}

// RFC 6531 address: a dot-atom or quoted local part, '@', and a domain of labels that do not
// start or end with '-' (or an address literal). Non-ASCII letters are allowed.
const ATEXT = "(?:[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]|[^\\x00-\\x7F\\s])";
const LOCAL = `(?:${ATEXT}+(?:\\.${ATEXT}+)*|"(?:[^"\\\\]|\\\\.)*")`;
const LABEL = '(?:[\\p{L}\\p{N}](?:[\\p{L}\\p{N}\\p{M}-]*[\\p{L}\\p{N}\\p{M}])?)';
const IDN_EMAIL = new RegExp(`^${LOCAL}@(?:${LABEL}(?:\\.${LABEL})*|\\[[^\\[\\]\\s]+\\])$`, 'u');

export function isIdnEmail(s: string): boolean {
  return IDN_EMAIL.test(s);
}

/** The string formats used by the CycloneDX 1.7 schemas: date, date-time, iri-reference, idn-email, uri. */
export function configureFormats(ajv: Ajv): Ajv {
  addFormats(ajv);
  // Formats used by the CycloneDX schema that ajv-formats does not provide.
  ajv.addFormat('iri-reference', { type: 'string', validate: isIriReference });
  ajv.addFormat('idn-email', { type: 'string', validate: isIdnEmail });
  ajv.addFormat('uri', { type: 'string', validate: isUri });
  // RFC 3339 date-time: ajv-formats also accepts a space separator and offsets without a colon.
  ajv.addFormat('date-time', { type: 'string', validate: isDateTime });
  return ajv;
}

function getValidator(): ValidateFunction {
  if (validator) return validator;
  const ajv = new Ajv({ strict: false, allErrors: true, validateFormats: true, allowUnionTypes: true, verbose: true });
  configureFormats(ajv);
  ajv.addKeyword({ keyword: 'bomcheckUniqueItems', type: 'array', schemaType: 'boolean', errors: true, validate: fastUnique });
  ajv.addSchema(rewriteUniqueItems(spdxSchema as object));
  ajv.addSchema(rewriteUniqueItems(jsfSchema as object));
  ajv.addSchema(rewriteUniqueItems(cryptoSchema as object));
  rootSchema = rewriteUniqueItems(bomSchema as Record<string, unknown>);
  validator = ajv.compile(rootSchema);
  return validator;
}

/** Compile the schema ahead of time (optional; the first validation does it otherwise). */
export function warmUpSchema(): void {
  getValidator();
}

/** Schema nodes under a CycloneDX "Requirement: …" description, mapped to that description. */
let requirements: WeakMap<object, string> | undefined;

function indexRequirements(): WeakMap<object, string> {
  const map = new WeakMap<object, string>();
  const tag = (node: unknown, text: string) => {
    if (!node || typeof node !== 'object' || map.has(node as object)) return;
    map.set(node as object, text);
    for (const v of Object.values(node as Record<string, unknown>)) tag(v, text);
  };
  const walk = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    const d = (node as { description?: unknown }).description;
    if (typeof d === 'string' && /^Requirement:/i.test(d.trim())) {
      tag(node, d.trim().replace(/^Requirement:\s*/i, '').replace(/`/g, '"'));
    }
    for (const v of Object.values(node as Record<string, unknown>)) walk(v);
  };
  walk(rootSchema);
  return map;
}

function requirement(e: ErrorObject): string | undefined {
  requirements ??= indexRequirements();
  const ps = e.parentSchema;
  return ps && typeof ps === 'object' ? requirements.get(ps) : undefined;
}

function describe(e: ErrorObject): string {
  const p = e.params as Record<string, unknown>;
  const req = requirement(e);
  if (req && (e.keyword === 'not' || e.keyword === 'if' || e.keyword === 'const')) return req;
  switch (e.keyword) {
    case 'not':
      return 'matches a form the schema forbids';
    case 'required':
      return `required property "${String(p.missingProperty)}" is missing`;
    case 'additionalProperties':
      return `property "${String(p.additionalProperty)}" is not allowed here`;
    case 'type':
      return `must be of type ${String(p.type)}`;
    case 'enum': {
      const allowed = (p.allowedValues as unknown[] | undefined) ?? [];
      const shown = allowed.slice(0, 8).map((v) => JSON.stringify(v)).join(', ');
      return `value is not one of the allowed values (${shown}${allowed.length > 8 ? ', …' : ''})`;
    }
    case 'const':
      return `must be ${JSON.stringify(p.allowedValue)}`;
    case 'pattern':
      return `does not match the required pattern ${String(p.pattern)}`;
    case 'format':
      return `is not a valid ${String(p.format)}`;
    case 'minItems':
      return `must contain at least ${String(p.limit)} item(s)`;
    case 'uniqueItems':
      return `items must be unique (items ${String(p.j)} and ${String(p.i)} are identical)`;
    case 'oneOf':
      return 'does not match exactly one of the allowed forms';
    case 'anyOf':
      return 'does not match any of the allowed forms';
    case 'minimum':
      return `must be at least ${String(p.limit)}`;
    default:
      return e.message ?? `fails "${e.keyword}"`;
  }
}

export interface SchemaOutcome {
  valid: boolean;
  errorCount: number;
  errors: SchemaError[];
  truncated: boolean;
}

export function validateSchema(doc: unknown, maxErrors = 500): SchemaOutcome {
  const validate = getValidator();
  const ok = validate(doc) as boolean;
  if (ok) return { valid: true, errorCount: 0, errors: [], truncated: false };
  const raw = validate.errors ?? [];
  // Deduplicate: oneOf/anyOf branches often report the same problem several times.
  const seen = new Set<string>();
  const errors: SchemaError[] = [];
  for (const e of raw) {
    // An if/then failure is reported twice: once by the failing rule inside "then", once as "if".
    if (e.keyword === 'if') continue;
    const message = describe(e);
    const key = `${e.instancePath}|${e.keyword}|${message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    errors.push({ pointer: e.instancePath, path: pointerToPath(e.instancePath), keyword: e.keyword, message });
  }
  // Put specific errors before the generic oneOf/anyOf summaries.
  errors.sort((a, b) => {
    const ga = a.keyword === 'oneOf' || a.keyword === 'anyOf' ? 1 : 0;
    const gb = b.keyword === 'oneOf' || b.keyword === 'anyOf' ? 1 : 0;
    return ga - gb || a.pointer.localeCompare(b.pointer);
  });
  return {
    valid: false,
    errorCount: errors.length,
    errors: errors.slice(0, maxErrors),
    truncated: errors.length > maxErrors,
  };
}
