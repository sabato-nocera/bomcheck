// Value classification helpers shared by all rules.
//
// The placeholder list is taken from sbom-tools (src/model/known.rs, MIT licence,
// Copyright (c) 2026 SBOM-Tools); see NOTICE.

/** Values generators write instead of data. They declare nothing. */
const PLACEHOLDERS = new Set([
  'tbd',
  'to be determined',
  'todo',
  'n/a',
  'n.a.',
  'placeholder',
  'unspecified',
  'not specified',
  'not available',
  'unavailable',
  'null',
  'nil',
  'undefined',
  'xxx',
  '-',
  '--',
  '?',
]);

/** Extra placeholders that only make sense for versions. */
const VERSION_PLACEHOLDERS = new Set(['latest', '*', 'any', 'x', 'x.x', 'x.x.x', 'x.y.z', 'version']);

export type Sentinel = 'NOASSERTION' | 'UNKNOWN' | 'WITHHELD' | 'NONE';

/**
 * Explicit sentinels SPDX and CycloneDX producers write to assert that a value is unknown
 * (NOASSERTION, UNKNOWN) or that none exists (NONE). WITHHELD is bomcheck's convention for
 * information known to the author but purposefully withheld, which CISA 2026 asks authors to
 * distinguish from unknown information; CycloneDX has no standard value for it.
 */
export function sentinelOf(value: string): Sentinel | undefined {
  const v = value.trim().toUpperCase();
  if (v === 'NOASSERTION' || v === 'UNKNOWN' || v === 'WITHHELD' || v === 'NONE') return v;
  return undefined;
}

export function isPlaceholder(value: string, kind: 'any' | 'version' = 'any'): boolean {
  const v = value.trim().toLowerCase();
  if (PLACEHOLDERS.has(v)) return true;
  if (kind === 'version' && VERSION_PLACEHOLDERS.has(v)) return true;
  return false;
}

export function isBlank(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object') return Object.keys(value as object).length === 0;
  return false;
}

export function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

export function asArray(value: unknown): unknown[] | undefined {
  return Array.isArray(value) ? value : undefined;
}

export function asObject(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** Short excerpt of a value for display. */
export function excerpt(value: unknown, max = 120): string | undefined {
  if (value === undefined) return undefined;
  let s: string;
  if (typeof value === 'string') s = value;
  else {
    try {
      s = JSON.stringify(value) ?? String(value);
    } catch {
      s = String(value);
    }
  }
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

/** Quote a value for a message. */
export function q(value: unknown): string {
  return `"${excerpt(value, 80) ?? ''}"`;
}

/** Convert a JSON Pointer (/components/3/name) into a readable path (components[3].name). */
export function pointerToPath(pointer: string): string {
  if (!pointer || pointer === '/') return '(root)';
  const parts = pointer
    .split('/')
    .slice(1)
    .map((p) => p.replace(/~1/g, '/').replace(/~0/g, '~'));
  let out = '';
  for (const p of parts) {
    if (/^\d+$/.test(p)) out += `[${p}]`;
    else out += (out ? '.' : '') + (/^[A-Za-z_$][\w$-]*$/.test(p) ? p : `["${p}"]`);
  }
  return out || '(root)';
}

/** Convert a readable path back into a JSON Pointer. */
export function pathToPointer(path: string): string {
  if (path === '(root)' || path === '') return '';
  const tokens: string[] = [];
  const re = /([A-Za-z_$][\w$-]*)|\[(\d+)\]|\["((?:[^"\\]|\\.)*)"\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(path)) !== null) {
    tokens.push(m[1] ?? m[2] ?? m[3] ?? '');
  }
  return tokens.map((t) => '/' + t.replace(/~/g, '~0').replace(/\//g, '~1')).join('');
}

