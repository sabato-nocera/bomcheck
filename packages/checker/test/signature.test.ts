// SBOM Author Signature: JCS canonicalization, JSF verification against the reference test
// vectors, and the sign-then-check round trip the web page uses.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { canonicalize, checkBom, generateSigningKey, signBom, verifyBomSignature } from '../src/index.js';
import { BASE } from './examples/frames.js';

const here = new URL('.', import.meta.url).pathname;
const NOW = new Date('2026-12-11T12:00:00Z');

describe('JCS (RFC 8785)', () => {
  const dir = join(here, 'fixtures', 'jcs');
  for (const f of readdirSync(join(dir, 'input'))) {
    it(`canonicalizes ${f} like the reference implementation`, () => {
      const input = JSON.parse(readFileSync(join(dir, 'input', f), 'utf8'));
      expect(canonicalize(input)).toBe(readFileSync(join(dir, 'output', f), 'utf8'));
    });
  }
});

describe('JSF reference test vectors', () => {
  const dir = join(here, 'fixtures', 'jsf');
  const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  for (const f of files) {
    const obj = JSON.parse(readFileSync(join(dir, f), 'utf8'));
    if (!obj.signature) continue; // vectors that use another property name or an array
    const how = f.split('@')[1]!.replace('.json', '');
    it(`${f}`, async () => {
      const r = await verifyBomSignature(obj);
      if (f.startsWith('a')) {
        // HS256/384/512: message authentication codes, not digital signatures.
        expect(r.checks.every((c) => !c.ok && c.verifiable && /not a digital signature/.test(c.problem!))).toBe(true);
      } else if (/(^|-)(kid|imp)$/.test(how) && !how.includes('jwk')) {
        expect(r.checks.every((c) => !c.ok && !c.verifiable)).toBe(true);
      } else {
        expect(r.checks.map((c) => c.problem ?? 'ok')).toEqual(r.checks.map(() => 'ok'));
      }
    });
  }

  it('detects a change to a signed vector', async () => {
    const obj = JSON.parse(readFileSync(join(dir, 'p256#es256@jwk.json'), 'utf8'));
    obj.now = 'changed';
    const r = await verifyBomSignature(obj);
    expect(r.checks[0]!.ok).toBe(false);
    expect(r.checks[0]!.problem).toMatch(/changed after it was signed/);
  });

  it('ignores changes to excluded properties only', async () => {
    const obj = JSON.parse(readFileSync(join(dir, 'p256#es256@excl-jwk.json'), 'utf8'));
    obj.myUnsignedData = 'edited';
    expect((await verifyBomSignature(obj)).checks[0]!.ok).toBe(true);
    obj.mySignedData = 'edited';
    expect((await verifyBomSignature(obj)).checks[0]!.ok).toBe(false);
  });
});

describe('signing in bomcheck (ES256, public key embedded)', () => {
  const bom = () => JSON.parse(JSON.stringify(BASE));

  it('produces a BOM that passes every CISA element', async () => {
    const key = await generateSigningKey();
    const text = await signBom(bom(), key);
    const r = await checkBom(text, { now: NOW });
    expect(r.stoppedAt).toBeUndefined();
    expect(r.document!.sbomAuthorSignature.state).toBe('asserted');
    expect(r.document!.sbomAuthorSignature.form).toBe('jsf:verified');
    expect(r.signature!.signers[0]!.algorithm).toBe('ES256');
    expect(r.signature!.signers[0]!.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(r.compliant).toBe(true);
    expect(r.scores).toEqual({ compliance: 100, completeness: 100 });
  });

  it('gives the same fingerprint for every BOM signed with one key', async () => {
    const key = await generateSigningKey();
    const a = await checkBom(await signBom(bom(), key), { now: NOW });
    const b2 = bom();
    b2.version = 2;
    const b = await checkBom(await signBom(b2, key), { now: NOW });
    expect(a.signature!.signers[0]!.fingerprint).toBe(b.signature!.signers[0]!.fingerprint);
    const other = await checkBom(await signBom(bom(), await generateSigningKey()), { now: NOW });
    expect(other.signature!.signers[0]!.fingerprint).not.toBe(a.signature!.signers[0]!.fingerprint);
  });

  it('replaces an existing signature, and fails once the signed file is edited', async () => {
    const key = await generateSigningKey();
    const b = bom();
    b.signature = { algorithm: 'HS256', value: 'AAAA' };
    const signed = JSON.parse(await signBom(b, key));
    expect(signed.signature.algorithm).toBe('ES256');
    signed.components[0].version = '11.1.1';
    const r = await checkBom(JSON.stringify(signed), { now: NOW });
    expect(r.document!.sbomAuthorSignature.state).toBe('invalid');
    expect(r.document!.sbomAuthorSignature.messages![0]).toMatch(/changed after it was signed/);
    expect(r.compliant).toBe(false);
  });

  it('accepts reformatting: the signature covers the content, not the layout', async () => {
    const text = await signBom(bom(), await generateSigningKey());
    const r = await checkBom(JSON.stringify(JSON.parse(text)), { now: NOW });
    expect(r.document!.sbomAuthorSignature.state).toBe('asserted');
  });
});

describe('signature rules', () => {
  const NOW2 = NOW;
  const subtle = globalThis.crypto.subtle;

  it('rejects RSA keys shorter than 2048 bits', async () => {
    const pair = (await subtle.generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength: 1024, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      true,
      ['sign', 'verify'],
    )) as CryptoKeyPair;
    const jwk = (await subtle.exportKey('jwk', pair.publicKey)) as JsonWebKey;
    const b: Record<string, unknown> = JSON.parse(JSON.stringify(BASE));
    const signature: Record<string, unknown> = { algorithm: 'RS256', publicKey: { kty: 'RSA', n: jwk.n, e: jwk.e } };
    const raw = await subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(canonicalize({ ...b, signature })));
    signature.value = Buffer.from(raw).toString('base64url');
    b.signature = signature;
    const r = await checkBom(JSON.stringify(b), { now: NOW2 });
    expect(r.document!.sbomAuthorSignature.state).toBe('invalid');
    expect(r.document!.sbomAuthorSignature.messages![0]).toMatch(/1024 bits; at least 2048/);
  });

  it('rejects a key whose curve does not match the algorithm', async () => {
    const key = await generateSigningKey();
    const b = JSON.parse(await signBom(JSON.parse(JSON.stringify(BASE)), key));
    b.signature.algorithm = 'ES384';
    const r = await checkBom(JSON.stringify(b), { now: NOW2 });
    expect(r.document!.sbomAuthorSignature.state).toBe('invalid');
    expect(r.document!.sbomAuthorSignature.messages![0]).toMatch(/curve P-256 does not match ES384/);
  });

  it('counts the signature in both scores', async () => {
    const r = await checkBom(JSON.stringify(BASE), { now: NOW2 });
    expect(r.document!.sbomAuthorSignature.state).toBe('missing');
    expect(r.elements.find((e) => e.id === 'sbomAuthorSignature')!.scored).toBe(true);
    expect(r.scores!.compliance).toBeLessThan(100);
    expect(r.compliant).toBe(false);
  });
});
