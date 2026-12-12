// This browser's signing key (ES256). Signing itself runs in the worker (worker.ts).
import { generateSigningKey, keyFingerprint, shortFingerprint } from '@bomcheck/checker/signature';
import { signingKey, type StoredKey } from './log';

export const shortFp = shortFingerprint;

/** This browser's key, created and logged on first use. */
export function prepareSigning(): Promise<StoredKey> {
  return signingKey(async (createdAt) => {
    const k = await generateSigningKey();
    return { id: 'signing', privateKey: k.privateKey, publicJwk: k.publicJwk, fingerprint: await keyFingerprint(k.publicJwk), createdAt };
  });
}
