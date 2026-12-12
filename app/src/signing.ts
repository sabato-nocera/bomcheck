// Signing a BOM with this browser's key (ES256, JSF, public key embedded).
import { generateSigningKey, keyFingerprint, shortFingerprint, signBom } from '@bomcheck/checker/signature';
import { signingKey, type StoredKey } from './log';

export const shortFp = shortFingerprint;

/** This browser's key, created and logged on first use. */
export function prepareSigning(): Promise<StoredKey> {
  return signingKey(async (createdAt) => {
    const k = await generateSigningKey();
    return { id: 'signing', privateKey: k.privateKey, publicJwk: k.publicJwk, fingerprint: await keyFingerprint(k.publicJwk), createdAt };
  });
}

/** Sign BOM text. Fails (without throwing) when the text is not a JSON object. */
export async function signText(text: string, key: StoredKey): Promise<{ ok: true; text: string } | { ok: false; reason: string }> {
  let bom: unknown;
  try {
    bom = JSON.parse(text.replace(/^﻿/, ''));
  } catch {
    return { ok: false, reason: 'the file is not valid JSON.' };
  }
  if (!bom || typeof bom !== 'object' || Array.isArray(bom)) return { ok: false, reason: 'the file is not a JSON object.' };
  return { ok: true, text: await signBom(bom as Record<string, unknown>, { privateKey: key.privateKey, publicJwk: key.publicJwk }) };
}
