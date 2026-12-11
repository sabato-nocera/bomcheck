// Download the official CycloneDX 1.7 JSON schemas (Apache-2.0) pinned to one commit of
// CycloneDX/specification, and verify their SHA-256. Runs after `npm install`.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const COMMIT = '52dc6af1178c975df9b4e880ed34fee682daa7de';
const FILES = {
  'bom-1.7.schema.json': '73308edec3ab2d38bfffd993e96a042b594314143b6971a6e9ed98bbb6bd76ce',
  'spdx.schema.json': '4b345e2329f209f34e960ae2a8e7cb46a166907e6a45e94978565925dc47b359',
  'jsf-0.82.schema.json': '8bae002c25e723db7ee1f26afde680ae1a2b1a8f6b4b4b0fd65dc3becb090aae',
  'cryptography-defs.schema.json': '0f551d632ed351ffdadfec6f3f4c0583d80f5d21fe9e7abeea310578f0fd3eb5',
};
const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'packages', 'checker', 'schemas');
mkdirSync(dir, { recursive: true });
const sha = (buf) => createHash('sha256').update(buf).digest('hex');

for (const [name, expected] of Object.entries(FILES)) {
  const target = join(dir, name);
  if (existsSync(target) && sha(readFileSync(target)) === expected) continue;
  const url = `https://raw.githubusercontent.com/CycloneDX/specification/${COMMIT}/schema/${name}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed (${res.status}): ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const got = sha(buf);
  if (got !== expected) throw new Error(`Checksum mismatch for ${name}: expected ${expected}, got ${got}`);
  writeFileSync(target, buf);
  console.log(`schema: ${name} downloaded and verified`);
}
