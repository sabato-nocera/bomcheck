// SPDX licence checks (spdx-expression-parse, spdx-license-ids; see NOTICE).
import parse from 'spdx-expression-parse';
import ids from 'spdx-license-ids/index.json' with { type: 'json' };
import deprecatedIds from 'spdx-license-ids/deprecated.json' with { type: 'json' };

const CURRENT = new Set<string>((ids as string[]).map((s) => s.toLowerCase()));
const DEPRECATED = new Set<string>((deprecatedIds as string[]).map((s) => s.toLowerCase()));

export function isSpdxId(id: string): boolean {
  const k = id.trim().toLowerCase();
  return CURRENT.has(k) || DEPRECATED.has(k);
}

export function isDeprecatedSpdxId(id: string): boolean {
  return DEPRECATED.has(id.trim().toLowerCase());
}

type Node = { license?: string; plus?: boolean; exception?: string; left?: Node; right?: Node; conjunction?: string };

function collectIds(node: Node, out: string[]): void {
  if (node.license) out.push(node.license);
  if (node.left) collectIds(node.left, out);
  if (node.right) collectIds(node.right, out);
}

export interface ExpressionCheck {
  ok: boolean;
  error?: string;
  ids: string[];
  deprecated: string[];
}

/** Parse an SPDX licence expression. LicenseRef-* and DocumentRef-* references are accepted. */
export function checkExpression(expr: string): ExpressionCheck {
  try {
    const tree = parse(expr.trim()) as Node;
    const found: string[] = [];
    collectIds(tree, found);
    const deprecated = found.filter((i) => !/^(LicenseRef|DocumentRef)-/i.test(i) && isDeprecatedSpdxId(i));
    return { ok: true, ids: found, deprecated };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e), ids: [], deprecated: [] };
  }
}
