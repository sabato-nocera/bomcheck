// Hash checks. Digest lengths follow the algorithms' output sizes (as in sbom-tools'
// plausible_digest); "approved" follows CISA 2026 ("approved by a relevant authority,
// such as NIST"): the SHA-2 (FIPS 180-4) and SHA-3 (FIPS 202) families.

const HEX_LENGTH: Record<string, number[]> = {
  'MD5': [32],
  'SHA-1': [40],
  'SHA-256': [64],
  'SHA-384': [96],
  'SHA-512': [128],
  'SHA3-256': [64],
  'SHA3-384': [96],
  'SHA3-512': [128],
  'BLAKE2b-256': [64],
  'BLAKE2b-384': [96],
  'BLAKE2b-512': [128],
  'BLAKE3': [64, 96, 128],
  'Streebog-256': [64],
  'Streebog-512': [128],
};

export const NIST_APPROVED = new Set(['SHA-256', 'SHA-384', 'SHA-512', 'SHA3-256', 'SHA3-384', 'SHA3-512']);

export function knownAlgorithm(alg: string): boolean {
  return alg in HEX_LENGTH;
}

/** Hexadecimal and as long as the algorithm's digest. */
export function plausibleDigest(alg: string, content: string): boolean {
  const lengths = HEX_LENGTH[alg];
  if (!lengths) return /^[0-9a-fA-F]+$/.test(content) && content.length >= 32;
  return /^[0-9a-fA-F]+$/.test(content) && lengths.includes(content.length);
}

/** Digests that look invented: one repeated character or a short repeated pattern. */
export function fabricatedDigest(content: string): boolean {
  const c = content.toLowerCase();
  if (c.length < 16) return false;
  for (let period = 1; period <= 8; period++) {
    let repeats = true;
    for (let i = period; i < c.length; i++) {
      if (c[i] !== c[i % period]) {
        repeats = false;
        break;
      }
    }
    if (repeats) return true;
  }
  return false;
}
