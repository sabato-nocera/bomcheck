# bomcheck example BOMs

This folder contains 122 example files for trying bomcheck. They were built by **category partition** (Ostrand & Balcer, 1988). The parameters are a BOM's properties under the **CycloneDX 1.7** standard and the **CISA 2026 Minimum Elements** data fields. Each property is split into choices: the normal case, edge cases and errors.

`catalog.csv` (also `catalog.json`) lists every file with its expected outcome and the outcome bomcheck actually produced. The `matches` column says whether the two agree.

For nine short worked examples, start with the answer key in the sibling quick-assessment directory.

## How bomcheck checks a file

bomcheck works in three stages and stops at the first one that fails:

1. **JSON**: the file must be a JSON object.
2. **CycloneDX 1.7**: the file must be valid against the official JSON schema and have `specVersion` "1.7". Every `bom-ref` must be unique, and every dependency reference must point to an existing `bom-ref`.
3. **CISA 2026 data fields**: SBOM Metadata and Component Data are assessed for the target and enumerated subcomponents. Counts show the individual field states.

If a file fails stage 1 or 2, the data fields are not checked.

## Specification

Each category lists its choices. Choice marks:
- **(normal)**: part of the reference frame R00.
- **[error]**: makes bomcheck stop at stage 1 or 2. Tested once, never combined with other choices.
- **[single]**: tested once, in a frame of its own.

All other choices are tested by changing exactly one choice of R00.

### 1. File and JSON (stage 1)

| Category | Choices |
|---|---|
| Parsing | valid JSON object (normal) · empty file [error] · truncated [error] · trailing comma [error] · comments [error] · single quotes [error] · NaN literal [error] · top-level array [error] · UTF-8 byte order mark [single] · duplicate keys [single] |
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
| SBOM Author | `metadata.authors` (normal) · `metadata.manufacturer` · tools only · supplier only · placeholder · empty · declared unknown (marker) |
| SBOM Author Signature | absent in the base example · JSF signature present [single] |
| SBOM Generation Context | phase "build" (normal) · "pre-build" · custom lifecycle · missing · empty list |
| SBOM Timestamp | UTC (normal) · with offset · in the future · missing · no time zone [error] · date only [error] |
| SBOM Tool Name / Version | tool component with name and version (normal) · no version · version NOASSERTION · legacy tools array · tool as a service · placeholder name · no tools |
| SBOM Version | version + serialNumber (normal) · version only · serialNumber only · neither · version 0 [error] |

### 4. Component data fields (stage 3; changed on the library `mbedtls` unless stated)

| CISA element | Choices |
|---|---|
| Component Producer | `manufacturer` (normal) · `authors` · deprecated `author` · supplier only · missing · placeholder · NOASSERTION · withheld (marker) |
| Component Name | present (normal) · empty |
| Component Version | semantic version (normal) · non-semantic (hardware revision) · missing · empty · placeholder · NOASSERTION · only a versionRange · withheld (marker) |
| Component Identifiers | PURL (normal) · invalid PURL · CPE 2.3 · CPE 2.2 · malformed CPE · SWID · OmniBOR · SWHID · device property `cdx:device:sku` · missing · PURL/version mismatch (note only) |
| Component Hash | SHA-256 (normal) · SHA-512 · SHA3-256 · MD5 only · SHA-1 + SHA-256 · BLAKE3 only · wrong length · all zeros · not hexadecimal [error] · missing · declared unknown (marker) |
| Component License | SPDX expression (normal) · SPDX id · name + URL · name only · NOASSERTION · invalid expression · deprecated SPDX id (note only) · LicenseRef · missing · declared not applicable · declared unknown |
| Component Dependency Relationship | entry in `dependencies` (normal) · listed only in another component's `dependsOn` · in no relationship · no bom-ref · declared incomplete in `compositions` · unreachable from the product (note only) |

### 5. Component types and structure

| Category | Choices |
|---|---|
| Structure | product in `metadata.component` with components (normal) · no `metadata.component` · empty components list · nested components · duplicate component · no `compositions` |
| Type | firmware, operating system, library, driver, device, ML model, dataset (normal) · type missing [error] · cryptographic asset · CPE part not matching the type (note only) |

### 6. Scenarios

These frames combine several choices, the way student projects tend to:

- **X01**: typical generator output, with suppliers instead of producers, no lifecycle, and missing hashes and identifiers.
- **X02**: a hardware-only BOM whose hashes and licences are declared unknown.
- **X03**: the same hardware with licences declared not applicable.
- **X04**: an AI model and a dataset without identifiers.
- **X05**: a large BOM with 3,000 extra libraries, to test performance.

## Reference frames

- **R00** is the base: a smart thermostat with firmware, FreeRTOS, mbedtls, a sensor driver, an ESP32-S3, an ML model and a dataset. The signature is missing. Device hashes and licences include explicit declarations of unknown information.
- **R01** is software only, with SBOM Author Signature missing and the remaining field observations asserted.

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
