// Component-level CISA 2026 data fields: Producer, Name, Version, Identifiers,
// Hash Value, Hash Algorithm, License, Dependency Relationship.
//
// Rule logic is ported from sbom-tools (src/quality/compliance/cisa2026.rs, MIT) and
// sbomqs (pkg/scorer/v2/profiles/ntia_2026.go, Apache-2.0), adjusted to the readings
// of CISA 2026 documented in docs/rules.md.
import type { Category, ComponentElementId, ComponentResult, Diagnostic } from './types.js';
import type { Built } from './field.js';
import { asArray, asObject, asString, isBlank, isPlaceholder, q, sentinelOf, usesReservedDomain } from './text.js';
import { best, empty, invalid, missing, placeholder, result, sentinelResult, textState, withMarker } from './field.js';
import { componentMarkers } from './markers.js';
import {
  checkCpe,
  checkOmnibor,
  checkPurl,
  checkSwhid,
  expectedCpePart,
  isDeviceIdentifierProperty,
  PART_NUMBER_PROPERTY,
} from './identifiers.js';
import { fabricatedDigest, NIST_APPROVED, plausibleDigest } from './hashes.js';
import { checkExpression, isDeprecatedSpdxId, isSpdxId } from './licenses.js';
import type { Graph } from './graph.js';
import { COMPONENT_LABELS, categoryOf } from './meta.js';

export { COMPONENT_LABELS, categoryOf };


export interface RawComponent {
  obj: Record<string, unknown>;
  path: string;
  isTarget: boolean;
}

/** metadata.component first, then components[] depth-first (nested components included). */
export function collectComponents(bom: Record<string, unknown>): RawComponent[] {
  const out: RawComponent[] = [];
  const walk = (arr: unknown, path: string) => {
    asArray(arr)?.forEach((c, i) => {
      const obj = asObject(c);
      const p = `${path}[${i}]`;
      if (!obj) return;
      out.push({ obj, path: p, isTarget: false });
      if (obj.components) walk(obj.components, `${p}.components`);
    });
  };
  const target = asObject(asObject(bom.metadata)?.component);
  if (target) {
    out.push({ obj: target, path: 'metadata.component', isTarget: true });
    if (target.components) walk(target.components, 'metadata.component.components');
  }
  walk(bom.components, 'components');
  return out;
}

// ---------------------------------------------------------------- producer

function producer(c: Record<string, unknown>, path: string, notes: Diagnostic[]): Built {
  const label = COMPONENT_LABELS.producer;
  const cands: Built[] = [];

  if (c.manufacturer !== undefined) {
    const p = `${path}.manufacturer`;
    const m = asObject(c.manufacturer);
    if (!m) cands.push(invalid(label, p, c.manufacturer, 'manufacturer is not an object'));
    else if (isBlank(m)) cands.push(empty(label, p, m));
    else {
      const name = asString(m.name);
      if (name !== undefined) cands.push(textState(label, `${p}.name`, name, 'manufacturer'));
      else cands.push(invalid(label, p, m, 'the manufacturer has no name', 'manufacturer-without-name'));
      const urls = (asArray(m.url) ?? []).filter((u): u is string => typeof u === 'string');
      const emails = (asArray(m.contact) ?? []).map((x) => asString(asObject(x)?.email)).filter((e): e is string => !!e);
      for (const v of [...urls, ...emails]) {
        if (usesReservedDomain(v)) {
          notes.push({ severity: 'warning', code: 'reserved-domain', message: `${label}: ${q(v)} uses a reserved documentation domain.`, path: p });
        }
      }
    }
  }

  if (c.authors !== undefined) {
    const p = `${path}.authors`;
    const authors = asArray(c.authors);
    if (!authors) cands.push(invalid(label, p, c.authors, 'authors is not a list'));
    else if (authors.length === 0) cands.push(empty(label, p, authors));
    else
      authors.forEach((a, i) => {
        const ao = asObject(a);
        const ap = `${p}[${i}]`;
        const name = asString(ao?.name);
        if (name !== undefined) cands.push(textState(label, `${ap}.name`, name, 'authors'));
        else if (ao && !isBlank(ao)) cands.push(invalid(label, ap, a, 'the author has no name', 'author-without-name'));
        else cands.push(empty(label, ap, a));
        const email = asString(ao?.email);
        if (email && usesReservedDomain(email)) {
          notes.push({ severity: 'warning', code: 'reserved-domain', message: `${label}: ${q(email)} uses a reserved documentation domain.`, path: ap });
        }
      });
  }

  if (c.author !== undefined) {
    cands.push(textState(label, `${path}.author`, c.author, 'author(deprecated)'));
  }

  const pick = best(cands);
  if (pick) {
    if (pick.state === 'asserted' && cands.length > 1) {
      const forms = [...new Set(cands.filter((x) => x.state === 'asserted').map((x) => x.form))];
      pick.form = forms.join('+');
    }
    // Keep the other candidates' problems visible.
    for (const x of cands) if (x !== pick && x.state !== 'asserted') pick.messages.push(...x.messages);
    return pick;
  }
  const supplier = asObject(c.supplier);
  if (supplier && !isBlank(supplier)) {
    return missing(
      label,
      `${path}.manufacturer`,
      'supplier-only',
      `Only ${path}.supplier is given; CISA 2026 distinguishes the producer from a supplier or distributor.`,
    );
  }
  return missing(label, `${path}.manufacturer`, 'absent', `Neither ${path}.manufacturer nor ${path}.authors is present.`);
}

// ---------------------------------------------------------------- version

function version(c: Record<string, unknown>, path: string): Built {
  const label = COMPONENT_LABELS.version;
  if (c.version === undefined) {
    if (typeof c.versionRange === 'string') {
      return invalid(label, `${path}.versionRange`, c.versionRange, 'only a versionRange is given; a range is not a version', 'versionRange');
    }
    return missing(label, `${path}.version`);
  }
  return textState(label, `${path}.version`, c.version, 'version', 'version');
}

// ---------------------------------------------------------------- identifiers

function identifiers(c: Record<string, unknown>, path: string, type: string | undefined, notes: Diagnostic[]): Built {
  const label = COMPONENT_LABELS.identifiers;
  const items: Built[] = [];
  const componentVersion = asString(c.version);

  const stringId = (key: string, raw: unknown, p: string, validate: (s: string) => string | undefined) => {
    if (raw === undefined) return;
    if (typeof raw !== 'string') return void items.push(invalid(label, p, raw, `${key} is not text`, key));
    if (isBlank(raw)) return void items.push(empty(label, p, raw));
    const s = sentinelOf(raw);
    if (s) return void items.push(sentinelResult(label, p, s, raw));
    if (isPlaceholder(raw)) return void items.push(placeholder(label, p, raw));
    const problem = validate(raw);
    if (problem) items.push(invalid(label, p, raw, problem, key));
    else items.push(result('asserted', key, p, [], raw));
  };

  stringId('purl', c.purl, `${path}.purl`, (s) => {
    const chk = checkPurl(s);
    if (!chk.ok) return `${q(s)} is not a valid PURL (${chk.error})`;
    if (chk.version && componentVersion && chk.version !== componentVersion && !sentinelOf(componentVersion)) {
      notes.push({
        severity: 'warning',
        code: 'purl-version-mismatch',
        message: `${label}: the PURL version "${chk.version}" differs from ${path}.version "${componentVersion}".`,
        path: `${path}.purl`,
      });
    }
    return undefined;
  });

  stringId('cpe', c.cpe, `${path}.cpe`, (s) => {
    const chk = checkCpe(s);
    if (!chk.ok) return `${q(s)} is not a valid CPE 2.3 formatted string or CPE 2.2 URI`;
    const expected = expectedCpePart(type);
    if (expected && chk.part && chk.part !== '*' && chk.part !== '-' && chk.part !== expected) {
      const names: Record<string, string> = { a: 'application', h: 'hardware', o: 'operating system' };
      notes.push({
        severity: 'warning',
        code: 'cpe-part-mismatch',
        message: `${label}: the CPE part "${chk.part}" (${names[chk.part] ?? chk.part}) does not match the component type "${type}".`,
        path: `${path}.cpe`,
      });
    }
    return undefined;
  });

  if (c.swid !== undefined) {
    const p = `${path}.swid`;
    const tagId = asString(asObject(c.swid)?.tagId);
    if (!tagId || isBlank(tagId)) items.push(invalid(label, p, c.swid, 'SWID tag without a tagId', 'swid'));
    else items.push(result('asserted', 'swid', p, [], tagId));
  }

  asArray(c.omniborId)?.forEach((v, i) =>
    stringId('omniborId', v, `${path}.omniborId[${i}]`, (s) => (checkOmnibor(s) ? undefined : `${q(s)} is not an OmniBOR gitoid`)),
  );
  if (Array.isArray(c.omniborId) && c.omniborId.length === 0) items.push(empty(label, `${path}.omniborId`, c.omniborId));

  asArray(c.swhid)?.forEach((v, i) =>
    stringId('swhid', v, `${path}.swhid[${i}]`, (s) => (checkSwhid(s) ? undefined : `${q(s)} is not a SWHID`)),
  );
  if (Array.isArray(c.swhid) && c.swhid.length === 0) items.push(empty(label, `${path}.swhid`, c.swhid));

  asArray(c.properties)?.forEach((pr, i) => {
    const o = asObject(pr);
    const name = asString(o?.name);
    if (!name) return;
    if (isDeviceIdentifierProperty(name) || name.toLowerCase() === PART_NUMBER_PROPERTY) {
      stringId(name.toLowerCase() === PART_NUMBER_PROPERTY ? PART_NUMBER_PROPERTY : name, o?.value ?? '', `${path}.properties[${i}].value`, () => undefined);
    }
  });

  const asserted = items.filter((x) => x.state === 'asserted');
  if (asserted.length) {
    const forms = [...new Set(asserted.map((x) => x.form))];
    const out = result('asserted', forms.join('+'), asserted[0]!.path, [], asserted[0]!.value);
    for (const x of items) if (x.state !== 'asserted') out.messages.push(...x.messages);
    if (!forms.includes('purl') && !forms.includes('cpe') && categoryOf(type) !== 'hardware') {
      notes.push({ severity: 'info', code: 'no-purl-or-cpe', message: `${label}: no PURL or CPE; identified by ${forms.join(', ')}.`, path });
    }
    return out;
  }
  const pick = best(items);
  if (pick) {
    for (const x of items) if (x !== pick) pick.messages.push(...x.messages);
    return pick;
  }
  return missing(
    label,
    path,
    'absent',
    `No purl, cpe, swid, omniborId, swhid, cdx:device identifier or ${PART_NUMBER_PROPERTY} property.`,
  );
}

// ---------------------------------------------------------------- hashes

function hashes(c: Record<string, unknown>, path: string): [Built, Built] {
  const lv = COMPONENT_LABELS.hashValue;
  const la = COMPONENT_LABELS.hashAlgorithm;
  const p = `${path}.hashes`;
  if (c.hashes === undefined) return [missing(lv, p), missing(la, p)];
  const arr = asArray(c.hashes);
  if (!arr) return [invalid(lv, p, c.hashes, 'hashes is not a list'), invalid(la, p, c.hashes, 'hashes is not a list')];
  if (arr.length === 0) return [empty(lv, p, arr), empty(la, p, arr)];

  const values: Built[] = [];
  const plausible: { alg: string; path: string }[] = [];
  arr.forEach((h, i) => {
    const o = asObject(h);
    const hp = `${p}[${i}]`;
    const alg = asString(o?.alg) ?? '';
    const content = o?.content;
    if (content === undefined) return void values.push(invalid(lv, hp, h, 'hash entry without content'));
    if (typeof content !== 'string') return void values.push(invalid(lv, `${hp}.content`, content, 'content is not text'));
    if (isBlank(content)) return void values.push(empty(lv, `${hp}.content`, content));
    const s = sentinelOf(content);
    if (s) return void values.push(sentinelResult(lv, `${hp}.content`, s, content));
    if (isPlaceholder(content) || fabricatedDigest(content)) return void values.push(placeholder(lv, `${hp}.content`, content));
    if (!plausibleDigest(alg, content)) {
      return void values.push(
        invalid(lv, `${hp}.content`, content, `${content.length} characters is not a hexadecimal ${alg || 'digest'} value`, `digest:${alg}`),
      );
    }
    plausible.push({ alg, path: hp });
    values.push(result('asserted', `digest:${alg}`, `${hp}.content`, [], content));
  });

  let valueResult: Built;
  if (plausible.length) {
    const forms = [...new Set(plausible.map((x) => x.alg))];
    const shown = plausible.find((x) => NIST_APPROVED.has(x.alg)) ?? plausible[0]!;
    valueResult = result('asserted', `digest:${forms.join('+')}`, shown.path + '.content', [], asObject(asArray(c.hashes)![Number(/\[(\d+)\]$/.exec(shown.path)![1])])?.content);
    for (const x of values) if (x.state !== 'asserted') valueResult.messages.push(...x.messages);
  } else {
    valueResult = best(values)!;
    for (const x of values) if (x !== valueResult) valueResult.messages.push(...x.messages);
  }

  let algResult: Built;
  if (valueResult.state === 'asserted') {
    const approved = plausible.filter((x) => NIST_APPROVED.has(x.alg));
    if (approved.length) {
      algResult = result('asserted', [...new Set(approved.map((x) => x.alg))].join('+'), `${approved[0]!.path}.alg`, [], approved[0]!.alg);
    } else {
      const algs = [...new Set(plausible.map((x) => x.alg))];
      algResult = invalid(la, `${plausible[0]!.path}.alg`, algs.join(', '), `${algs.join(', ')} ${algs.length > 1 ? 'are' : 'is'} not a NIST-approved hash algorithm (SHA-2 or SHA-3 family)`, 'not-approved');
    }
  } else {
    algResult = { ...valueResult, messages: valueResult.messages.map((m) => m.replace(lv, la)) };
  }
  return [valueResult, algResult];
}

// ---------------------------------------------------------------- license

function license(c: Record<string, unknown>, path: string, notes: Diagnostic[]): Built {
  const label = COMPONENT_LABELS.license;
  const p = `${path}.licenses`;
  if (c.licenses === undefined) return missing(label, p);
  const arr = asArray(c.licenses);
  if (!arr) return invalid(label, p, c.licenses, 'licenses is not a list');
  if (arr.length === 0) return empty(label, p, arr);

  const items: Built[] = [];
  arr.forEach((it, i) => {
    const o = asObject(it);
    const ip = `${p}[${i}]`;
    if (o?.expression !== undefined) {
      const ep = `${ip}.expression`;
      const s = asString(o.expression);
      if (s === undefined) return void items.push(invalid(label, ep, o.expression, 'the expression is not text'));
      if (isBlank(s)) return void items.push(empty(label, ep, s));
      const sen = sentinelOf(s);
      if (sen) return void items.push(sentinelResult(label, ep, sen, s));
      if (isPlaceholder(s)) return void items.push(placeholder(label, ep, s));
      const chk = checkExpression(s);
      if (!chk.ok) return void items.push(invalid(label, ep, s, `${q(s)} is not a valid SPDX licence expression`, 'expression'));
      if (chk.deprecated.length) {
        notes.push({ severity: 'warning', code: 'deprecated-license', message: `${label}: deprecated SPDX identifier(s) ${chk.deprecated.join(', ')}.`, path: ep });
      }
      return void items.push(result('asserted', 'expression', ep, [], s));
    }
    const l = asObject(o?.license);
    if (!l) return void items.push(invalid(label, ip, it, 'the entry has neither license nor expression'));
    const id = asString(l.id);
    const name = asString(l.name);
    if (l.id !== undefined) {
      const lp = `${ip}.license.id`;
      if (id === undefined) return void items.push(invalid(label, lp, l.id, 'the id is not text'));
      if (isBlank(id)) return void items.push(empty(label, lp, id));
      const sen = sentinelOf(id);
      if (sen) return void items.push(sentinelResult(label, lp, sen, id));
      if (!isSpdxId(id)) return void items.push(invalid(label, lp, id, `${q(id)} is not an SPDX licence identifier`, 'spdx-id'));
      if (isDeprecatedSpdxId(id)) {
        notes.push({ severity: 'warning', code: 'deprecated-license', message: `${label}: ${q(id)} is a deprecated SPDX identifier.`, path: lp });
      }
      return void items.push(result('asserted', 'spdx-id', lp, [], id));
    }
    if (l.name !== undefined) {
      const lp = `${ip}.license.name`;
      if (name === undefined) return void items.push(invalid(label, lp, l.name, 'the name is not text'));
      if (isBlank(name)) return void items.push(empty(label, lp, name));
      const sen = sentinelOf(name);
      if (sen) return void items.push(sentinelResult(label, lp, sen, name));
      if (isPlaceholder(name)) return void items.push(placeholder(label, lp, name));
      if (isSpdxId(name) || checkExpression(name).ok) {
        notes.push({ severity: 'info', code: 'spdx-id-in-name', message: `${label}: an SPDX identifier is given in license.name.`, path: lp });
        return void items.push(result('asserted', 'name-is-spdx-id', lp, [], name));
      }
      const url = asString(l.url);
      const text = asString(asObject(l.text)?.content);
      if (url && !isBlank(url)) {
        if (usesReservedDomain(url)) {
          notes.push({ severity: 'warning', code: 'reserved-domain', message: `${label}: ${q(url)} uses a reserved documentation domain.`, path: `${ip}.license.url` });
        }
        return void items.push(result('asserted', 'name+url', lp, [], name));
      }
      if (text && !isBlank(text)) return void items.push(result('asserted', 'name+text', lp, [], name));
      return void items.push(invalid(label, lp, name, 'a named licence without a URL or licence text', 'name-only'));
    }
    return void items.push(empty(label, `${ip}.license`, l));
  });

  const asserted = items.filter((x) => x.state === 'asserted');
  if (asserted.length) {
    const out = result('asserted', [...new Set(asserted.map((x) => x.form))].join('+'), asserted[0]!.path, [], asserted.map((x) => x.value).join(', '));
    for (const x of items) if (x.state !== 'asserted') out.messages.push(...x.messages);
    return out;
  }
  const pick = best(items)!;
  for (const x of items) if (x !== pick) pick.messages.push(...x.messages);
  return pick;
}

// ---------------------------------------------------------------- dependencies

function dependency(c: Record<string, unknown>, path: string, graph: Graph): Built {
  const label = COMPONENT_LABELS.dependencies;
  const ref = asString(c['bom-ref']);
  if (!ref || isBlank(ref)) {
    return missing(label, `${path}["bom-ref"]`, 'no-bom-ref', `The component has no bom-ref, so it cannot appear in dependencies.`);
  }
  const entry = graph.entries.get(ref);
  if (entry && !entry.providesOnly) {
    const unknown = (entry.dependsOn ?? []).filter((r) => !graph.refs.has(r));
    if (unknown.length) {
      return invalid(
        label,
        `${entry.path}.dependsOn`,
        unknown.join(', '),
        `dependsOn lists ${unknown.length} reference(s) that match no component or service (${unknown.slice(0, 5).map((u) => `"${u}"`).join(', ')}${unknown.length > 5 ? ', …' : ''})`,
        'dependsOn',
      );
    }
    const n = entry.dependsOn?.length ?? 0;
    return result('asserted', n ? 'dependsOn' : 'no-dependencies', entry.path, [], n ? `${n} dependenc${n === 1 ? 'y' : 'ies'}` : 'none');
  }
  // CISA 2026 defines the element as the relationship between two components: being listed in
  // another component's dependsOn documents it, even without an entry of its own.
  const by = graph.dependedBy.get(ref);
  if (by?.length) {
    return result('asserted', 'depended-on', `dependencies`, [
      `${label}: no entry of its own in dependencies; listed in dependsOn of ${by.length} other component(s), so its own dependencies are not stated.`,
    ], `dependency of ${by.length} component(s)`);
  }
  const agg = graph.dependencyCompleteness.get(ref);
  if (agg && (agg === 'unknown' || agg.startsWith('incomplete'))) {
    return result('declared-unknown', `compositions:${agg}`, 'compositions', [
      `${label}: compositions declare the dependencies of "${ref}" as ${agg}; there is no entry for it in dependencies.`,
    ]);
  }
  if (entry?.providesOnly) {
    return missing(label, entry.path, 'provides-only', 'provides identifies an implementation. Its operational dependencies are unstated.');
  }
  return missing(label, 'dependencies', 'not-in-graph', `"${ref}" has no entry in dependencies and no other component depends on it.`);
}

// ---------------------------------------------------------------- one component

export function checkComponent(raw: RawComponent, index: number, graph: Graph): { result: ComponentResult; diagnostics: Diagnostic[] } {
  const { obj: c, path, isTarget } = raw;
  const notes: Diagnostic[] = [];
  const type = asString(c.type);
  const { markers, diagnostics } = componentMarkers(c, path);

  const [hv, ha] = hashes(c, path);
  const fields: Record<ComponentElementId, Built> = {
    producer: withMarker(producer(c, path, notes), markers.producer, COMPONENT_LABELS.producer),
    name: withMarker(textState(COMPONENT_LABELS.name, `${path}.name`, c.name, 'name'), markers.name, COMPONENT_LABELS.name),
    version: withMarker(version(c, path), markers.version, COMPONENT_LABELS.version),
    identifiers: withMarker(identifiers(c, path, type, notes), markers.identifiers, COMPONENT_LABELS.identifiers),
    hashValue: withMarker(hv, markers.hashValue, COMPONENT_LABELS.hashValue),
    hashAlgorithm: withMarker(ha, markers.hashAlgorithm, COMPONENT_LABELS.hashAlgorithm),
    license: withMarker(license(c, path, notes), markers.license, COMPONENT_LABELS.license),
    dependencies: withMarker(dependency(c, path, graph), markers.dependencies, COMPONENT_LABELS.dependencies),
  };

  const out: ComponentResult = {
    index,
    path,
    category: categoryOf(type),
    isTarget,
    fields,
    notes,
  };
  const bomRef = asString(c['bom-ref']);
  if (bomRef) out.bomRef = bomRef;
  const name = asString(c.name);
  if (name) out.name = name;
  const ver = asString(c.version);
  if (ver) out.version = ver;
  if (type) out.type = type;
  return { result: out, diagnostics };
}
