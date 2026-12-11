import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { assessBom, assessLinks, parseTrustedAuthor, summarizeForStorage } from '../src/index.js';

const root = new URL('../../../quick-assessment/', import.meta.url);
const file = (name: string) => readFileSync(new URL(name + '.json', root), 'utf8');
const read = (name: string) => file(name + '.cdx');
const trusted = parseTrustedAuthor(file('demo-trusted-author'));
const baseline = read('01-unsigned');
const signed = read('02-signed');
const now = new Date('2026-12-11T12:00:00Z');

describe('SBOM Author Signature', () => {
  it('distinguishes an omitted signature from a verified and attributable one', async () => {
    const unsigned = await assessBom(baseline, { now }, trusted);
    expect(unsigned.assessment?.fields).toMatchObject({ missing: 1, asserted: 24 });
    const checked = await assessBom(signed, { now }, trusted);
    expect(checked.assessment?.signature).toMatchObject({ presence: 'present', verification: 'verified', attribution: 'matched-trusted-author' });
    expect(checked.document?.sbomAuthorSignature.state).toBe('asserted');
    expect(checked.assessment?.fields.asserted).toBe(25);
    expect(summarizeForStorage(checked).assessment).toEqual(checked.assessment);
  });
  it('does not derive author identity from an embedded key or mismatched trusted identity', async () => {
    for (const identity of [undefined, { ...trusted, author: 'Another author' }]) {
      const r = await assessBom(signed, { now }, identity);
      expect(r.assessment?.signature).toMatchObject({ verification: 'verified', attribution: 'not-established' });
      expect(r.document?.sbomAuthorSignature.state).toBe('present');
    }
  });
  it('detects changed signed content and leaves attribution open', async () => {
    const r = await assessBom(read('03-modified-after-signing'), { now }, trusted);
    expect(r.assessment?.signature).toMatchObject({ verification: 'failed', attribution: 'not-established' });
    expect(r.document?.sbomAuthorSignature.state).toBe('invalid');
    expect(r.assessment?.fields.invalid).toBe(1);
  });
  it('rejects duplicate JSON names for signature verification', async () => {
    const r = await assessBom(signed.replace('"version": 1,', '"version": 9, "version": 1,'), { now }, trusted);
    expect(r.assessment?.signature.verification).toBe('failed');
  });
  it('leaves other signature algorithms explicitly unverified', async () => {
    const r = await assessBom(signed.replace('"ES256"', '"ES384"'), { now }, trusted);
    expect(r.assessment?.signature.verification).toBe('not-performed');
    expect(r.assessment?.signature.attribution).toBe('not-established');
  });
  it('rejects a private key as a trust record', () => {
    expect(() => parseTrustedAuthor(JSON.stringify({ ...trusted, publicKey: { ...trusted.publicKey, d: 'x' } }))).toThrow();
  });
});

describe('Component Data and Explicitly Identifying Unknown Information', () => {
  it('retains the subcomponent findings when the target is missing', async () => {
    const r = await assessBom(read('04-no-target'), { now });
    expect(r.assessment?.target).toBeNull();
    expect(r.components.map(c => c.name)).toEqual(['sensor-reader']);
    expect(r.diagnostics).toContainEqual(expect.objectContaining({ code: 'no-target', severity: 'error' }));
  });
  it('keeps withheld, unknown and unexplained omission distinct', async () => {
    const r = await assessBom(read('05-disclosures'), { now });
    expect(r.assessment?.fields).toMatchObject({ 'declared-unknown': 1, 'declared-withheld': 1, missing: 2 });
    const lib = r.components[1]!.fields;
    expect(lib.version.marker?.reason).toBe('internal build identifier');
    expect(lib.license.state).toBe('declared-unknown');
    expect(lib.producer.state).toBe('missing');
  });
});

describe('Component Dependency Relationship', () => {
  it('keeps provides out of operational reachability and dependency-free evidence', async () => {
    const r = await assessBom(read('06-provides-only'), { now });
    expect(r.components[0]!.fields.dependencies.form).toBe('provides-only');
    expect(r.components[1]!.fields.dependencies.form).toBe('not-in-graph');
    expect(r.components[1]!.notes.map(n => n.code)).toContain('unreachable');
    const base = await assessBom(baseline, { now });
    expect(base.components[1]!.fields.dependencies.form).toBe('no-dependencies');
  });
  it('resolves provides and enforces BOM-wide unique references', async () => {
    for (const [file, code] of [['07-dangling-provides', 'dependency-unknown-ref'], ['09-duplicate-reference', 'duplicate-bom-ref']] as const) {
      const r = await assessBom(read(file), { now });
      expect(r.stoppedAt).toBe('standard');
      expect(r.schema.valid).toBe(true);
      expect(r.assessment).toBeNull();
      expect(r.diagnostics.some(d => d.code === code && !!d.line)).toBe(true);
    }
  });
  it('allows metadata tool references and rejects a contact as a dependency endpoint', async () => {
    const b = JSON.parse(baseline);
    b.metadata.tools.components[0]['bom-ref'] = 'tool';
    b.dependencies[0].provides = ['tool'];
    expect((await assessBom(JSON.stringify(b))).stoppedAt).toBeUndefined();
    b.metadata.authors[0]['bom-ref'] = 'contact';
    b.dependencies[0].provides = ['contact'];
    expect((await assessBom(JSON.stringify(b))).diagnostics.map(d => d.code)).toContain('dependency-unknown-ref');
  });
  it('assesses an exact document-level BOM-Link from supplied evidence', async () => {
    const r = await assessBom(read('08-linked'), { now });
    const companion = { name: 'signed.cdx.json', text: signed };
    await assessLinks(r, [], { now });
    expect(r.assessment?.linkedBoms[0]?.assessed).toBe(false);
    await assessLinks(r, [companion], { now }, trusted);
    expect(r.assessment?.linkedBoms[0]).toMatchObject({ assessed: true, file: companion.name, fields: { asserted: 25 }, signature: { verification: 'verified' } });
    expect(r.assessment?.fields.missing).toBe(1);
  });
  it('leaves ambiguous and different-version companion files unassessed', async () => {
    for (const list of [[signed, baseline], [baseline.replace('"version": 1,', '"version": 2,')]]) {
      const r = await assessBom(read('08-linked'), { now });
      await assessLinks(r, list.map((text, i) => ({ name: String(i), text })), { now });
      expect(r.assessment?.linkedBoms[0]?.assessed).toBe(false);
    }
  });
  it('resolves BOM-Link fragments and clears results when the recipient removes a companion', async () => {
    const doc = read('08-linked').replace('/1"', '/1#sensor"');
    const r = await assessBom(doc, { now });
    const companion = { name: 'signed.json', text: signed };
    await assessLinks(r, [companion], { now });
    expect(r.assessment?.linkedBoms[0]?.assessed).toBe(true);
    await assessLinks(r, [], { now });
    expect(r.assessment?.linkedBoms[0]?.assessed).toBe(false);
    expect(r.assessment?.linkedBoms[0]?.signature).toBeUndefined();
    const broken = await assessBom(doc.replace('#sensor', '#other'), { now });
    await assessLinks(broken, [companion], { now });
    expect(broken.assessment?.linkedBoms[0]?.assessed).toBe(false);
  });

});
