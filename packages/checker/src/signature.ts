import canonicalize from 'canonicalize';
import { visit } from 'jsonc-parser';
import { asArray, asObject } from './text.js';
import type { SignatureAssessment, TrustedAuthor } from './types.js';

function isP256(value: unknown): value is JsonWebKey {
  const key = asObject(value);
  return key?.kty === 'EC' && key.crv === 'P-256' && typeof key.x === 'string'
    && typeof key.y === 'string' && key.d === undefined;
}

export function parseTrustedAuthor(text: string): TrustedAuthor {
  const record = asObject(JSON.parse(text));
  if (typeof record?.author !== 'string' || !record.author.trim() || !isP256(record.publicKey)) {
    throw new Error('The trusted author file must contain an author name and an EC P-256 public JWK.');
  }
  return { author: record.author, publicKey: record.publicKey };
}

function checkSignedText(text: string): void {
  const objects: Set<string>[] = [];
  const checkUnicode = (s: string) => {
    if (/[\uD800-\uDFFF]/u.test(s)) throw new Error('Invalid Unicode in signed JSON.');
  };
  visit(text, {
    onObjectBegin: () => { objects.push(new Set()); },
    onObjectEnd: () => { objects.pop(); },
    onObjectProperty: key => {
      checkUnicode(key);
      const keys = objects[objects.length - 1]!;
      if (keys.has(key)) throw new Error('Duplicate property in signed JSON.');
      keys.add(key);
    },
    onLiteralValue: value => { if (typeof value === 'string') checkUnicode(value); },
  });
}

// Single JSF signature over the entire document. Never infer trust from an
// embedded key or keyId. Optional trust records come from the recipient.
export async function verifySignature(text: string, trusted?: TrustedAuthor): Promise<SignatureAssessment> {
  const bom = JSON.parse(text);
  const sig = bom.signature;
  const outcome: SignatureAssessment = {
    presence: 'present', verification: 'not-performed', attribution: 'not-established',
    detail: 'Present. Verification supports a single ES256 JSF signature over the whole document.',
  };
  if (!sig || sig.algorithm !== 'ES256' || typeof sig.value !== 'string' ||
      Object.keys(sig).some(k => !['algorithm', 'value', 'keyId', 'publicKey'].includes(k))) return outcome;
  const key = sig.publicKey ?? trusted?.publicKey;
  if (!isP256(key) || !globalThis.crypto?.subtle) {
    outcome.detail = 'Present. Verification requires Web Crypto and a P-256 public key.';
    return outcome;
  }
  try {
    checkSignedText(text);
    const value = sig.value;
    if (!/^[A-Za-z0-9_-]{86}$/.test(value)) throw new Error('Invalid ES256 signature encoding.');
    const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/'));
    if (btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_') !== value) {
      throw new Error('Invalid base64url signature.');
    }
    const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
    delete sig.value;
    const canonical = canonicalize(bom);
    if (!canonical) throw new Error('Cannot canonicalize the signed document.');
    const publicKey = await crypto.subtle.importKey('jwk', key, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const valid = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, publicKey, bytes, new TextEncoder().encode(canonical));
    if (!valid) throw new Error('The signature does not verify for this document and key.');
    outcome.verification = 'verified';
    const authorNames = (asArray(bom.metadata?.authors) ?? []).map(a => asObject(a)?.name);
    authorNames.push(bom.metadata?.manufacturer?.name);
    if (trusted && trusted.publicKey.x === key.x && trusted.publicKey.y === key.y && authorNames.includes(trusted.author)) {
      outcome.attribution = 'matched-trusted-author';
      outcome.detail = `Verified. The recipient’s trusted key matches the named SBOM Author, ${trusted.author}.`;
    } else {
      outcome.detail = 'Verified with the public key. Attribution to an independently trusted SBOM Author is unestablished.';
    }
  } catch (error) {
    outcome.verification = 'failed';
    outcome.detail = error instanceof Error ? error.message : 'Signature verification failed.';
  }
  return outcome;
}
