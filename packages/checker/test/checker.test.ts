import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkBom, diffResults, generateSigningKey, signBom, type CheckResult } from '../src/index.js';
import { lineIndex } from '../src/lines.js';
import { isDateTime, isIdnEmail, isIriReference, isUri } from '../src/schema.js';

const NOW = new Date('2026-12-11T10:00:00Z');
const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

/** Minimal valid CycloneDX 1.7 document with one component; override parts as needed. */
function bom(component: Record<string, unknown>, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    bomFormat: 'CycloneDX',
    specVersion: '1.7',
    version: 1,
    metadata: {
      timestamp: '2026-12-01T10:00:00Z',
      lifecycles: [{ phase: 'build' }],
      tools: { components: [{ type: 'application', name: 'tool', version: '1.0' }] },
      authors: [{ name: 'Team A' }],
      component: { type: 'application', 'bom-ref': 'app', name: 'app', version: '1', manufacturer: { name: 'Team A' } },
    },
    components: [{ 'bom-ref': 'c1', type: 'library', name: 'lib', version: '1.0.0', ...component }],
    dependencies: [{ ref: 'app', dependsOn: ['c1'] }, { ref: 'c1', dependsOn: [] }],
    ...extra,
  });
}
const comp = (r: CheckResult) => r.components.find((c) => c.path === 'components[0]')!;

describe('fixtures', () => {
  it('scores the good sample and explains why it is not fully compliant', async () => {
    const r = (await checkBom(fixture('good.cdx.json'), { now: NOW }));
    expect(r.schema.valid).toBe(true);
    expect(r.document!.dataFormatVersion.state).toBe('asserted');
    expect(r.document!.toolVersion.state).toBe('declared-unknown');
    // Hardware has no hash and its licences are declared not applicable (not a CISA option).
    expect(r.compliant).toBe(false);
    const sensor = r.components.find((c) => c.name === 'BME280')!;
    expect(sensor.category).toBe('hardware');
    expect(sensor.fields.license.state).toBe('declared-not-applicable');
    expect(sensor.fields.hashValue.state).toBe('missing');
    expect(sensor.fields.identifiers.form).toBe('cpe+cdx:device:sku');
    expect(r.components.find((c) => c.type === 'data')!.fields.identifiers.form).toBe('purl');
    expect(r.scores!.compliance).toBeGreaterThan(r.scores!.completeness);
  });

  it('stops at the standard stage when the file does not conform to CycloneDX 1.7', async () => {
    const r = (await checkBom(fixture('bad.cdx.json'), { now: NOW }));
    expect(r.stoppedAt).toBe('standard');
    expect(r.schema.valid).toBe(false);
    expect(r.schema.errorCount).toBe(3);
    expect(r.document).toBeNull();
    expect(r.scores).toBeNull();
    expect(r.components).toEqual([]);
    expect(r.compliant).toBe(false);
    const codes = r.diagnostics.map((d) => d.code);
    expect(codes).toEqual(expect.arrayContaining(['spec-version', 'duplicate-bom-ref', 'dependency-unknown-ref']));
    expect(r.diagnostics.find((d) => d.code === 'duplicate-bom-ref')!.line).toBe(11);
  });

  it('reports every data-field problem of a file that conforms to the standard', async () => {
    const r = (await checkBom(fixture('bad-fields.cdx.json'), { now: NOW }));
    expect(r.stoppedAt).toBeUndefined();
    expect(r.schema.valid).toBe(true);
    const d = r.document!;
    expect(d.dataFormatVersion.state).toBe('asserted');
    expect(d.sbomAuthor.form).toBe('tools-only');
    expect(d.toolName.state).toBe('placeholder');
    expect(d.timestamp.form).toBe('future');
    const [requests, dht, flask] = r.components;
    expect(requests!.fields.producer.form).toBe('supplier-only');
    expect(requests!.fields.version.state).toBe('placeholder');
    expect(requests!.fields.identifiers.state).toBe('invalid');
    expect(requests!.fields.hashValue.state).toBe('placeholder');
    expect(requests!.fields.license.form).toBe('name-only');
    expect(dht!.fields.producer.state).toBe('invalid');
    expect(dht!.fields.version.state).toBe('empty');
    expect(dht!.fields.license.state).toBe('empty');
    expect(dht!.fields.dependencies.state).toBe('missing');
    expect(dht!.fields.identifiers.form).toBe('cpe');
    expect(flask!.fields.version.form).toBe('versionRange');
    expect(flask!.fields.hashAlgorithm.form).toBe('not-approved');
    expect(flask!.fields.dependencies.form).toBe('no-bom-ref');
    // Stage 3 reports field states only: no extra findings beyond the CISA elements.
    expect(r.diagnostics).toEqual([]);
    expect(r.compliant).toBe(false);
  });
});

describe('stages', () => {
  it('stops at the JSON stage for malformed files', async () => {
    const r = (await checkBom('{"bomFormat": "CycloneDX",', { now: NOW }));
    expect(r.stoppedAt).toBe('json');
    expect(r.diagnostics[0]!.code).toBe('json-parse');
    expect(r.document).toBeNull();
  });

  it('stops at the JSON stage when the top level is not an object', async () => {
    expect((await checkBom('[1, 2]', { now: NOW })).stoppedAt).toBe('json');
  });

  it('stops at the standard stage for another CycloneDX version, even if schema-valid', async () => {
    const doc = JSON.parse(bom({}));
    doc.specVersion = '1.6';
    const r = (await checkBom(JSON.stringify(doc), { now: NOW }));
    expect(r.schema.valid).toBe(true);
    expect(r.stoppedAt).toBe('standard');
    expect(r.diagnostics.map((d) => d.code)).toContain('spec-version');
  });

  it('ignores a UTF-8 byte order mark', async () => {
    expect((await checkBom('\uFEFF' + bom({}), { now: NOW })).stoppedAt).toBeUndefined();
  });
});

describe('field states', () => {
  it('treats NOASSERTION as declared unknown and NONE as not applicable', async () => {
    const r = (await checkBom(bom({ version: 'NOASSERTION', licenses: [{ expression: 'NONE' }] }), { now: NOW }));
    expect(comp(r).fields.version.state).toBe('declared-unknown');
    expect(comp(r).fields.license.state).toBe('declared-not-applicable');
  });

  it('ignores properties that are not part of CycloneDX', async () => {
    const r = (await checkBom(bom({ version: 'TBD', properties: [{ name: 'bomcheck:unknown', value: 'version' }] }), { now: NOW }));
    expect(comp(r).fields.version.state).toBe('placeholder');
  });

  it('distinguishes missing, empty and placeholder', async () => {
    const r = (await checkBom(bom({ licenses: [{ license: { name: 'TBD' } }], authors: [] }), { now: NOW }));
    const c = comp(r);
    expect(c.fields.producer.state).toBe('empty');
    expect(c.fields.hashValue.state).toBe('missing');
    expect(c.fields.license.state).toBe('placeholder');
  });

  it('checks digests against their algorithm and approval', async () => {
    const sha256 = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f91';
    const short = (await checkBom(bom({ hashes: [{ alg: 'SHA-512', content: sha256 }] }), { now: NOW }));
    expect(comp(short).fields.hashValue.state).toBe('invalid');
    const weakAndStrong = (await checkBom(
      bom({ hashes: [{ alg: 'MD5', content: 'd41d8cd98f00b204e9800998ecf8427e' }, { alg: 'SHA-256', content: sha256 }] }),
      { now: NOW },
    ));
    expect(comp(weakAndStrong).fields.hashAlgorithm.state).toBe('asserted');
  });

  it('accepts named licences only with a URL or text', async () => {
    const withUrl = (await checkBom(bom({ licenses: [{ license: { name: 'Vendor EULA', url: 'https://vendor.eu/eula' } }] }), { now: NOW }));
    expect(comp(withUrl).fields.license.form).toBe('name+url');
    const spdxInName = (await checkBom(bom({ licenses: [{ license: { name: 'MIT' } }] }), { now: NOW }));
    expect(comp(spdxInName).fields.license.form).toBe('name-is-spdx-id');
  });

  it('accepts a serial number as the SBOM version', async () => {
    const doc = JSON.parse(bom({}));
    delete doc.version;
    doc.serialNumber = 'urn:uuid:3e671687-395b-41f5-a30f-a58921a69b79';
    const r = (await checkBom(JSON.stringify(doc), { now: NOW }));
    expect(r.document!.sbomVersion.form).toBe('serialNumber');
  });

  it('declares dependencies unknown through compositions', async () => {
    const doc = JSON.parse(bom({}));
    doc.dependencies = [{ ref: 'app', dependsOn: [] }];
    doc.compositions = [{ aggregate: 'unknown', dependencies: ['c1'] }];
    const r = (await checkBom(JSON.stringify(doc), { now: NOW }));
    expect(comp(r).fields.dependencies.state).toBe('declared-unknown');
  });

  it('counts a component listed in another component\'s dependsOn as related', async () => {
    const doc = JSON.parse(bom({}));
    doc.dependencies = [{ ref: 'app', dependsOn: ['c1'] }];
    const r = (await checkBom(JSON.stringify(doc), { now: NOW }));
    expect(comp(r).fields.dependencies.form).toBe('depended-on');
    doc.dependencies = [{ ref: 'app', dependsOn: [] }];
    expect(comp((await checkBom(JSON.stringify(doc), { now: NOW }))).fields.dependencies.form).toBe('not-in-graph');
  });

  it('flags timestamps in the future', async () => {
    const doc = JSON.parse(bom({}));
    doc.metadata.timestamp = '2030-01-01T00:00:00Z';
    expect((await checkBom(JSON.stringify(doc), { now: NOW })).document!.timestamp.form).toBe('future');
  });
});

describe('scores and badge', () => {
  it('gives a fully filled BOM 100 and the badge', async () => {
    const sha = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f91';
    const doc = JSON.parse(
      bom({ manufacturer: { name: 'Lib Org' }, purl: 'pkg:npm/lib@1.0.0', hashes: [{ alg: 'SHA-256', content: sha }], licenses: [{ license: { id: 'MIT' } }] }),
    );
    Object.assign(doc.metadata.component, { purl: 'pkg:generic/app@1', hashes: [{ alg: 'SHA-256', content: sha }], licenses: [{ license: { id: 'MIT' } }] });
    const unsigned = await checkBom(JSON.stringify(doc), { now: NOW });
    expect(unsigned.scores).toEqual({ compliance: 94.1, completeness: 94.1 });
    expect(unsigned.compliant).toBe(false);
    const r = await checkBom(await signBom(doc, await generateSigningKey()), { now: NOW });
    expect(r.scores).toEqual({ compliance: 100, completeness: 100 });
    expect(r.compliant).toBe(true);
  });

  it('never awards the badge to an invalid file', async () => {
    expect((await checkBom('{"bomFormat": "CycloneDX"', { now: NOW })).input.parsed).toBe(false);
  });
});

describe('diff', () => {
  it('reports state changes between uploads', async () => {
    const a = (await checkBom(bom({}), { now: NOW }));
    const regenerated = JSON.parse(bom({ licenses: [{ license: { id: 'MIT' } }], 'bom-ref': 'regenerated-ref' }));
    regenerated.dependencies = [{ ref: 'app', dependsOn: ['regenerated-ref'] }, { ref: 'regenerated-ref', dependsOn: [] }];
    const b = (await checkBom(JSON.stringify(regenerated), { now: NOW }));
    const d = diffResults(a, b);
    expect(d.changes.find((c) => c.element === 'license')).toMatchObject({ from: 'missing', to: 'asserted' });
    expect(d.improved).toBeGreaterThan(0);
    expect(d.componentsAdded).toEqual([]);
  });
});

describe('line index', () => {
  it('finds lines of nested pointers', async () => {
    const text = '{\n "a": [\n  {"b": 1},\n  {\n   "c": "x"\n  }\n ]\n}';
    const m = lineIndex(text, ['/a/1', '/a/1/c', '/a/0/b']);
    expect(m.get('/a/0/b')).toBe(3);
    expect(m.get('/a/1')).toBe(4);
    expect(m.get('/a/1/c')).toBe(5);
  });
});

describe('string formats of the CycloneDX schema', () => {
  it('follows RFC 3339 for date-time', async () => {
    for (const ok of ['2026-12-01T10:00:00Z', '2026-12-01t10:00:00z', '2026-12-01T11:00:00+01:00', '2026-12-31T23:59:60Z', '1985-04-12T00:59:59.999999999999999Z'])
      expect(isDateTime(ok), ok).toBe(true);
    for (const bad of ['2026-12-01T10:00:00+0100', '2026-12-01 10:00:00Z', '2026-12-01T10:00:00', '2026-02-30T10:00:00Z', '2026-12-31T23:58:60Z', '2016-12-31T24:59:60+01:00', '2022-07-08T00:14:07Z[Europe/London]'])
      expect(isDateTime(bad), bad).toBe(false);
  });

  it('follows RFC 3987 for iri-reference', async () => {
    for (const ok of ['https://exämple.com/ü?q=1#f', '../relative', 'urn:cdx:3e671687-395b-41f5-a30f-a58921a69b79/1#ref', 'http://[::1]:8080/', 'git+https://github.com/x/y.git'])
      expect(isIriReference(ok), ok).toBe(true);
    for (const bad of ['https://ex.com/${x}', 'https://ex.com/a b', 'https://x.y/%zz', '2026-12-01T10:00:00Z', 'https://a.b/c#d#e', '//â@b@host/', 'http://host:abc/'])
      expect(isIriReference(bad), bad).toBe(false);
  });

  it('follows RFC 6531 for idn-email and RFC 3986 for uri', async () => {
    for (const ok of ['team@unisa.it', 'δοκιμή@παράδειγμα.δοκιμή', '"a b"@example.com']) expect(isIdnEmail(ok), ok).toBe(true);
    for (const bad of ['a b@c.d', 'a..b@c.d', '.a@c.d', 'a@-c.d', 'pkg:npm/x@1', 'user@', '@host']) expect(isIdnEmail(bad), bad).toBe(false);
    expect(isUri('https://example.com/path')).toBe(true);
    expect(isUri('http://example.com:abc/path')).toBe(false);
  });
});
