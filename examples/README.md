# bomcheck example BOMs

This folder contains 130 example files for trying bomcheck. They were built by **category partition** (Ostrand & Balcer, 1988). The parameters are a BOM's properties under the **CycloneDX 1.7** standard and the **CISA 2026 Minimum Elements** data fields. Each property is split into choices: the normal case, edge cases and errors.

`catalog.csv` (also `catalog.json`) lists every file with its expected outcome and the outcome bomcheck actually produced. The `matches` column says whether the two agree.

## How bomcheck checks a file

bomcheck works in three stages and stops at the first one that fails:

1. **JSON**: the file must be a JSON object.
2. **CycloneDX 1.7**: the file must be valid against the official JSON schema and have `specVersion` "1.7". Every `bom-ref` must be unique, and every dependency reference must point to an existing `bom-ref`.
3. **CISA 2026 data fields**: the document and every component are checked, and both scores and the badge are computed.

If a file fails stage 1 or 2, the data fields are not checked and there are no scores.

## Specification

Each category lists its choices. Choice marks:
- **(normal)**: part of the reference frame R00.
- **[error]**: makes bomcheck stop at stage 1 or 2. Tested once, never combined with other choices.
- **[single]**: tested once, in a frame of its own.

All other choices are tested by changing exactly one choice of R00.

### 1. File and JSON (stage 1)

| Category | Choices |
|---|---|
| Parsing | valid JSON object (normal) · UTF-16 [error] (F19) · image renamed to .json [error] (F20) · empty file [error] · truncated [error] · trailing comma [error] · comments [error] · single quotes [error] · NaN literal [error] · top-level array [error] · UTF-8 byte order mark [single] · duplicate keys [single] |
| Format | CycloneDX JSON (normal) · CycloneDX XML [error] · SPDX JSON [error] · bomFormat in lower case [error] · bomFormat missing [error] |
| Spec version | "1.7" (normal) · "1.6" [error] · "1.5" [error] · missing [error] · the number 1.7 [error] · "1.7.0" [error] |

### 2. CycloneDX 1.7 schema and standard rules (stage 2)

| Category | Choices |
|---|---|
| Schema | conforms (normal) · unknown property [error] · invalid enum value [error] · wrong type [error] · pattern violated [error] · required property missing [error] · oneOf violated [error] · format violated (e-mail, date-time offset, IRI) [error] · conditional rule violated [error] |
| Graph | unique bom-refs and resolved references (normal) · duplicate bom-ref [error] · dangling dependency reference [error] |

### 3. Document data fields (stage 3)

| CISA element | Choices |
|---|---|
| SBOM Author | `metadata.authors` (normal) · `metadata.manufacturer` · tools only · supplier only · placeholder · empty · NOASSERTION |
| SBOM Author Signature | Ed25519 signature with embedded public key (normal) · absent (D07) · keyId only, not verifiable (G01) · HMAC HS256 (G02) · modified after signing (G03) · wrong public key (G04) · two signers (G05) · signature chain (G06) · unapproved algorithm (G07) · no value [error] (G08) |
| SBOM Generation Context | phase "build" (normal) · "pre-build" · custom lifecycle · missing · empty list |
| SBOM Timestamp | UTC (normal) · with offset · in the future · missing · no time zone [error] · date only [error] |
| SBOM Tool Name / Version | tool component with name and version (normal) · no version · version NOASSERTION · legacy tools array · tool as a service · placeholder name · no tools |
| SBOM Version | version + serialNumber (normal) · version only · serialNumber only · neither · version 0 [error] |

### 4. Component data fields (stage 3; changed on the library `mbedtls` unless stated)

| CISA element | Choices |
|---|---|
| Component Producer | `manufacturer` (normal) · `authors` · deprecated `author` · supplier only · missing · placeholder · NOASSERTION · WITHHELD (C07, bomcheck convention) |
| Component Name | present (normal) · empty |
| Component Version | semantic version (normal) · non-semantic · missing · empty · placeholder · NOASSERTION · only a versionRange |
| Component Identifiers | PURL (normal) · invalid PURL · CPE 2.3 · CPE 2.2 · malformed CPE · SWID · OmniBOR · SWHID · device property `cdx:device:sku` · missing · PURL version different from the component version (not checked) |
| Component Hash | SHA-256 (normal) · declared unknown with `hashes: []` (C35) · SHA-512 · SHA3-256 · MD5 only · SHA-1 + SHA-256 · BLAKE3 only · wrong length · all zeros · not hexadecimal [error] · missing |
| Component License | SPDX expression (normal) · SPDX id · name + URL · name only · NOASSERTION · NONE · invalid expression · deprecated SPDX id · LicenseRef · missing |
| Component Dependency Relationship | entry in `dependencies` (normal) · listed only in another component's `dependsOn` · in no relationship · no bom-ref · declared incomplete in `compositions` · nothing depends on it, but it has its own entry |

### 5. Component types and structure

| Category | Choices |
|---|---|
| Structure | product in `metadata.component` with components (normal) · no `metadata.component` · empty components list · nested components · duplicate component · no `compositions` |
| Type | firmware, operating system, library, driver, ML model, dataset (normal) · device (in C23 and the scenarios) · type missing [error] · cryptographic asset |

### 6. Scenarios

These frames combine several choices, the way student projects tend to:

- **X01**: typical generator output, with suppliers instead of producers, no lifecycle, and missing hashes and identifiers.
- **X02**: a hardware-only BOM. Hardware has no hash, and CycloneDX cannot declare a hash unknown, so it is not compliant.
- **X03**: a microcontroller whose licence is declared not applicable with `NONE`.
- **X04**: an AI model and a dataset without identifiers.
- **X05**: a large BOM with 3,000 extra libraries, to test performance.
- **X06**: the hardware-only BOM of X02 with every hash declared unknown (`hashes: []`): compliant, but not complete.

## Reference frames

- **R00** is the base: the firmware of a smart thermostat, with FreeRTOS, mbedtls, a sensor driver, an ML model and a dataset. Every CISA field is asserted, and the BOM is signed (JSF, Ed25519, public key embedded).

Every example is signed the same way after its change, unless the frame is about the signature. The signing keys are derived from fixed text in `frames.ts` and exist only for the examples; Ed25519 signatures are deterministic, so the files are reproducible. A file edited by hand no longer verifies: tick "Sign this BOM" on the page to sign it again.
- **R01** declares some values unknown with `NOASSERTION`, so it is compliant but not 100% complete.

## Files

Files are grouped in folders by section:

| Folder | Section |
|---|---|
| `0-reference` | reference frames |
| `1-file` | file and JSON |
| `2-schema` | schema and standard rules |
| `3-document` | document data fields |
| `4-component` | component data fields |
| `5-types` | component types and structure |
| `6-scenarios` | scenarios |

Each file name starts with the frame id. Expected outcomes were written before running bomcheck, and `catalog.csv` records both.

The expected "future" timestamp (D15, year 2031) assumes the check runs before 2031.
