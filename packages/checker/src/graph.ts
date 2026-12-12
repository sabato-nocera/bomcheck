// Dependency graph and completeness declarations (CycloneDX dependencies[] and compositions[]).
import type { Diagnostic } from './types.js';
import { asArray, asObject, asString } from './text.js';

export interface DependencyEntry {
  index: number;
  path: string;
  dependsOn?: string[];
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

export function collectServiceRefs(services: unknown, refs: Map<string, string[]>, path = 'services'): void {
  const arr = asArray(services);
  if (!arr) return;
  arr.forEach((s, i) => {
    const o = asObject(s);
    const ref = asString(o?.['bom-ref']);
    const p = `${path}[${i}]`;
    if (ref) refs.set(ref, [...(refs.get(ref) ?? []), p]);
    if (o?.services) collectServiceRefs(o.services, refs, `${p}.services`);
  });
}

export function buildGraph(bom: Record<string, unknown>, refPaths: Map<string, string[]>): Graph {
  const diagnostics: Diagnostic[] = [];
  const entries = new Map<string, DependencyEntry>();
  const dependedBy = new Map<string, string[]>();
  const refs = new Set(refPaths.keys());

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
    asArray(o?.dependsOn)?.forEach((target, j) => {
      if (typeof target === 'string' && !refs.has(target)) {
        diagnostics.push({
          severity: 'error',
          code: 'dependency-unknown-ref',
          message: `${path}.dependsOn[${j}] "${target}" does not match the bom-ref of any component or service.`,
          path: `${path}.dependsOn[${j}]`,
        });
      }
    });
    if (entries.has(ref)) {
      diagnostics.push({
        severity: 'error',
        code: 'dependency-duplicate-entry',
        message: `${path} is a second entry for "${ref}", which already has one at ${entries.get(ref)!.path}.`,
        hint: `Each component has at most one entry in "dependencies". Merge the two into one entry for "${ref}", keeping in "dependsOn" only the components it really needs.`,
        path,
      });
      return;
    }
    const dependsOn = asArray(o?.dependsOn)?.filter((x): x is string => typeof x === 'string');
    entries.set(ref, { index: i, path, dependsOn });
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
