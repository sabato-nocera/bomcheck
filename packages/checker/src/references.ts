// Follow the bundled schema so a bom-ref on a contact or licence cannot be
// mistaken for the component or service required by dependencies[].
import specification from '../schemas/bom-1.7.schema.json' with { type: 'json' };
import { asObject } from './text.js';

interface Shape {
  $ref?: string;
  properties?: Record<string, Shape>;
  items?: Shape;
  oneOf?: Shape[];
  anyOf?: Shape[];
  allOf?: Shape[];
  then?: Shape;
  else?: Shape;
}
const root = specification as unknown as Shape & { definitions: Record<string, Shape> };

export function indexReferences(bom: Record<string, unknown>) {
  const paths = new Map<string, string[]>();
  const endpoints = new Set<string>();
  const linkedBoms: { path: string; url: string; assessed: false }[] = [];

  function walk(value: unknown, path: string, initial: Shape[]) {
    if (!value || typeof value !== 'object') return;
    const shapes = new Set(initial);
    for (const shape of shapes) {
      const ref = shape.$ref;
      if (ref?.startsWith('#/definitions/')) {
        const definition = root.definitions[ref.slice('#/definitions/'.length)];
        if (definition) shapes.add(definition);
      }
      for (const child of [...(shape.oneOf ?? []), ...(shape.anyOf ?? []), ...(shape.allOf ?? []), shape.then, shape.else]) {
        if (child) shapes.add(child);
      }
    }
    const variants = [...shapes];
    if (Array.isArray(value)) {
      const items = variants.flatMap(s => s.items ?? []);
      if (items.length) value.forEach((v, i) => walk(v, `${path}[${i}]`, items));
      return;
    }
    const obj = asObject(value)!;
    const ref = obj['bom-ref'];
    if (typeof ref === 'string' && variants.some(s => s.properties?.['bom-ref'])) {
      if (!paths.has(ref)) paths.set(ref, []);
      paths.get(ref)!.push(path);
      if (shapes.has(root.definitions.component!) || shapes.has(root.definitions.service!)) endpoints.add(ref);
    }
    if (shapes.has(root.definitions.externalReference!) && obj.type === 'bom' && typeof obj.url === 'string') {
      linkedBoms.push({ path, url: obj.url, assessed: false });
    }
    for (const [k, child] of Object.entries(obj)) {
      if (!child || typeof child !== 'object') continue;
      const children = variants.flatMap(s => s.properties && Object.hasOwn(s.properties, k) ? [s.properties[k]!] : []);
      if (children.length) walk(child, path ? `${path}.${k}` : k, children);
    }
  }
  walk(bom, '', [root]);
  return { paths, endpoints, linkedBoms };
}
