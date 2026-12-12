// Example BOMs built by category partition over the CycloneDX 1.7 standard and the CISA 2026
// data fields. Each frame starts from BASE (all normal choices) and changes one choice, except
// the scenario frames, which combine several. Used by examples.test.ts and by
// scripts/write-examples.ts, which writes the files and the catalogue.
import { createHash, createHmac, createPrivateKey, createPublicKey, sign as nodeSign, type KeyObject } from 'node:crypto';
import { PASSING_STATES, type CheckResult, type FieldState } from '../../src/index.js';
import { canonicalize } from '../../src/signature.js';
const sha = (s: string, n = 64) => createHash(n === 128 ? 'sha512' : 'sha256').update(s).digest('hex');
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

// ------------------------------------------------------------------ base frame
// The firmware of a small embedded product: every CISA 2026 field asserted.
export const BASE = {
  bomFormat: 'CycloneDX',
  specVersion: '1.7',
  serialNumber: 'urn:uuid:3e671687-395b-41f5-a30f-a58921a69b79',
  version: 1,
  metadata: {
    timestamp: '2026-12-01T10:00:00Z',
    lifecycles: [{ phase: 'build' }],
    tools: { components: [{ type: 'application', name: 'cdxgen', version: '12.1.0' }] },
    authors: [{ name: 'Team Thermo', email: 'team.thermo@studenti.unisa.it' }],
    component: {
      type: 'firmware',
      'bom-ref': 'fw',
      name: 'thermostat-firmware',
      version: '1.0.0',
      manufacturer: { name: 'Team Thermo' },
      purl: 'pkg:generic/thermostat-firmware@1.0.0',
      hashes: [{ alg: 'SHA-256', content: sha('thermostat-firmware') }],
      licenses: [{ license: { id: 'MIT' } }],
    },
  },
  components: [
    {
      type: 'operating-system',
      'bom-ref': 'freertos',
      name: 'FreeRTOS-Kernel',
      version: '11.1.0',
      manufacturer: { name: 'Amazon Web Services' },
      purl: 'pkg:github/freertos/freertos-kernel@11.1.0',
      hashes: [{ alg: 'SHA-256', content: sha('freertos') }],
      licenses: [{ license: { id: 'MIT' } }],
    },
    {
      type: 'library',
      'bom-ref': 'mbedtls',
      name: 'mbedtls',
      version: '3.6.2',
      manufacturer: { name: 'Trusted Firmware' },
      purl: 'pkg:github/mbed-tls/mbedtls@3.6.2',
      hashes: [{ alg: 'SHA-256', content: sha('mbedtls') }],
      licenses: [{ expression: 'Apache-2.0 OR GPL-2.0-or-later' }],
    },
    {
      type: 'device-driver',
      'bom-ref': 'bme280-drv',
      name: 'BME280_SensorAPI',
      version: '3.5.1',
      manufacturer: { name: 'Bosch Sensortec' },
      purl: 'pkg:github/boschsensortec/bme280_sensorapi@3.5.1',
      hashes: [{ alg: 'SHA-256', content: sha('bme280') }],
      licenses: [{ license: { id: 'BSD-3-Clause' } }],
    },
    {
      type: 'machine-learning-model',
      'bom-ref': 'model',
      name: 'setpoint-predictor',
      version: '0.3',
      manufacturer: { name: 'Team Thermo' },
      purl: 'pkg:generic/setpoint-predictor@0.3',
      hashes: [{ alg: 'SHA-256', content: sha('model') }],
      licenses: [{ license: { id: 'Apache-2.0' } }],
    },
    {
      type: 'data',
      'bom-ref': 'dataset',
      name: 'home-temperature-2025',
      version: '2025-12',
      manufacturer: { name: 'Team Thermo' },
      purl: 'pkg:generic/home-temperature-2025@2025-12',
      hashes: [{ alg: 'SHA-256', content: sha('dataset') }],
      licenses: [{ license: { id: 'CC-BY-4.0' } }],
    },
  ],
  dependencies: [
    { ref: 'fw', dependsOn: ['freertos', 'mbedtls', 'bme280-drv', 'model'] },
    { ref: 'freertos', dependsOn: [] },
    { ref: 'mbedtls', dependsOn: [] },
    { ref: 'bme280-drv', dependsOn: [] },
    { ref: 'model', dependsOn: ['dataset'] },
    { ref: 'dataset', dependsOn: [] },
  ],
  compositions: [{ aggregate: 'complete', assemblies: ['fw'] }],
};

/** An ESP32-S3 microcontroller: hardware has no executable artefact to hash. */
const MCU = () => ({
  type: 'device',
  'bom-ref': 'mcu',
  name: 'ESP32-S3',
  version: 'v0.2',
  manufacturer: { name: 'Espressif Systems' },
  cpe: 'cpe:2.3:h:espressif:esp32-s3:v0.2:*:*:*:*:*:*:*',
  licenses: [{ license: { name: 'NOASSERTION' } }],
});
type Bom = typeof BASE & Record<string, any>;

// ------------------------------------------------------------------ signing
// Ed25519 signatures are deterministic, so the example files are reproducible. These keys are
// derived from fixed text and exist only to sign the examples.
interface ExampleKey {
  priv: KeyObject;
  jwk: { kty: string; crv: string; x: string };
}
function edKey(label: string): ExampleKey {
  const der = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(sha(label), 'hex')]);
  const priv = createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
  const pub = createPublicKey(priv).export({ format: 'jwk' }) as { kty: string; crv: string; x: string };
  return { priv, jwk: { kty: pub.kty, crv: pub.crv, x: pub.x } };
}
export const EXAMPLE_KEY = edKey('bomcheck example key: Team Thermo');
const OTHER_KEY = edKey('bomcheck example key: someone else');
const edSign = (view: unknown, key: ExampleKey) => nodeSign(null, Buffer.from(canonicalize(view)), key.priv).toString('base64url');

/** Replace the BOM's signature with a single JSF Ed25519 signature (public key embedded). */
export function signEd(b: any, key: ExampleKey = EXAMPLE_KEY, embedKey = true): any {
  delete b.signature;
  const signature: Record<string, unknown> = embedKey ? { algorithm: 'Ed25519', publicKey: key.jwk } : { algorithm: 'Ed25519', keyId: 'team-thermo-2026' };
  signature.value = edSign({ ...b, signature }, key);
  b.signature = signature;
  return b;
}

/** JSF multiple signatures: each signer signs the BOM with only its own signer object. */
function signMany(b: any, keys: ExampleKey[], mode: 'signers' | 'chain'): any {
  delete b.signature;
  const done: Record<string, unknown>[] = [];
  for (const key of keys) {
    const signer: Record<string, unknown> = { algorithm: 'Ed25519', publicKey: key.jwk };
    const list = mode === 'signers' ? [signer] : [...done, signer];
    signer.value = edSign({ ...b, signature: { [mode]: list } }, key);
    done.push(signer);
  }
  b.signature = { [mode]: done };
  return b;
}
const comp = (b: any, name: string) => (b.components as any[]).find((c) => c.name === name) ?? b.metadata.component;
const LIB = 'mbedtls';

// ------------------------------------------------------------------ frames
export interface FieldExp {
  /** 'document' or a component name */
  where: string;
  element: string;
  state: FieldState;
  form?: string;
}
export interface Expect {
  /** Stage where checking stops; absent when the data fields are checked. */
  stoppedAt?: 'json' | 'standard';
  schemaValid?: boolean;
  fields?: FieldExp[];
  diagnostics?: string[];
  compliant?: boolean;
}
export interface Frame {
  id: string;
  folder: string;
  category: string;
  choice: string;
  title: string;
  raw?: string | Buffer;
  mutate?: (b: Bom) => void;
  /** Sign the BOM after mutate (default true, unless mutate wrote its own signature). */
  sign?: boolean;
  /** Changes made after signing. */
  afterSign?: (b: Bom) => void;
  from?: () => any;
  expect: Expect;
}

const f = (id: string, folder: string, category: string, choice: string, title: string, rest: Omit<Frame, 'id' | 'folder' | 'category' | 'choice' | 'title'>): Frame => ({ id, folder, category, choice, title, ...rest });
const doc = (element: string, state: FieldState, form?: string): FieldExp => ({ where: 'document', element, state, form });
const lib = (element: string, state: FieldState, form?: string, where = LIB): FieldExp => ({ where, element, state, form });
const baseText = () => JSON.stringify(signEd(clone(BASE)), null, 2);

export const frames: Frame[] = [
  // ---------------------------------------------------------------- 0 reference
  f('R00', '0-reference', 'Reference', 'all normal choices', 'Base frame: firmware of an embedded product, every CISA field asserted', { mutate: () => {}, expect: { compliant: true } }),
  f('R01', '0-reference', 'Reference', 'values declared unknown', 'Some values declared unknown with NOASSERTION (compliant, not complete)', {
    mutate: (b) => {
      comp(b, 'home-temperature-2025').licenses = [{ license: { name: 'NOASSERTION' } }];
      comp(b, 'setpoint-predictor').version = 'NOASSERTION';
      comp(b, 'setpoint-predictor').purl = 'pkg:generic/setpoint-predictor';
      comp(b, 'BME280_SensorAPI').manufacturer = { name: 'NOASSERTION' };
    },
    expect: { fields: [lib('license', 'declared-unknown', undefined, 'home-temperature-2025'), lib('version', 'declared-unknown', undefined, 'setpoint-predictor')], compliant: true },
  }),
  f('F01', '1-file', 'Parsing', 'empty file', 'Zero-byte file', { raw: '', expect: { stoppedAt: 'json', diagnostics: ['empty-file'] } }),
  f('F02', '1-file', 'Parsing', 'truncated JSON', 'File cut in the middle of the components array', { raw: baseText().slice(0, 1500), expect: { stoppedAt: 'json', diagnostics: ['json-parse'] } }),
  f('F03', '1-file', 'Parsing', 'trailing comma', 'A comma after the last dependency', { raw: baseText().replace('"dependsOn": []\n    }\n  ],\n  "compositions"', '"dependsOn": []\n    },\n  ],\n  "compositions"'), expect: { stoppedAt: 'json', diagnostics: ['json-parse'] } }),
  f('F04', '1-file', 'Parsing', 'comments', 'JSON with // comments (JSONC)', { raw: baseText().replace('"bomFormat": "CycloneDX",', '"bomFormat": "CycloneDX", // generated by hand'), expect: { stoppedAt: 'json', diagnostics: ['json-parse'] } }),
  f('F05', '1-file', 'Parsing', 'single quotes', "Strings in single quotes", { raw: baseText().replace('"bomFormat": "CycloneDX"', "'bomFormat': 'CycloneDX'"), expect: { stoppedAt: 'json', diagnostics: ['json-parse'] } }),
  f('F06', '1-file', 'Parsing', 'NaN literal', 'A NaN number literal', { raw: baseText().replace('"version": 1,', '"version": NaN,'), expect: { stoppedAt: 'json', diagnostics: ['json-parse'] } }),
  f('F07', '1-file', 'Parsing', 'top-level array', 'Valid JSON whose top level is an array', { raw: JSON.stringify([BASE], null, 2), expect: { stoppedAt: 'json', diagnostics: ['not-an-object'] } }),
  f('F08', '1-file', 'Parsing', 'byte order mark', 'Valid BOM preceded by a UTF-8 byte order mark (ignored)', { raw: Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(baseText())]), expect: { compliant: true } }),
  f('F09', '1-file', 'Parsing', 'duplicate keys', '"version" appears twice; JSON parsers keep the last one, so the duplicate goes unnoticed', { raw: baseText().replace('"version": 1,', '"version": 7,\n  "version": 1,'), expect: { compliant: true } }),
  f('F10', '1-file', 'Format', 'CycloneDX XML', 'A CycloneDX 1.7 XML document instead of JSON', {
    raw: '<?xml version="1.0" encoding="UTF-8"?>\n<bom xmlns="http://cyclonedx.org/schema/bom/1.7" version="1">\n  <components>\n    <component type="library"><name>mbedtls</name><version>3.6.2</version></component>\n  </components>\n</bom>\n',
    expect: { stoppedAt: 'json', diagnostics: ['xml'] },
  }),
  f('F11', '1-file', 'Format', 'SPDX JSON', 'An SPDX 2.3 JSON document', {
    raw: JSON.stringify({ spdxVersion: 'SPDX-2.3', dataLicense: 'CC0-1.0', SPDXID: 'SPDXRef-DOCUMENT', name: 'thermostat', documentNamespace: 'https://example.org/spdx/thermostat-1', creationInfo: { created: '2026-12-01T10:00:00Z', creators: ['Tool: syft-1.20.0'] }, packages: [{ SPDXID: 'SPDXRef-mbedtls', name: 'mbedtls', versionInfo: '3.6.2', downloadLocation: 'NOASSERTION' }] }, null, 2),
    expect: { stoppedAt: 'standard', schemaValid: false, diagnostics: ['spdx'] },
  }),
  f('F12', '1-file', 'Format', 'bomFormat lowercase', 'bomFormat "cyclonedx"', { mutate: (b) => void (b.bomFormat = 'cyclonedx'), expect: { stoppedAt: 'standard', schemaValid: false } }),
  f('F13', '1-file', 'Format', 'bomFormat missing', 'No bomFormat', { mutate: (b) => void delete (b as any).bomFormat, expect: { stoppedAt: 'standard', schemaValid: false } }),
  f('F14', '1-file', 'Spec version', '1.6', 'specVersion "1.6" (otherwise identical)', { mutate: (b) => void (b.specVersion = '1.6'), expect: { stoppedAt: 'standard', diagnostics: ['spec-version'] } }),
  f('F15', '1-file', 'Spec version', '1.5', 'specVersion "1.5"', { mutate: (b) => void (b.specVersion = '1.5'), expect: { stoppedAt: 'standard', diagnostics: ['spec-version'] } }),
  f('F16', '1-file', 'Spec version', 'missing', 'No specVersion', { mutate: (b) => void delete (b as any).specVersion, expect: { stoppedAt: 'standard', schemaValid: false } }),
  f('F17', '1-file', 'Spec version', 'number', 'specVersion written as the number 1.7', { raw: baseText().replace('"specVersion": "1.7"', '"specVersion": 1.7'), expect: { stoppedAt: 'standard', schemaValid: false, diagnostics: ['spec-version'] } }),
  f('F19', '1-file', 'Encoding', 'UTF-16', 'The reference BOM saved as UTF-16 (e.g. by PowerShell redirection)', { raw: Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(baseText(), 'utf16le')]), expect: { stoppedAt: 'json', diagnostics: ['utf-16'] } }),
  f('F20', '1-file', 'Format', 'image', 'A PNG image renamed to .json', { raw: Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.alloc(64, 7)]), expect: { stoppedAt: 'json', diagnostics: ['binary'] } }),
  f('F18', '1-file', 'Spec version', '"1.7.0"', 'specVersion "1.7.0"', { mutate: (b) => void (b.specVersion = '1.7.0'), expect: { stoppedAt: 'standard', diagnostics: ['spec-version'] } }),

  // ---------------------------------------------------------------- 2 schema
  f('S01', '2-schema', 'Schema', 'unknown property', 'Unknown top-level property "notes"', { mutate: (b) => void ((b as any).notes = 'draft'), expect: { stoppedAt: 'standard', schemaValid: false } }),
  f('S02', '2-schema', 'Schema', 'invalid enum', 'Component type "hardware" (not a CycloneDX type)', { mutate: (b) => void (comp(b, LIB).type = 'hardware'), expect: { stoppedAt: 'standard', schemaValid: false } }),
  f('S03', '2-schema', 'Schema', 'wrong type', 'BOM version written as the string "1"', { mutate: (b) => void ((b as any).version = '1'), expect: { stoppedAt: 'standard', schemaValid: false } }),
  f('S04', '2-schema', 'Schema', 'pattern', 'serialNumber "12345" (not a urn:uuid)', { mutate: (b) => void (b.serialNumber = '12345'), expect: { stoppedAt: 'standard', schemaValid: false } }),
  f('S05', '2-schema', 'Schema', 'required property missing', 'A component without "name"', { mutate: (b) => void delete comp(b, LIB).name, expect: { stoppedAt: 'standard', schemaValid: false } }),
  f('S06', '2-schema', 'Schema', 'oneOf violated', 'A licence with both "id" and "name"', { mutate: (b) => void (comp(b, 'FreeRTOS-Kernel').licenses = [{ license: { id: 'MIT', name: 'MIT License' } }]), expect: { stoppedAt: 'standard', schemaValid: false } }),
  f('S07', '2-schema', 'Schema', 'format', 'An author e-mail without "@"', { mutate: (b) => void (b.metadata.authors[0]!.email = 'team.thermo.studenti.unisa.it'), expect: { stoppedAt: 'standard', schemaValid: false } }),
  f('S08', '2-schema', 'Schema', 'conditional rule', 'versionRange on a component that is not external', { mutate: (b) => void (comp(b, LIB).versionRange = 'vers:generic/>=3.6.0'), expect: { stoppedAt: 'standard', schemaValid: false } }),
  f('S11', '2-schema', 'Schema', 'date-time offset without colon', 'Timestamp "2026-12-01T11:00:00+0100" (RFC 3339 needs "+01:00")', { mutate: (b) => void (b.metadata.timestamp = '2026-12-01T11:00:00+0100'), expect: { stoppedAt: 'standard', schemaValid: false } }),
  f('S12', '2-schema', 'Schema', 'IRI with braces', 'An external reference URL with an unexpanded ${...} placeholder', { mutate: (b) => void ((comp(b, LIB) as any).externalReferences = [{ type: 'issue-tracker', url: 'https://github.com/Mbed-TLS/${project.name}/issues' }]), expect: { stoppedAt: 'standard', schemaValid: false } }),
  f('S13', '2-schema', 'Schema', 'malformed e-mail', 'Author e-mail "team..thermo@unisa.it" (two dots in a row)', { mutate: (b) => void (b.metadata.authors[0]!.email = 'team..thermo@unisa.it'), expect: { stoppedAt: 'standard', schemaValid: false } }),
  f('S09', '2-schema', 'Graph', 'duplicate bom-ref', 'Two components share the bom-ref "mbedtls"', { mutate: (b) => void (comp(b, 'BME280_SensorAPI')['bom-ref'] = 'mbedtls'), expect: { stoppedAt: 'standard', diagnostics: ['duplicate-bom-ref'] } }),
  f('S10', '2-schema', 'Graph', 'dangling reference', 'dependsOn names a bom-ref that does not exist', { mutate: (b) => void b.dependencies[0]!.dependsOn.push('lwip'), expect: { stoppedAt: 'standard', diagnostics: ['dependency-unknown-ref'] } }),
  f('S14', '2-schema', 'Graph', 'duplicate dependency entry', 'A second "dependencies" entry for the product, with an empty dependsOn', { mutate: (b) => void b.dependencies.push({ ref: b.dependencies[0]!.ref, dependsOn: [] }), expect: { stoppedAt: 'standard', diagnostics: ['dependency-duplicate-entry'] } }),
  f('S15', '2-schema', 'Lifecycle', 'WITHHELD as a phase', 'metadata.lifecycles[0].phase is "WITHHELD" (only "name" accepts it)', { mutate: (b) => void (b.metadata.lifecycles = [{ phase: 'WITHHELD' } as any]), expect: { stoppedAt: 'standard', schemaValid: false, diagnostics: ['lifecycle'] } }),

  // ---------------------------------------------------------------- 3 document fields
  f('D01', '3-document', 'SBOM Author', 'manufacturer only', 'metadata.manufacturer instead of metadata.authors', { mutate: (b) => { delete (b.metadata as any).authors; (b.metadata as any).manufacturer = { name: 'Team Thermo' }; }, expect: { fields: [doc('sbomAuthor', 'asserted')] } }),
  f('D02', '3-document', 'SBOM Author', 'tools only', 'Only the generating tool is named', { mutate: (b) => void delete (b.metadata as any).authors, expect: { fields: [doc('sbomAuthor', 'missing', 'tools-only')] } }),
  f('D03', '3-document', 'SBOM Author', 'supplier only', 'metadata.supplier instead of an author', { mutate: (b) => { delete (b.metadata as any).authors; (b.metadata as any).supplier = { name: 'Team Thermo' }; }, expect: { fields: [doc('sbomAuthor', 'missing')] } }),
  f('D04', '3-document', 'SBOM Author', 'placeholder', 'Author name "TBD"', { mutate: (b) => void (b.metadata.authors[0]!.name = 'TBD'), expect: { fields: [doc('sbomAuthor', 'placeholder')] } }),
  f('D05', '3-document', 'SBOM Author', 'empty', 'Author name ""', { mutate: (b) => void (b.metadata.authors[0]!.name = ''), expect: { fields: [doc('sbomAuthor', 'empty')] } }),
  f('D06', '3-document', 'SBOM Author', 'NOASSERTION', 'Author name "NOASSERTION"', { mutate: (b) => void (b.metadata.authors[0]!.name = 'NOASSERTION'), expect: { fields: [doc('sbomAuthor', 'declared-unknown')] } }),
  f('D07', '3-document', 'SBOM Author Signature', 'absent', 'No signature object (every other field asserted)', { mutate: () => {}, sign: false, expect: { fields: [doc('sbomAuthorSignature', 'missing')], compliant: false } }),
  f('G01', '3-document', 'SBOM Author Signature', 'keyId only', 'A real signature that names only a keyId: the BOM has no public key, so nobody can verify it', { mutate: (b) => void signEd(b, EXAMPLE_KEY, false), expect: { fields: [doc('sbomAuthorSignature', 'invalid', 'jsf:not-verifiable')] } }),
  f('G02', '3-document', 'SBOM Author Signature', 'HMAC', 'HS256: a message authentication code with a shared secret, not a digital signature', {
    mutate: (b) => {
      const signature: Record<string, unknown> = { algorithm: 'HS256', keyId: 'shared-secret' };
      signature.value = createHmac('sha256', 'course-secret').update(canonicalize({ ...b, signature })).digest('base64url');
      (b as any).signature = signature;
    },
    expect: { fields: [doc('sbomAuthorSignature', 'invalid', 'jsf:invalid')] },
  }),
  f('G03', '3-document', 'SBOM Author Signature', 'modified after signing', 'Signed, then the mbedtls version was changed by hand', { mutate: () => {}, afterSign: (b) => void (comp(b, LIB).version = '3.6.3'), expect: { fields: [doc('sbomAuthorSignature', 'invalid', 'jsf:invalid')] } }),
  f('G04', '3-document', 'SBOM Author Signature', 'wrong public key', 'Signed with one key, but a different public key is embedded', { mutate: () => {}, afterSign: (b) => void ((b as any).signature.publicKey = OTHER_KEY.jwk), expect: { fields: [doc('sbomAuthorSignature', 'invalid', 'jsf:invalid')] } }),
  f('G05', '3-document', 'SBOM Author Signature', 'two signers', 'JSF multiple signatures: two authors sign independently', { mutate: (b) => void signMany(b, [EXAMPLE_KEY, OTHER_KEY], 'signers'), expect: { fields: [doc('sbomAuthorSignature', 'asserted', 'jsf:signers:verified')], compliant: true } }),
  f('G06', '3-document', 'SBOM Author Signature', 'signature chain', 'JSF signature chain: the second signer also signs the first signature', { mutate: (b) => void signMany(b, [EXAMPLE_KEY, OTHER_KEY], 'chain'), expect: { fields: [doc('sbomAuthorSignature', 'asserted', 'jsf:chain:verified')], compliant: true } }),
  f('G07', '3-document', 'SBOM Author Signature', 'unapproved algorithm', 'A proprietary algorithm given as a URI', { mutate: (b) => void ((b as any).signature = { algorithm: 'https://crypto.example.org/toy-signature', publicKey: EXAMPLE_KEY.jwk, value: 'AAAA' }), expect: { fields: [doc('sbomAuthorSignature', 'invalid', 'jsf:invalid')] } }),
  f('G08', '3-document', 'SBOM Author Signature', 'no value', 'A signature object without a value (breaks the CycloneDX schema)', { mutate: (b) => void ((b as any).signature = { algorithm: 'Ed25519', publicKey: EXAMPLE_KEY.jwk }), expect: { stoppedAt: 'standard', schemaValid: false } }),
  f('D08', '3-document', 'SBOM Generation Context', 'missing', 'No metadata.lifecycles', { mutate: (b) => void delete (b.metadata as any).lifecycles, expect: { fields: [doc('generationContext', 'missing')] } }),
  f('D09', '3-document', 'SBOM Generation Context', 'pre-build', 'lifecycles phase "pre-build"', { mutate: (b) => void (b.metadata.lifecycles = [{ phase: 'pre-build' }]), expect: { fields: [doc('generationContext', 'asserted')] } }),
  f('D10', '3-document', 'SBOM Generation Context', 'custom lifecycle', 'A named custom lifecycle instead of a phase', { mutate: (b) => void ((b.metadata as any).lifecycles = [{ name: 'lab-bench', description: 'Generated on the lab bench after flashing' }]), expect: { fields: [doc('generationContext', 'asserted')] } }),
  f('D11', '3-document', 'SBOM Generation Context', 'empty list', 'lifecycles: []', { mutate: (b) => void (b.metadata.lifecycles = []), expect: { fields: [doc('generationContext', 'empty')] } }),
  f('D12', '3-document', 'SBOM Timestamp', 'UTC offset', 'Timestamp with +01:00 offset', { mutate: (b) => void (b.metadata.timestamp = '2026-12-01T11:00:00+01:00'), expect: { fields: [doc('timestamp', 'asserted')] } }),
  f('D13', '3-document', 'SBOM Timestamp', 'no time zone', 'Timestamp without a time zone', { mutate: (b) => void (b.metadata.timestamp = '2026-12-01T10:00:00'), expect: { stoppedAt: 'standard', schemaValid: false } }),
  f('D14', '3-document', 'SBOM Timestamp', 'date only', 'Timestamp "2026-12-01"', { mutate: (b) => void (b.metadata.timestamp = '2026-12-01'), expect: { stoppedAt: 'standard', schemaValid: false } }),
  f('D15', '3-document', 'SBOM Timestamp', 'future', 'Timestamp in 2031', { mutate: (b) => void (b.metadata.timestamp = '2031-01-01T00:00:00Z'), expect: { fields: [doc('timestamp', 'invalid', 'future')] } }),
  f('D16', '3-document', 'SBOM Timestamp', 'missing', 'No metadata.timestamp', { mutate: (b) => void delete (b.metadata as any).timestamp, expect: { fields: [doc('timestamp', 'missing')] } }),
  f('D17', '3-document', 'SBOM Tool', 'no version', 'Tool without a version', { mutate: (b) => void delete (b.metadata.tools.components[0] as any).version, expect: { fields: [doc('toolName', 'asserted'), doc('toolVersion', 'missing')] } }),
  f('D18', '3-document', 'SBOM Tool', 'version NOASSERTION', 'Tool version "NOASSERTION"', { mutate: (b) => void (b.metadata.tools.components[0]!.version = 'NOASSERTION'), expect: { fields: [doc('toolVersion', 'declared-unknown')] } }),
  f('D19', '3-document', 'SBOM Tool', 'legacy array', 'Deprecated tools array (vendor, name, version)', { mutate: (b) => void ((b.metadata as any).tools = [{ vendor: 'CycloneDX', name: 'cdxgen', version: '12.1.0' }]), expect: { fields: [doc('toolName', 'asserted'), doc('toolVersion', 'asserted')] } }),
  f('D20', '3-document', 'SBOM Tool', 'service', 'The tool is a service (tools.services)', { mutate: (b) => void ((b.metadata as any).tools = { services: [{ name: 'sbom-generator-api', version: '2.4.0' }] }), expect: { fields: [doc('toolName', 'asserted'), doc('toolVersion', 'asserted')] } }),
  f('D21', '3-document', 'SBOM Tool', 'placeholder', 'Tool name "TBD"', { mutate: (b) => void (b.metadata.tools.components[0]!.name = 'TBD'), expect: { fields: [doc('toolName', 'placeholder')] } }),
  f('D22', '3-document', 'SBOM Tool', 'missing', 'No metadata.tools (written by hand)', { mutate: (b) => void delete (b.metadata as any).tools, expect: { fields: [doc('toolName', 'missing'), doc('toolVersion', 'missing')] } }),
  f('D23', '3-document', 'SBOM Version', 'version only', 'version 1 without serialNumber', { mutate: (b) => void delete (b as any).serialNumber, expect: { fields: [doc('sbomVersion', 'asserted', 'version')] } }),
  f('D24', '3-document', 'SBOM Version', 'serialNumber only', 'serialNumber without version', { mutate: (b) => void delete (b as any).version, expect: { fields: [doc('sbomVersion', 'asserted', 'serialNumber')] } }),
  f('D25', '3-document', 'SBOM Version', 'neither', 'Neither version nor serialNumber', { mutate: (b) => { delete (b as any).version; delete (b as any).serialNumber; }, expect: { fields: [doc('sbomVersion', 'missing')] } }),
  f('D26', '3-document', 'SBOM Version', 'version 0', 'version 0', { mutate: (b) => void ((b as any).version = 0), expect: { stoppedAt: 'standard', schemaValid: false } }),

  // ---------------------------------------------------------------- 4 component fields (on mbedtls unless stated)
  f('C01', '4-component', 'Component Producer', 'authors', 'Producer given as authors[].name', { mutate: (b) => { const c = comp(b, LIB); delete c.manufacturer; c.authors = [{ name: 'Mbed TLS contributors' }]; }, expect: { fields: [lib('producer', 'asserted')] } }),
  f('C02', '4-component', 'Component Producer', 'deprecated author', 'Producer given as the deprecated "author" string', { mutate: (b) => { const c = comp(b, LIB); delete c.manufacturer; c.author = 'Trusted Firmware'; }, expect: { fields: [lib('producer', 'asserted')] } }),
  f('C03', '4-component', 'Component Producer', 'supplier only', 'Only a supplier (distributor), no producer', { mutate: (b) => { const c = comp(b, LIB); delete c.manufacturer; c.supplier = { name: 'PlatformIO Registry' }; }, expect: { fields: [lib('producer', 'missing', 'supplier-only')] } }),
  f('C04', '4-component', 'Component Producer', 'missing', 'No producer at all', { mutate: (b) => void delete comp(b, LIB).manufacturer, expect: { fields: [lib('producer', 'missing')] } }),
  f('C05', '4-component', 'Component Producer', 'placeholder', 'Manufacturer name "N/A"', { mutate: (b) => void (comp(b, LIB).manufacturer = { name: 'N/A' }), expect: { fields: [lib('producer', 'placeholder')] } }),
  f('C06', '4-component', 'Component Producer', 'NOASSERTION', 'Manufacturer name "NOASSERTION"', { mutate: (b) => void (comp(b, LIB).manufacturer = { name: 'NOASSERTION' }), expect: { fields: [lib('producer', 'declared-unknown')] } }),
  f('C07', '4-component', 'Component Producer', 'WITHHELD', 'Manufacturer name "WITHHELD": known but purposefully not disclosed (bomcheck convention)', { mutate: (b) => void (comp(b, LIB).manufacturer = { name: 'WITHHELD' }), expect: { fields: [lib('producer', 'declared-withheld', 'sentinel:WITHHELD')], compliant: true } }),
  f('C08', '4-component', 'Component Name', 'empty', 'Name ""', { mutate: (b) => void (comp(b, LIB).name = ''), expect: { fields: [{ where: '', element: 'name', state: 'empty' }] } }),
  f('C09', '4-component', 'Component Version', 'missing', 'No version', { mutate: (b) => void delete comp(b, LIB).version, expect: { fields: [lib('version', 'missing')] } }),
  f('C10', '4-component', 'Component Version', 'empty', 'Version ""', { mutate: (b) => void (comp(b, LIB).version = ''), expect: { fields: [lib('version', 'empty')] } }),
  f('C11', '4-component', 'Component Version', 'placeholder', 'Version "latest"', { mutate: (b) => void (comp(b, LIB).version = 'latest'), expect: { fields: [lib('version', 'placeholder')] } }),
  f('C12', '4-component', 'Component Version', 'NOASSERTION', 'Version "NOASSERTION"', { mutate: (b) => void (comp(b, LIB).version = 'NOASSERTION'), expect: { fields: [lib('version', 'declared-unknown')] } }),
  f('C13', '4-component', 'Component Version', 'non-semantic', 'Version "r3.6.2-esp"', { mutate: (b) => void (comp(b, LIB).version = 'r3.6.2-esp'), expect: { fields: [lib('version', 'asserted')] } }),
  f('C14', '4-component', 'Component Version', 'versionRange (external)', 'External component with only a versionRange', { mutate: (b) => { const c = comp(b, LIB); delete c.version; c.isExternal = true; c.versionRange = 'vers:generic/>=3.6.0|<4.0.0'; c.purl = 'pkg:github/mbed-tls/mbedtls'; }, expect: { fields: [lib('version', 'invalid', 'versionRange')] } }),
  f('C16', '4-component', 'Component Identifiers', 'invalid purl', 'purl without the "pkg:" scheme', { mutate: (b) => void (comp(b, LIB).purl = 'github.com/Mbed-TLS/mbedtls@3.6.2'), expect: { fields: [lib('identifiers', 'invalid')] } }),
  f('C17', '4-component', 'Component Identifiers', 'CPE 2.3', 'Only a CPE 2.3', { mutate: (b) => { const c = comp(b, LIB); delete c.purl; c.cpe = 'cpe:2.3:a:arm:mbed_tls:3.6.2:*:*:*:*:*:*:*'; }, expect: { fields: [lib('identifiers', 'asserted', 'cpe')] } }),
  f('C18', '4-component', 'Component Identifiers', 'CPE 2.2', 'Only a CPE 2.2 URI', { mutate: (b) => { const c = comp(b, LIB); delete c.purl; c.cpe = 'cpe:/a:arm:mbed_tls:3.6.2'; }, expect: { fields: [lib('identifiers', 'asserted', 'cpe')] } }),
  f('C19', '4-component', 'Component Identifiers', 'malformed CPE', 'CPE "cpe:2.3:a:arm" (too few parts)', { mutate: (b) => { const c = comp(b, LIB); delete c.purl; c.cpe = 'cpe:2.3:a:arm'; }, expect: { fields: [lib('identifiers', 'invalid')] } }),
  f('C20', '4-component', 'Component Identifiers', 'SWID', 'Only a SWID tag', { mutate: (b) => { const c = comp(b, LIB); delete c.purl; c.swid = { tagId: 'arm.com-mbedtls-3.6.2', name: 'mbedtls', version: '3.6.2' }; }, expect: { fields: [lib('identifiers', 'asserted', 'swid')] } }),
  f('C20W', '4-component', 'Component Identifiers', 'SWID tagId WITHHELD', 'Only a SWID tag whose tagId is "WITHHELD"', { mutate: (b) => { const c = comp(b, LIB); delete c.purl; c.swid = { tagId: 'WITHHELD', name: 'mbedtls' }; }, expect: { fields: [lib('identifiers', 'declared-withheld', 'sentinel:WITHHELD')], compliant: true } }),
  f('C21', '4-component', 'Component Identifiers', 'OmniBOR', 'Only an OmniBOR artifact id', { mutate: (b) => { const c = comp(b, LIB); delete c.purl; c.omniborId = [`gitoid:blob:sha256:${sha('mbedtls-omnibor')}`]; }, expect: { fields: [lib('identifiers', 'asserted', 'omniborId')] } }),
  f('C22', '4-component', 'Component Identifiers', 'SWHID', 'Only a Software Heritage id', { mutate: (b) => { const c = comp(b, LIB); delete c.purl; c.swhid = [`swh:1:rel:${sha('mbedtls-swh').slice(0, 40)}`]; }, expect: { fields: [lib('identifiers', 'asserted', 'swhid')] } }),
  f('C23', '4-component', 'Component Identifiers', 'device property', 'A device identified by the CycloneDX property cdx:device:sku only (no hash: not compliant)', { mutate: (b) => { const m: any = MCU(); delete m.cpe; m.properties = [{ name: 'cdx:device:sku', value: 'ESP32-S3-WROOM-1-N8R8' }]; b.components.push(m); b.dependencies[0]!.dependsOn.push('mcu'); b.dependencies.push({ ref: 'mcu', dependsOn: [] }); }, expect: { fields: [lib('identifiers', 'asserted', 'cdx:device:sku', 'ESP32-S3'), lib('hashValue', 'missing', undefined, 'ESP32-S3')], compliant: false } }),
  f('C24', '4-component', 'Component Identifiers', 'missing', 'No identifier at all', { mutate: (b) => void delete comp(b, LIB).purl, expect: { fields: [lib('identifiers', 'missing')] } }),
  f('C25', '4-component', 'Component Identifiers', 'purl version mismatch', 'purl version 3.6.0, component version 3.6.2 (not compared)', { mutate: (b) => void (comp(b, LIB).purl = 'pkg:github/mbed-tls/mbedtls@3.6.0'), expect: { fields: [lib('identifiers', 'asserted')] } }),
  f('C26', '4-component', 'Component Hash', 'SHA-512', 'A SHA-512 digest', { mutate: (b) => void (comp(b, LIB).hashes = [{ alg: 'SHA-512', content: sha('mbedtls', 128) }]), expect: { fields: [lib('hashValue', 'asserted'), lib('hashAlgorithm', 'asserted')] } }),
  f('C27', '4-component', 'Component Hash', 'SHA3-256', 'A SHA3-256 digest', { mutate: (b) => void (comp(b, LIB).hashes = [{ alg: 'SHA3-256', content: sha('mbedtls-sha3') }]), expect: { fields: [lib('hashAlgorithm', 'asserted')] } }),
  f('C28', '4-component', 'Component Hash', 'MD5 only', 'Only an MD5 digest (algorithm not NIST-approved)', { mutate: (b) => void (comp(b, LIB).hashes = [{ alg: 'MD5', content: sha('mbedtls').slice(0, 32) }]), expect: { fields: [lib('hashValue', 'asserted'), lib('hashAlgorithm', 'invalid', 'not-approved')] } }),
  f('C29', '4-component', 'Component Hash', 'SHA-1 and SHA-256', 'A SHA-1 and a SHA-256 digest (one approved is enough)', { mutate: (b) => void comp(b, LIB).hashes.unshift({ alg: 'SHA-1', content: sha('mbedtls').slice(0, 40) }), expect: { fields: [lib('hashAlgorithm', 'asserted')] } }),
  f('C30', '4-component', 'Component Hash', 'BLAKE3 only', 'Only a BLAKE3 digest (valid CycloneDX, not NIST-approved)', { mutate: (b) => void (comp(b, LIB).hashes = [{ alg: 'BLAKE3', content: sha('mbedtls-b3') }]), expect: { fields: [lib('hashAlgorithm', 'invalid', 'not-approved')] } }),
  f('C31', '4-component', 'Component Hash', 'wrong length', 'SHA-256 with a 40-character digest', { mutate: (b) => void (comp(b, LIB).hashes = [{ alg: 'SHA-256', content: sha('mbedtls').slice(0, 40) }]), expect: { fields: [lib('hashValue', 'invalid')] } }),
  f('C32', '4-component', 'Component Hash', 'all zeros', 'SHA-256 made of zeros (placeholder)', { mutate: (b) => void (comp(b, LIB).hashes = [{ alg: 'SHA-256', content: '0'.repeat(64) }]), expect: { fields: [lib('hashValue', 'placeholder')] } }),
  f('C33', '4-component', 'Component Hash', 'not hexadecimal', 'Digest with non-hexadecimal characters', { mutate: (b) => void (comp(b, LIB).hashes = [{ alg: 'SHA-256', content: 'z'.repeat(64) }]), expect: { stoppedAt: 'standard', schemaValid: false } }),
  f('C34', '4-component', 'Component Hash', 'missing', 'No hashes', { mutate: (b) => void delete comp(b, LIB).hashes, expect: { fields: [lib('hashValue', 'missing'), lib('hashAlgorithm', 'missing')] } }),
  f('C35', '4-component', 'Component Hash', 'declared unknown', 'hashes: [] (the CycloneDX way to state that the hash is unknown)', { mutate: (b) => void (comp(b, LIB).hashes = []), expect: { fields: [lib('hashValue', 'declared-unknown', 'empty-list'), lib('hashAlgorithm', 'declared-unknown', 'empty-list')], compliant: true } }),
  f('C36', '4-component', 'Component License', 'SPDX id', 'licence id "Apache-2.0"', { mutate: (b) => void (comp(b, LIB).licenses = [{ license: { id: 'Apache-2.0' } }]), expect: { fields: [lib('license', 'asserted', 'spdx-id')] } }),
  f('C37', '4-component', 'Component License', 'name and URL', 'Custom licence name with a URL', { mutate: (b) => void (comp(b, LIB).licenses = [{ license: { name: 'Thermo Lab Licence', url: 'https://unisa.it/licenses/thermo-lab' } }]), expect: { fields: [lib('license', 'asserted', 'name+url')] } }),
  f('C38', '4-component', 'Component License', 'name only', 'Custom licence name without URL or text', { mutate: (b) => void (comp(b, LIB).licenses = [{ license: { name: 'Proprietary' } }]), expect: { fields: [lib('license', 'invalid', 'name-only')] } }),
  f('C39', '4-component', 'Component License', 'NOASSERTION', 'licence name "NOASSERTION"', { mutate: (b) => void (comp(b, LIB).licenses = [{ license: { name: 'NOASSERTION' } }]), expect: { fields: [lib('license', 'declared-unknown')] } }),
  f('C40', '4-component', 'Component License', 'invalid expression', 'Expression "Apache-2.0 OR OR MIT"', { mutate: (b) => void (comp(b, LIB).licenses = [{ expression: 'Apache-2.0 OR OR MIT' }]), expect: { fields: [lib('license', 'invalid')] } }),
  f('C41', '4-component', 'Component License', 'deprecated SPDX id', 'Deprecated id "GPL-2.0+" in an expression', { mutate: (b) => void (comp(b, LIB).licenses = [{ expression: 'Apache-2.0 OR GPL-2.0+' }]), expect: { fields: [lib('license', 'asserted')] } }),
  f('C42', '4-component', 'Component License', 'LicenseRef', 'Expression "LicenseRef-Thermo-Proprietary"', { mutate: (b) => void (comp(b, LIB).licenses = [{ expression: 'LicenseRef-Thermo-Proprietary' }]), expect: { fields: [lib('license', 'asserted')] } }),
  f('C43', '4-component', 'Component License', 'missing', 'No licences', { mutate: (b) => void delete comp(b, LIB).licenses, expect: { fields: [lib('license', 'missing')] } }),
  f('C44', '4-component', 'Component License', 'NONE', 'licence name "NONE" (declared not applicable)', { mutate: (b) => void (comp(b, LIB).licenses = [{ license: { name: 'NONE' } }]), expect: { fields: [lib('license', 'declared-not-applicable')] } }),
  f('C46', '4-component', 'Component Dependency', 'listed only as a dependency', 'mbedtls has no entry of its own but the firmware depends on it', { mutate: (b) => void (b.dependencies = b.dependencies.filter((d) => d.ref !== 'mbedtls')), expect: { fields: [lib('dependencies', 'asserted', 'depended-on')] } }),
  f('C50', '4-component', 'Component Dependency', 'in no relationship', 'mbedtls has no entry and nothing depends on it', { mutate: (b) => { b.dependencies = b.dependencies.filter((d) => d.ref !== 'mbedtls'); b.dependencies[0]!.dependsOn = b.dependencies[0]!.dependsOn.filter((r) => r !== 'mbedtls'); }, expect: { fields: [lib('dependencies', 'missing', 'not-in-graph')] } }),
  f('C47', '4-component', 'Component Dependency', 'no bom-ref', 'mbedtls has no bom-ref', { mutate: (b) => { delete comp(b, LIB)['bom-ref']; b.dependencies = b.dependencies.filter((d) => d.ref !== 'mbedtls'); b.dependencies[0]!.dependsOn = b.dependencies[0]!.dependsOn.filter((r) => r !== 'mbedtls'); }, expect: { fields: [lib('dependencies', 'missing', 'no-bom-ref')] } }),
  f('C48', '4-component', 'Component Dependency', 'incomplete composition', 'In no relationship, but compositions declare its dependencies incomplete', { mutate: (b) => { b.dependencies = b.dependencies.filter((d) => d.ref !== 'mbedtls'); b.dependencies[0]!.dependsOn = b.dependencies[0]!.dependsOn.filter((r) => r !== 'mbedtls'); (b as any).compositions = [{ aggregate: 'complete', assemblies: ['thermostat'] }, { aggregate: 'incomplete', dependencies: ['mbedtls'] }]; }, expect: { fields: [lib('dependencies', 'declared-unknown')] } }),
  f('C49', '4-component', 'Component Dependency', 'unreachable', 'mbedtls has its own dependencies entry but nothing depends on it (CISA asks only for the relationship)', { mutate: (b) => void (b.dependencies[0]!.dependsOn = b.dependencies[0]!.dependsOn.filter((r) => r !== 'mbedtls')), expect: { fields: [lib('dependencies', 'asserted')], compliant: true } }),

  // ---------------------------------------------------------------- 5 component types and structure
  f('T01', '5-types', 'Structure', 'no target', 'No metadata.component: the firmware is an ordinary component', { mutate: (b) => { const t = (b.metadata as any).component; delete (b.metadata as any).component; b.components.unshift(t); }, expect: { compliant: true } }),
  f('T02', '5-types', 'Structure', 'no components', 'Only metadata.component, empty components list', { mutate: (b) => { b.components = []; b.dependencies = [{ ref: 'fw', dependsOn: [] }]; }, expect: { compliant: true } }),
  f('T03', '5-types', 'Structure', 'nested components', 'Drivers nested inside the firmware component', { mutate: (b) => { const fw = comp(b, 'thermostat-firmware'); const drv = comp(b, 'BME280_SensorAPI'); b.components = b.components.filter((c: any) => c !== drv); fw.components = [drv]; }, expect: { compliant: true } }),
  f('T04', '5-types', 'Structure', 'duplicate component', 'The same library listed twice with different bom-refs', { mutate: (b) => { const c = clone(comp(b, LIB)); c['bom-ref'] = 'mbedtls-2'; b.components.push(c); b.dependencies.push({ ref: 'mbedtls-2', dependsOn: [] }); b.dependencies[0]!.dependsOn.push('mbedtls-2'); }, expect: { compliant: true } }),
  f('T05', '5-types', 'Structure', 'no compositions', 'No completeness declaration (not a CISA element)', { mutate: (b) => void delete (b as any).compositions, expect: { compliant: true } }),
  f('T06', '5-types', 'Type', 'type missing', 'A component without "type"', { mutate: (b) => void delete comp(b, LIB).type, expect: { stoppedAt: 'standard', schemaValid: false } }),
  f('T07', '5-types', 'Type', 'cryptographic-asset', 'A cryptographic asset (TLS cipher suite) as a component', {
    mutate: (b) => {
      b.components.push({ type: 'cryptographic-asset', 'bom-ref': 'aes', name: 'AES-128-GCM', version: '1', manufacturer: { name: 'NIST' }, purl: 'pkg:generic/aes-128-gcm@1', hashes: [{ alg: 'SHA-256', content: sha('aes') }], licenses: [{ license: { name: 'NOASSERTION' } }], cryptoProperties: { assetType: 'algorithm', algorithmProperties: { primitive: 'ae', mode: 'gcm' } } } as any);
      b.dependencies.push({ ref: 'aes', dependsOn: [] });
      b.dependencies.find((d) => d.ref === 'mbedtls')!.dependsOn.push('aes');
    },
    expect: { compliant: true },
  }),
  f('X01', '6-scenarios', 'Scenario', 'generator output', 'Typical generator output: suppliers instead of producers, no lifecycles, missing hashes and identifiers', {
    mutate: (b) => {
      delete (b.metadata as any).lifecycles;
      delete (b.metadata as any).authors;
      for (const c of [b.metadata.component, ...b.components] as any[]) {
        c.supplier = c.manufacturer;
        delete c.manufacturer;
      }
      delete (comp(b, 'FreeRTOS-Kernel') as any).hashes;
      delete (comp(b, 'home-temperature-2025') as any).hashes;
      delete (comp(b, 'home-temperature-2025') as any).purl;
    },
    expect: { fields: [doc('sbomAuthor', 'missing'), doc('generationContext', 'missing'), lib('producer', 'missing', 'supplier-only'), lib('hashValue', 'missing', undefined, 'FreeRTOS-Kernel'), lib('identifiers', 'missing', undefined, 'home-temperature-2025')], compliant: false },
  }),
  f('X02', '6-scenarios', 'Scenario', 'hardware only', 'A hardware-only BOM (board, MCU, sensor): hardware has no hash, so it is not compliant', {
    mutate: (b) => {
      (b.metadata as any).component = { type: 'device', 'bom-ref': 'board', name: 'thermostat-board', version: 'rev A', manufacturer: { name: 'Team Thermo' }, licenses: [{ license: { name: 'NOASSERTION' } }], properties: [{ name: 'cdx:device:sku', value: 'ST-BOARD-A' }] };
      b.components = [MCU(), { type: 'device', 'bom-ref': 'bme280', name: 'BME280', version: '1.0', manufacturer: { name: 'Bosch Sensortec' }, cpe: 'cpe:2.3:h:bosch:bme280:1.0:*:*:*:*:*:*:*', licenses: [{ license: { name: 'NOASSERTION' } }] }] as any;
      b.dependencies = [{ ref: 'board', dependsOn: ['mcu', 'bme280'] }, { ref: 'mcu', dependsOn: [] }, { ref: 'bme280', dependsOn: [] }];
      (b as any).compositions = [{ aggregate: 'complete', assemblies: ['board'] }];
    },
    expect: { fields: [lib('hashValue', 'missing', undefined, 'ESP32-S3'), lib('license', 'declared-unknown', undefined, 'ESP32-S3'), lib('identifiers', 'asserted', undefined, 'thermostat-board')], compliant: false },
  }),
  f('X06', '6-scenarios', 'Scenario', 'hardware, hashes unknown', 'The hardware-only BOM of X02 with hashes declared unknown (hashes: []) on every device: compliant, not complete', {
    mutate: (b) => {
      (b.metadata as any).component = { type: 'device', 'bom-ref': 'board', name: 'thermostat-board', version: 'rev A', manufacturer: { name: 'Team Thermo' }, licenses: [{ license: { name: 'NOASSERTION' } }], properties: [{ name: 'cdx:device:sku', value: 'ST-BOARD-A' }], hashes: [] };
      b.components = [{ ...MCU(), hashes: [] }, { type: 'device', 'bom-ref': 'bme280', name: 'BME280', version: '1.0', manufacturer: { name: 'Bosch Sensortec' }, cpe: 'cpe:2.3:h:bosch:bme280:1.0:*:*:*:*:*:*:*', licenses: [{ license: { name: 'NOASSERTION' } }], hashes: [] }] as any;
      b.dependencies = [{ ref: 'board', dependsOn: ['mcu', 'bme280'] }, { ref: 'mcu', dependsOn: [] }, { ref: 'bme280', dependsOn: [] }];
      (b as any).compositions = [{ aggregate: 'complete', assemblies: ['board'] }];
    },
    expect: { fields: [lib('hashValue', 'declared-unknown', 'empty-list', 'ESP32-S3'), lib('hashAlgorithm', 'declared-unknown', undefined, 'thermostat-board')], compliant: true },
  }),
  f('X03', '6-scenarios', 'Scenario', 'hardware licence NONE', 'An MCU whose licence is declared not applicable with NONE', {
    mutate: (b) => {
      const m: any = MCU();
      m.licenses = [{ license: { name: 'NONE' } }];
      b.components.push(m);
      b.dependencies[0]!.dependsOn.push('mcu');
      b.dependencies.push({ ref: 'mcu', dependsOn: [] });
    },
    expect: { fields: [lib('license', 'declared-not-applicable', undefined, 'ESP32-S3')], compliant: false },
  }),
  f('X04', '6-scenarios', 'Scenario', 'AI without identifiers', 'Model and dataset with no identifiers', {
    mutate: (b) => {
      delete (comp(b, 'setpoint-predictor') as any).purl;
      delete (comp(b, 'home-temperature-2025') as any).purl;
    },
    expect: { fields: [lib('identifiers', 'missing', undefined, 'setpoint-predictor'), lib('identifiers', 'missing', undefined, 'home-temperature-2025')], compliant: false },
  }),
  f('X05', '6-scenarios', 'Scenario', 'large BOM', 'Base frame plus 3,000 generated libraries (performance)', {
    mutate: (b) => {
      for (let i = 0; i < 3000; i++) {
        const name = `lib-${String(i).padStart(4, '0')}`;
        b.components.push({ type: 'library', 'bom-ref': name, name, version: `1.${i % 50}.${i % 7}`, manufacturer: { name: 'Example Org' }, purl: `pkg:npm/${name}@1.${i % 50}.${i % 7}`, hashes: [{ alg: 'SHA-256', content: sha(name) }], licenses: [{ license: { id: 'MIT' } }] } as any);
        b.dependencies.push({ ref: name, dependsOn: [] });
        b.dependencies[0]!.dependsOn.push(name);
      }
    },
    expect: { compliant: true },
  }),
];


// ------------------------------------------------------------------ helpers

export function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48);
}

/** File name and content of a frame. */
export function materialise(fr: Frame): { path: string; content: string | Buffer } {
  let content: string | Buffer;
  if (fr.raw !== undefined) content = fr.raw;
  else {
    const b = clone(BASE) as Bom;
    fr.mutate?.(b);
    if (fr.sign !== false && !('signature' in b)) signEd(b);
    fr.afterSign?.(b);
    content = JSON.stringify(b, null, 2) + '\n';
  }
  const ext = fr.id === 'F10' ? '.cdx.xml' : fr.id === 'F11' ? '.spdx.json' : '.cdx.json';
  return { path: `${fr.folder}/${fr.id}-${slug(fr.choice)}${ext}`, content };
}

function findField(r: CheckResult, e: FieldExp) {
  if (!r.document) return undefined;
  if (e.where === 'document') return r.document[e.element as keyof NonNullable<CheckResult['document']>];
  const c = r.components.find((x) => (x.name ?? '') === e.where);
  return c?.fields[e.element as keyof typeof c.fields];
}

export function expectedCompliant(e: Expect): boolean {
  return e.compliant ?? (!e.stoppedAt && (e.fields ?? []).every((x) => PASSING_STATES.has(x.state)));
}

/** Differences between a frame's expectation and bomcheck's result (empty when they agree). */
export function compare(fr: Frame, r: CheckResult): string[] {
  const e = fr.expect;
  const problems: string[] = [];
  if (r.stoppedAt !== e.stoppedAt) problems.push(`stopped at ${r.stoppedAt ?? 'none'}`);
  if (e.schemaValid !== undefined && r.schema.valid !== e.schemaValid) problems.push(`schema ${r.schema.valid}`);
  if (!e.stoppedAt && !r.schema.valid) problems.push('schema invalid');
  for (const fe of e.fields ?? []) {
    const got = findField(r, fe);
    if (!got) problems.push(`${fe.element}@${fe.where}: not found`);
    else {
      if (got.state !== fe.state) problems.push(`${fe.element}@${fe.where}: ${got.state}`);
      if (fe.form && got.form !== fe.form) problems.push(`${fe.element}@${fe.where} form ${got.form}`);
    }
  }
  const codes = new Set(r.diagnostics.map((d) => d.code));
  for (const d of e.diagnostics ?? []) if (!codes.has(d)) problems.push(`no diagnostic ${d}`);
  if (r.compliant !== expectedCompliant(e)) problems.push(`compliant ${r.compliant}`);
  return problems;
}

/** Fixed clock for the examples (the "future timestamp" frame depends on it). */
export const EXAMPLES_NOW = new Date('2026-12-11T12:00:00Z');
