// Builders shared by document- and component-level rules.
import type { FieldResult, FieldState } from './types.js';

/** A field result while rules are running: path and messages always present. */
export type Built = FieldResult & { path: string; messages: string[] };
import { excerpt, isBlank, isPlaceholder, q, sentinelOf } from './text.js';

export function result(state: FieldState, form: string, path: string, messages: string[], value?: unknown): Built {
  const r: Built = { state, form, path, messages };
  const v = excerpt(value);
  if (v !== undefined) r.value = v;
  return r;
}

export function missing(label: string, path: string, form = 'absent', sentence?: string): Built {
  return result('missing', form, path, [`${label}: ${sentence ?? `not found at ${path}.`}`]);
}

export function empty(label: string, path: string, value: unknown): Built {
  return result('empty', 'empty', path, [`${label}: present but empty at ${path}.`], value);
}

export function placeholder(label: string, path: string, value: unknown): Built {
  return result('placeholder', 'placeholder', path, [`${label}: placeholder value ${q(value)} at ${path}.`], value);
}

export function invalid(label: string, path: string, value: unknown, why: string, form = 'invalid'): Built {
  return result('invalid', form, path, [`${label}: ${why} at ${path}.`], value);
}

/** State of a free-text value: sentinel, placeholder, empty, or asserted. */
export function textState(
  label: string,
  path: string,
  value: unknown,
  form: string,
  kind: 'any' | 'version' = 'any',
): Built {
  if (value === undefined) return missing(label, path);
  if (typeof value !== 'string') return invalid(label, path, value, `value is not text (${typeof value})`);
  if (isBlank(value)) return empty(label, path, value);
  const s = sentinelOf(value);
  if (s) return sentinelResult(label, path, s, value);
  if (isPlaceholder(value, kind)) return placeholder(label, path, value);
  return result('asserted', form, path, [], value);
}

export function sentinelResult(label: string, path: string, sentinel: string, value: unknown): Built {
  const state: FieldState = sentinel === 'NONE' ? 'declared-not-applicable' : sentinel === 'WITHHELD' ? 'declared-withheld' : 'declared-unknown';
  const what = state === 'declared-unknown' ? 'unknown' : state === 'declared-withheld' ? 'withheld' : 'not applicable';
  return result(state, `sentinel:${sentinel}`, path, [`${label}: declared ${what} by the value ${sentinel} at ${path}.`], value);
}

/** Pick the best of several candidate results (e.g. several hashes or licences). */
const RANK: Record<FieldState, number> = {
  'asserted': 0,
  'declared-unknown': 1,
  'declared-withheld': 2,
  'declared-not-applicable': 3,
  'invalid': 4,
  'placeholder': 5,
  'empty': 6,
  'missing': 7,
};

export function best(results: Built[]): Built | undefined {
  let pick: Built | undefined;
  for (const r of results) if (!pick || RANK[r.state] < RANK[pick.state]) pick = r;
  return pick;
}

export function rank(state: FieldState): number {
  return RANK[state];
}
