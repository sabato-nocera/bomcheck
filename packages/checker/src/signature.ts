// SBOM Author Signature: JSON Signature Format (JSF 0.82, the format CycloneDX uses) over the
// whole BOM, canonicalized with the JSON Canonicalization Scheme (RFC 8785). Uses Web Crypto
// (crypto.subtle), available in browsers and in Node 20+.
//
// CISA 2026: "A digital signature attributable to the SBOM author", using "a signature
// algorithm approved for secure use" (NIST DSS, ISO/IEC 14888-4:2024, ENISA). Of the JSF
// algorithms, NIST FIPS 186-5 approves RSA (PKCS#1 v1.5 and PSS), ECDSA and EdDSA. HS256/384/512
// are message authentication codes (shared secret), not digital signatures.

// ---------------------------------------------------------------- JCS (RFC 8785)

/** Canonical JSON text: object keys sorted by UTF-16 code units, no whitespace, ES number form. */
export function canonicalize(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('JCS cannot represent NaN or Infinity');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map((v) => canonicalize(v === undefined ? null : v)).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(obj[k])}`).join(',')}}`;
}

// ---------------------------------------------------------------- base64

export function b64urlEncode(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64Decode(text: string, url: boolean): Uint8Array<ArrayBuffer> | undefined {
  let t = text.trim();
  if (url) {
    if (!/^[A-Za-z0-9_-]*$/.test(t)) return undefined;
    t = t.replace(/-/g, '+').replace(/_/g, '/');
  } else if (!/^[A-Za-z0-9+/]*={0,2}$/.test(t)) return undefined;
  t = t.replace(/=+$/, '');
  if (t.length % 4 === 1) return undefined;
  t += '='.repeat((4 - (t.length % 4)) % 4);
  try {
    const s = atob(t);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  } catch {
    return undefined;
  }
}

const hex = (bytes: ArrayBuffer | Uint8Array) =>
  [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');

// ---------------------------------------------------------------- algorithms

type KeyAlg = RsaHashedImportParams | EcKeyImportParams | Algorithm;
type VerifyAlg = Algorithm | RsaPssParams | EcdsaParams;

interface AlgSpec {
  kty: 'RSA' | 'EC' | 'OKP';
  crv?: string;
  importAlg: KeyAlg;
  verifyAlg: VerifyAlg;
  /** Bytes of a raw ECDSA signature (r||s). */
  ecSize?: number;
}

const rsa = (name: string, hash: string, verifyAlg: VerifyAlg): AlgSpec => ({ kty: 'RSA', importAlg: { name, hash } as RsaHashedImportParams, verifyAlg });
const ec = (crv: string, hash: string, size: number): AlgSpec => ({
  kty: 'EC',
  crv,
  importAlg: { name: 'ECDSA', namedCurve: crv } as EcKeyImportParams,
  verifyAlg: { name: 'ECDSA', hash } as EcdsaParams,
  ecSize: size,
});

/** JSF algorithms approved for digital signatures (NIST FIPS 186-5). */
export const APPROVED_ALGORITHMS: Record<string, AlgSpec> = {
  RS256: rsa('RSASSA-PKCS1-v1_5', 'SHA-256', { name: 'RSASSA-PKCS1-v1_5' }),
  RS384: rsa('RSASSA-PKCS1-v1_5', 'SHA-384', { name: 'RSASSA-PKCS1-v1_5' }),
  RS512: rsa('RSASSA-PKCS1-v1_5', 'SHA-512', { name: 'RSASSA-PKCS1-v1_5' }),
  PS256: rsa('RSA-PSS', 'SHA-256', { name: 'RSA-PSS', saltLength: 32 } as RsaPssParams),
  PS384: rsa('RSA-PSS', 'SHA-384', { name: 'RSA-PSS', saltLength: 48 } as RsaPssParams),
  PS512: rsa('RSA-PSS', 'SHA-512', { name: 'RSA-PSS', saltLength: 64 } as RsaPssParams),
  ES256: ec('P-256', 'SHA-256', 64),
  ES384: ec('P-384', 'SHA-384', 96),
  ES512: ec('P-521', 'SHA-512', 132),
  Ed25519: { kty: 'OKP', crv: 'Ed25519', importAlg: { name: 'Ed25519' }, verifyAlg: { name: 'Ed25519' } },
  Ed448: { kty: 'OKP', crv: 'Ed448', importAlg: { name: 'Ed448' }, verifyAlg: { name: 'Ed448' } },
};

export const MIN_RSA_BITS = 2048;

// ---------------------------------------------------------------- X.509 (just enough DER)

interface Der {
  tag: number;
  start: number; // first byte of the TLV
  body: number; // first byte of the contents
  end: number; // one past the last byte
}

function readDer(b: Uint8Array, at: number): Der {
  const tag = b[at]!;
  let len = b[at + 1]!;
  let body = at + 2;
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n < 1 || n > 4) throw new Error('bad DER length');
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + b[at + 2 + i]!;
    body += n;
  }
  const end = body + len;
  if (end > b.length) throw new Error('truncated DER');
  return { tag, start: at, body, end };
}

function children(b: Uint8Array, d: Der): Der[] {
  const out: Der[] = [];
  for (let at = d.body; at < d.end; ) {
    const c = readDer(b, at);
    out.push(c);
    at = c.end;
  }
  return out;
}

function oid(b: Uint8Array, d: Der): string {
  const bytes = b.subarray(d.body, d.end);
  const parts = [Math.floor(bytes[0]! / 40), bytes[0]! % 40];
  let v = 0;
  for (let i = 1; i < bytes.length; i++) {
    v = v * 128 + (bytes[i]! & 0x7f);
    if (!(bytes[i]! & 0x80)) {
      parts.push(v);
      v = 0;
    }
  }
  return parts.join('.');
}

/** The subjectPublicKeyInfo and the subject's common name of a DER certificate. */
export function parseCertificate(der: Uint8Array<ArrayBuffer>): { spki: Uint8Array<ArrayBuffer>; subject?: string } {
  const cert = readDer(der, 0);
  const tbs = children(der, cert)[0]!;
  const f = children(der, tbs);
  const i = f[0]!.tag === 0xa0 ? 1 : 0; // optional [0] version
  // serialNumber, signature, issuer, validity, subject, subjectPublicKeyInfo
  const subject = f[i + 4]!;
  const spki = f[i + 5]!;
  let cn: string | undefined;
  for (const rdn of children(der, subject)) {
    for (const atv of children(der, rdn)) {
      const [type, value] = children(der, atv);
      if (type && value && oid(der, type) === '2.5.4.3') cn = new TextDecoder().decode(der.subarray(value.body, value.end));
    }
  }
  return { spki: der.slice(spki.start, spki.end), subject: cn };
}

// ---------------------------------------------------------------- one signature

export interface SignatureCheck {
  ok: boolean;
  /** Whether the signature could be verified at all (false: no usable key in the BOM). */
  verifiable: boolean;
  algorithm?: string;
  /** SHA-256 of the RFC 7638 JWK thumbprint input, hex. */
  fingerprint?: string;
  /** Common name of the signing certificate, when one is given. */
  subject?: string;
  problem?: string;
}

const subtle = () => globalThis.crypto?.subtle;

/** RFC 7638 thumbprint input, hashed with SHA-256 and hex-encoded. */
export async function keyFingerprint(jwk: JsonWebKey): Promise<string> {
  const req: Record<string, string[]> = { RSA: ['e', 'kty', 'n'], EC: ['crv', 'kty', 'x', 'y'], OKP: ['crv', 'kty', 'x'] };
  const members = req[jwk.kty ?? ''] ?? Object.keys(jwk).sort();
  const obj: Record<string, unknown> = {};
  for (const m of members) obj[m] = (jwk as Record<string, unknown>)[m];
  return hex(await subtle()!.digest('SHA-256', new TextEncoder().encode(canonicalize(obj))));
}

/** "a1b2 c3d4 e5f6 0718": the first 16 hex digits of a fingerprint, for people. */
export function shortFingerprint(fp: string): string {
  return fp.slice(0, 16).replace(/(.{4})(?!$)/g, '$1 ');
}

function describe(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Verify one JSF signer. `signed` is the object whose canonical form was signed: the BOM with
 * this signer's value removed (and, for multiple signatures, the other signers removed).
 */
async function verifyOne(signer: Record<string, unknown>, signed: unknown): Promise<SignatureCheck> {
  const algorithm = typeof signer.algorithm === 'string' ? signer.algorithm : undefined;
  const fail = (problem: string, verifiable = true): SignatureCheck => ({ ok: false, verifiable, algorithm, problem });
  if (!algorithm) return fail('the signature has no algorithm');
  if (/^HS(256|384|512)$/.test(algorithm)) {
    return fail(`${algorithm} is a message authentication code computed with a shared secret, not a digital signature`);
  }
  const spec = APPROVED_ALGORITHMS[algorithm];
  if (!spec) return fail(`"${algorithm}" is not a signature algorithm approved by NIST FIPS 186-5 (RSA, ECDSA or EdDSA)`);
  if (typeof signer.value !== 'string' || !signer.value.trim()) return fail('the signature has no value');
  const value = b64Decode(signer.value, true);
  if (!value || value.length === 0) return fail('the signature value is not base64url text');

  const s = subtle();
  if (!s) return fail('this environment has no Web Crypto support, so the signature cannot be verified', false);

  // The public key: an embedded JWK, or the first certificate of certificatePath.
  let key: CryptoKey;
  let subject: string | undefined;
  try {
    if (signer.publicKey && typeof signer.publicKey === 'object') {
      const jwk = { ...(signer.publicKey as JsonWebKey) };
      if (jwk.kty !== spec.kty) return fail(`the public key type ${jwk.kty} does not match ${algorithm}`);
      if (spec.crv && jwk.crv !== spec.crv) return fail(`the public key curve ${jwk.crv} does not match ${algorithm} (${spec.crv})`);
      delete jwk.alg;
      delete jwk.key_ops;
      delete jwk.use;
      key = await s.importKey('jwk', jwk, spec.importAlg, true, ['verify']);
    } else if (Array.isArray(signer.certificatePath) && signer.certificatePath.length > 0) {
      // JSF writes certificates in base64url; plain base64 is accepted too.
      const first = signer.certificatePath[0];
      const der = typeof first === 'string' ? (b64Decode(first, true) ?? b64Decode(first, false)) : undefined;
      if (!der) return fail('the first certificate in certificatePath is not base64 DER');
      let parsed: { spki: Uint8Array<ArrayBuffer>; subject?: string };
      try {
        parsed = parseCertificate(der);
      } catch {
        return fail('the first certificate in certificatePath is not an X.509 certificate');
      }
      subject = parsed.subject;
      key = await s.importKey('spki', parsed.spki, spec.importAlg, true, ['verify']);
    } else {
      const which = typeof signer.keyId === 'string' && signer.keyId.trim() ? `only a keyId ("${signer.keyId}")` : 'no key';
      return fail(`the signature names ${which} and the BOM contains no public key or certificate, so nobody can verify it`, false);
    }
  } catch (e) {
    const msg = describe(e);
    if (/not supported|unrecognized|NotSupported/i.test(msg) || (e as { name?: string })?.name === 'NotSupportedError') {
      return fail(`${algorithm} cannot be verified in this browser; try another browser`, false);
    }
    return fail(`the public key cannot be used with ${algorithm} (${msg})`);
  }

  const jwkOut = (await s.exportKey('jwk', key)) as JsonWebKey;
  const fingerprint = await keyFingerprint(jwkOut);
  if (spec.kty === 'RSA') {
    const bits = (key.algorithm as RsaHashedKeyAlgorithm).modulusLength;
    if (bits < MIN_RSA_BITS) return { ...fail(`the RSA key has ${bits} bits; at least ${MIN_RSA_BITS} are required`), fingerprint, subject };
  }
  if (spec.ecSize && value.length !== spec.ecSize) {
    return { ...fail(`an ${algorithm} signature value must be ${spec.ecSize} bytes (r and s), not ${value.length}`), fingerprint, subject };
  }

  let text: string;
  try {
    text = canonicalize(signed);
  } catch (e) {
    return { ...fail(`the BOM cannot be canonicalized (${describe(e)})`), fingerprint, subject };
  }
  let good = false;
  try {
    good = await s.verify(spec.verifyAlg, key, value, new TextEncoder().encode(text));
  } catch (e) {
    return { ...fail(`verification failed (${describe(e)})`), fingerprint, subject };
  }
  if (!good) {
    return {
      ...fail('the signature does not match the content: the BOM was changed after it was signed, or it was signed with a different key'),
      fingerprint,
      subject,
    };
  }
  return { ok: true, verifiable: true, algorithm, fingerprint, subject };
}

/** The object to canonicalize for one signer, with JSF "excludes" applied. */
function signedView(bom: Record<string, unknown>, signature: Record<string, unknown>, excludes: unknown): Record<string, unknown> {
  // JSF: the excluded properties and the "excludes" property itself are not signed.
  const { excludes: _e, ...sig } = signature;
  const view: Record<string, unknown> = { ...bom, signature: sig };
  if (Array.isArray(excludes)) for (const name of excludes) if (typeof name === 'string' && name !== 'signature') delete view[name];
  return view;
}

const withoutValue = (o: Record<string, unknown>) => {
  const { value: _value, ...rest } = o;
  return rest;
};

export interface SignatureReport {
  /** Each signer, in order. Empty when there is nothing to check. */
  checks: SignatureCheck[];
  form: 'single' | 'signers' | 'chain';
}

/** Verify the top-level JSF signature of a BOM (single, multiple signers, or a chain). */
export async function verifyBomSignature(bom: Record<string, unknown>): Promise<SignatureReport> {
  const sig = bom.signature as Record<string, unknown>;
  if (Array.isArray(sig.signers)) {
    const signers = sig.signers as Record<string, unknown>[];
    const checks = await Promise.all(
      signers.map((sg) => {
        if (!sg || typeof sg !== 'object') return { ok: false, verifiable: true, problem: 'a signer is not an object' } as SignatureCheck;
        return verifyOne(sg, signedView(bom, { ...sig, signers: [withoutValue(sg)] }, sig.excludes ?? sg.excludes));
      }),
    );
    return { checks, form: 'signers' };
  }
  if (Array.isArray(sig.chain)) {
    const chain = sig.chain as Record<string, unknown>[];
    const checks = await Promise.all(
      chain.map((sg, i) => {
        if (!sg || typeof sg !== 'object') return { ok: false, verifiable: true, problem: 'a chain element is not an object' } as SignatureCheck;
        return verifyOne(sg, signedView(bom, { ...sig, chain: [...chain.slice(0, i), withoutValue(sg)] }, sig.excludes ?? sg.excludes));
      }),
    );
    return { checks, form: 'chain' };
  }
  return { checks: [await verifyOne(sig, signedView(bom, withoutValue(sig), sig.excludes))], form: 'single' };
}

// ---------------------------------------------------------------- signing

export interface SigningKey {
  privateKey: CryptoKey;
  publicJwk: JsonWebKey;
}

/** A new ECDSA P-256 key pair; the private key cannot be exported. */
export async function generateSigningKey(): Promise<SigningKey> {
  const s = subtle()!;
  const pair = (await s.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])) as CryptoKeyPair;
  const jwk = (await s.exportKey('jwk', pair.publicKey)) as JsonWebKey;
  return { privateKey: pair.privateKey, publicJwk: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y } };
}

/**
 * Sign a BOM with ES256 (JSF single signature, public key embedded). Any existing top-level
 * signature is replaced. Returns the signed BOM as indented JSON text.
 */
export async function signBom(bom: Record<string, unknown>, key: SigningKey): Promise<string> {
  const { signature: _old, ...rest } = bom;
  const signature: Record<string, unknown> = { algorithm: 'ES256', publicKey: key.publicJwk };
  const view = { ...rest, signature };
  const raw = await subtle()!.sign({ name: 'ECDSA', hash: 'SHA-256' }, key.privateKey, new TextEncoder().encode(canonicalize(view)));
  signature.value = b64urlEncode(new Uint8Array(raw));
  return `${JSON.stringify({ ...rest, signature }, null, 2)}\n`;
}
