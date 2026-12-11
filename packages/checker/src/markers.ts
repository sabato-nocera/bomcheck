// bomcheck markers: CycloneDX properties that declare a field unknown, withheld or not applicable.
//
//   { "name": "bomcheck:unknown",        "value": "hashes" }
//   { "name": "bomcheck:withheld",       "value": "version: under NDA" }
//   { "name": "bomcheck:not-applicable", "value": "licenses, hashes: hardware part" }
//
// The value lists one or more field names (comma- or semicolon-separated), optionally
// followed by a colon and a free-text reason. Field names may be CycloneDX field names
// ("hashes", "licenses") or CISA element names ("Component Hash Value").
import type { ComponentElementId, Diagnostic, DocumentElementId, Marker, MarkerKind } from './types.js';
import { asArray, asObject, asString, normaliseKey } from './text.js';

export const MARKER_NAMESPACE = 'bomcheck:';

const KIND_BY_NAME: Record<string, MarkerKind> = {
  unknown: 'unknown',
  withheld: 'withheld',
  notapplicable: 'not-applicable',
  na: 'not-applicable',
};

const COMPONENT_FIELDS: Record<string, ComponentElementId[]> = {
  producer: ['producer'],
  componentproducer: ['producer'],
  manufacturer: ['producer'],
  author: ['producer'],
  authors: ['producer'],
  name: ['name'],
  componentname: ['name'],
  version: ['version'],
  componentversion: ['version'],
  identifier: ['identifiers'],
  identifiers: ['identifiers'],
  componentidentifiers: ['identifiers'],
  purl: ['identifiers'],
  cpe: ['identifiers'],
  swid: ['identifiers'],
  swhid: ['identifiers'],
  omniborid: ['identifiers'],
  hash: ['hashValue', 'hashAlgorithm'],
  hashes: ['hashValue', 'hashAlgorithm'],
  hashvalue: ['hashValue', 'hashAlgorithm'],
  componenthashvalue: ['hashValue', 'hashAlgorithm'],
  hashalgorithm: ['hashAlgorithm'],
  componenthashalgorithm: ['hashAlgorithm'],
  license: ['license'],
  licenses: ['license'],
  componentlicense: ['license'],
  dependency: ['dependencies'],
  dependencies: ['dependencies'],
  dependson: ['dependencies'],
  dependencyrelationship: ['dependencies'],
  componentdependencyrelationship: ['dependencies'],
};

const DOCUMENT_FIELDS: Record<string, DocumentElementId[]> = {
  sbomauthor: ['sbomAuthor'],
  author: ['sbomAuthor'],
  authors: ['sbomAuthor'],
  signature: ['sbomAuthorSignature'],
  sbomauthorsignature: ['sbomAuthorSignature'],
  bomformat: ['dataFormatName'],
  sbomdataformatname: ['dataFormatName'],
  specversion: ['dataFormatVersion'],
  sbomdataformatversion: ['dataFormatVersion'],
  lifecycle: ['generationContext'],
  lifecycles: ['generationContext'],
  generationcontext: ['generationContext'],
  sbomgenerationcontext: ['generationContext'],
  timestamp: ['timestamp'],
  sbomtimestamp: ['timestamp'],
  tool: ['toolName', 'toolVersion'],
  tools: ['toolName', 'toolVersion'],
  toolname: ['toolName', 'toolVersion'],
  sbomtoolname: ['toolName', 'toolVersion'],
  toolversion: ['toolVersion'],
  sbomtoolversion: ['toolVersion'],
  version: ['sbomVersion'],
  sbomversion: ['sbomVersion'],
  serialnumber: ['sbomVersion'],
};

export interface MarkerSet<K extends string> {
  markers: Partial<Record<K, Marker>>;
  diagnostics: Diagnostic[];
}

/** Read bomcheck markers from one properties array. */
function readMarkers<K extends string>(
  holder: Record<string, unknown> | undefined,
  holderPath: string,
  fields: Record<string, K[]>,
  out: MarkerSet<K>,
): void {
  const props = asArray(holder?.properties);
  if (!props) return;
  props.forEach((raw, i) => {
    const prop = asObject(raw);
    const name = asString(prop?.name);
    if (!name || !name.toLowerCase().startsWith(MARKER_NAMESPACE)) return;
    const path = `${holderPath}.properties[${i}]`;
    const kindKey = normaliseKey(name.slice(MARKER_NAMESPACE.length));
    if (kindKey === 'partnumber') return; // an identifier, read elsewhere
    const kind = KIND_BY_NAME[kindKey];
    if (!kind) {
      out.diagnostics.push({
        severity: 'warning',
        code: 'marker-unrecognised',
        message: `Property name "${name}" is not a recognised bomcheck marker.`,
        path,
      });
      return;
    }
    const value = asString(prop?.value) ?? '';
    const colon = value.indexOf(':');
    const fieldPart = colon >= 0 ? value.slice(0, colon) : value;
    const reason = colon >= 0 ? value.slice(colon + 1).trim() || undefined : undefined;
    const names = fieldPart
      .split(/[,;]/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (names.length === 0) {
      out.diagnostics.push({
        severity: 'warning',
        code: 'marker-no-field',
        message: `Property "${name}" names no field.`,
        path,
      });
      return;
    }
    for (const n of names) {
      const targets = fields[normaliseKey(n)];
      if (!targets) {
        out.diagnostics.push({
          severity: 'warning',
          code: 'marker-unknown-field',
          message: `Property "${name}" names "${n}", which is not a field bomcheck recognises here.`,
          path,
        });
        continue;
      }
      for (const t of targets) {
        if (!out.markers[t]) out.markers[t] = { kind, reason, source: path };
      }
    }
  });
}

export function componentMarkers(component: Record<string, unknown>, path: string): MarkerSet<ComponentElementId> {
  const out: MarkerSet<ComponentElementId> = { markers: {}, diagnostics: [] };
  readMarkers(component, path, COMPONENT_FIELDS, out);
  return out;
}

/** Document-level markers may sit in metadata.properties or in the top-level properties. */
export function documentMarkers(bom: Record<string, unknown>): MarkerSet<DocumentElementId> {
  const out: MarkerSet<DocumentElementId> = { markers: {}, diagnostics: [] };
  readMarkers(asObject(bom.metadata), 'metadata', DOCUMENT_FIELDS, out);
  readMarkers(bom, '(root)', DOCUMENT_FIELDS, out);
  // Top-level path reads better without the "(root)." prefix.
  for (const d of out.diagnostics) if (d.path?.startsWith('(root).')) d.path = d.path.slice(7);
  for (const m of Object.values(out.markers) as Marker[]) if (m.source.startsWith('(root).')) m.source = m.source.slice(7);
  return out;
}

export function markerForm(m: Marker): string {
  return `marker:${m.kind}`;
}

export function markerState(m: Marker): 'declared-unknown' | 'declared-withheld' | 'declared-not-applicable' {
  return m.kind === 'unknown' ? 'declared-unknown' : m.kind === 'withheld' ? 'declared-withheld' : 'declared-not-applicable';
}

export function markerMessage(m: Marker, label: string): string {
  const what = m.kind === 'unknown' ? 'unknown' : m.kind === 'withheld' ? 'withheld' : 'not applicable';
  return `${label} declared ${what} by property ${m.source}${m.reason ? ` (reason: "${m.reason}")` : ''}.`;
}
