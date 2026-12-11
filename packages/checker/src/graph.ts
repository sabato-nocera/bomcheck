// Dependency graph and completeness declarations (CycloneDX dependencies[] and compositions[]).
import type { Diagnostic } from './types.js';
import { asArray, asObject, asString } from './text.js';

export interface DependencyEntry {
  index: number;
  path: string;
  dependsOn?: string[];
  providesOnly: boolean;
}

export interface Graph {
  /** dependencies[] entries by ref. */
  entries: Map<string, DependencyEntry>;
  /** Every bom-ref declared by a component or service. */
  refs: Set<string>;
  /** ref -> refs of the entries that list it in dependsOn. */
  dependedBy: Map<string, string[]>;
  /** ref -> aggregate declared for its dependencies in compositions[]. */
  dependencyCompleteness: Map<string, string>;
  /** All completeness declarations. */
  compositions: { aggregate: string; scope: string }[];
  diagnostics: Diagnostic[];
}

export function buildGraph(bom: Record<string, unknown>, refPaths: Map<string, string[]>, refs: Set<string>): Graph {
  const diagnostics: Diagnostic[] = [];
  const entries = new Map<string, DependencyEntry>();
  const dependedBy = new Map<string, string[]>();

  for (const [ref, paths] of refPaths) {
    if (paths.length > 1) {
      diagnostics.push({
        severity: 'error',
        code: 'duplicate-bom-ref',
        message: `bom-ref "${ref}" is used ${paths.length} times (${paths.slice(0, 5).join(', ')}${paths.length > 5 ? ', …' : ''}); bom-refs must be unique.`,
        path: paths[0],
      });
    }
  }

  const deps = asArray(bom.dependencies);
  deps?.forEach((d, i) => {
    const o = asObject(d);
    const path = `dependencies[${i}]`;
    const ref = asString(o?.ref);
    if (!ref) return; // reported by the schema
    if (!refs.has(ref)) {
      diagnostics.push({
        severity: 'error',
        code: 'dependency-unknown-ref',
        message: `${path}.ref "${ref}" does not match the bom-ref of any component or service.`,
        path: `${path}.ref`,
      });
    }
    for (const relation of ['dependsOn', 'provides']) {
      asArray(o?.[relation])?.forEach((target, j) => {
        if (typeof target === 'string' && !refs.has(target)) {
          diagnostics.push({
            severity: 'error',
            code: 'dependency-unknown-ref',
            message: `${path}.${relation}[${j}] "${target}" does not match the bom-ref of any component or service.`,
            path: `${path}.${relation}[${j}]`,
          });
        }
      });
    }
    if (entries.has(ref)) {
      diagnostics.push({
        severity: 'warning',
        code: 'dependency-duplicate-entry',
        message: `${path} repeats the entry for "${ref}" already given at ${entries.get(ref)!.path}.`,
        path,
      });
      return;
    }
    const dependsOn = asArray(o?.dependsOn)?.filter((x): x is string => typeof x === 'string');
    entries.set(ref, { index: i, path, dependsOn, providesOnly: dependsOn === undefined && o?.provides !== undefined });
    for (const target of dependsOn ?? []) {
      dependedBy.set(target, [...(dependedBy.get(target) ?? []), ref]);
    }
  });

  const dependencyCompleteness = new Map<string, string>();
  const compositions: { aggregate: string; scope: string }[] = [];
  asArray(bom.compositions)?.forEach((c) => {
    const o = asObject(c);
    const aggregate = asString(o?.aggregate);
    if (!aggregate) return;
    const assemblies = asArray(o?.assemblies)?.filter((x): x is string => typeof x === 'string') ?? [];
    const depRefs = asArray(o?.dependencies)?.filter((x): x is string => typeof x === 'string') ?? [];
    const scope =
      assemblies.length || depRefs.length
        ? [assemblies.length ? `assemblies of ${assemblies.length} ref(s)` : '', depRefs.length ? `dependencies of ${depRefs.length} ref(s)` : '']
            .filter(Boolean)
            .join(', ')
        : 'whole BOM';
    compositions.push({ aggregate, scope });
    for (const r of depRefs) dependencyCompleteness.set(r, aggregate);
  });

  return { entries, refs, dependedBy, dependencyCompleteness, compositions, diagnostics };
}

/** Refs reachable from a start ref through dependsOn. */
export function reachableFrom(graph: Graph, start: string): Set<string> {
  const seen = new Set<string>([start]);
  const stack = [start];
  while (stack.length) {
    const ref = stack.pop()!;
    for (const next of graph.entries.get(ref)?.dependsOn ?? []) {
      if (!seen.has(next)) {
        seen.add(next);
        stack.push(next);
      }
    }
  }
  return seen;
}
