# bomcheck rules (`cisa2026-cdx1.7-r4`)

bomcheck checks one file in three stages and stops at the first one that fails:

1. **JSON**: the file must be a JSON object. A UTF-8 byte order mark at the start is ignored.
2. **CycloneDX 1.7**: the file must meet all of these:
   - It is valid against the official CycloneDX **1.7** JSON schema. The schema is pinned to commit `52dc6af` of `CycloneDX/specification` and verified by checksum. String formats follow their RFCs: `date-time` is RFC 3339 (no offsets without a colon, no time-zone suffixes), `iri-reference` is RFC 3987, `uri` is RFC 3986, and `idn-email` is RFC 6531.
   - `specVersion` is `"1.7"`.
   - It follows two rules of the standard that the schema cannot express: every `bom-ref` is unique, and each dependency `ref`, `dependsOn` or `provides` reference resolves to a component or service. This includes components and services in tooling and other schema-defined positions. Other addressable objects, such as contacts, participate in uniqueness checks.
3. **CISA 2026 data fields**: the 17 data fields of the *2026 Minimum Elements for a Software Bill of Materials*. The component-level fields are checked for every component, including `metadata.component` (the product the BOM describes) and nested components. The report records individual findings and counts each field state.

A file that fails stage 1 or 2 gets no data-field results. Its result lists the JSON error, or the schema errors and standard violations, with line numbers.

There are no online lookups. Optional local trust and companion files can supply additional evidence.

## Explicitly Identifying Unknown Information

Each field observation records a state. An asserted value, an explicit declaration that information is unknown to the SBOM author, and a declaration that the SBOM author is withholding information are counted separately. Empty values, missing fields, placeholders, invalid values and declarations of non-applicability are also distinct. A field declared unknown or withheld requires evidence in the file. An unexplained omission remains missing. The disclosure counts describe observations for this document and its component inventory.

An embedded signature can additionally have the state `present` while verification or author attribution is open. If the bytes fail a supported verification check, the field is invalid. If verification and attribution both succeed, it is asserted.

Each result also records the **form** in which a value was given (for example `purl`, `cpe`, `cdx:device:sku`, `spdx-id`, `expression`, `name+url`, `sentinel:NOASSERTION`, `marker:unknown`, `supplier-only`). This allows analyses of *how* students fill each field, not only *whether* they do.

## Markers

CycloneDX has no standard way to say "unknown" for some fields (hashes, licences, identifiers). bomcheck therefore reads these component or document `properties`:

```json
{ "name": "bomcheck:unknown",        "value": "hashes: no executable artifact for a sensor" }
{ "name": "bomcheck:withheld",       "value": "version: under NDA" }
{ "name": "bomcheck:not-applicable", "value": "licenses" }
```

The value lists one or more field names, separated by commas or semicolons, optionally followed by `: reason`. Field names may be CycloneDX names (`hashes`, `licenses`, `purl`, `dependencies`, …) or CISA element names (`Component Hash Value`). For the document level, put the marker in `metadata.properties`. A marker never overrides a real value: if a value is given, the value is judged. Misspelled markers (`bomcheck:unknwon`) and unknown field names are reported.

## SBOM Metadata

| CISA element | Read from |
|---|---|
| SBOM Author | `metadata.authors[].name`, or `metadata.manufacturer.name`. Tools alone or a supplier alone do not count. |
| SBOM Author Signature | top-level JSF `signature`. See verification and attribution below. |
| SBOM Data Format Name / Version | `bomFormat` = `CycloneDX`; `specVersion` = `1.7` |
| SBOM Generation Context | `metadata.lifecycles[].phase`, or a custom lifecycle `name` |
| SBOM Timestamp | `metadata.timestamp`, RFC 3339 with a time zone. A time more than 10 minutes in the future is invalid. |
| SBOM Tool Name / Version | `metadata.tools.components[]` / `services[]` (or the legacy array): `name` and `version` |
| SBOM Version | `version` (integer ≥ 1) together with `serialNumber` (`urn:uuid:…`); either one alone also passes, as CISA allows a serial number to identify the SBOM |

## Component Data

| CISA element | Read from |
|---|---|
| Component Producer | `manufacturer.name`, or `authors[].name`, or the deprecated `author`. `supplier` alone does **not** count: CycloneDX defines the supplier as the entity that supplied the component, possibly a distributor, while CISA defines the producer as the entity that created it. |
| Component Name | `name` |
| Component Version | `version` (`versionRange` is invalid; `latest` and similar are placeholders) |
| Component Identifiers | any of `purl`, `cpe` (2.2 or 2.3), `swid`, `omniborId`, `swhid`, the CycloneDX device properties `cdx:device:sku`, `cdx:device:serialNumber`, `cdx:device:gs1:*`, or `bomcheck:part-number`. Each one is checked for syntax. |
| Component Hash Value / Algorithm | `hashes[]`: the digest must be hexadecimal with the right length for its algorithm and not a fabricated pattern. The algorithm must be NIST-approved (SHA-256/384/512, SHA3-256/384/512). One approved hash is enough. |
| Component License | `licenses[]`: an SPDX `expression`, an SPDX `id`, or a `name` with a `url` or `text`. A bare `name` is invalid unless it is an SPDX id. `NOASSERTION` means declared unknown. Deprecated SPDX ids are noted. |
| Component Dependency Relationship | CISA defines this element as the relationship between two components. An outgoing `dependsOn` records operational dependencies. An empty list or a bare graph entry declares none. A `provides`-only entry leaves operational dependencies unstated. An incoming `dependsOn` establishes a relationship while the component’s own dependencies may remain unstated. A component with no entry that is covered by an incomplete `compositions[].dependencies` aggregate counts as declared unknown. A component with no `bom-ref`, or in no relationship at all, is missing. |

Component categories: `device` is **hardware**; `machine-learning-model` and `data` are **AI**; every other type is **software**. The raw CycloneDX type is kept as well.

## Other findings

These are reported without changing any field state:

- components unreachable from `metadata.component`
- repeated components
- a missing `metadata.component`
- missing completeness declarations (`compositions`)
- PURL versions that disagree with `version`
- CPE parts that disagree with the component type
- reserved domains such as `example.com` used in contacts

## Verification and attribution

The browser uses Web Crypto to verify a single JSF ES256 signature with a P-256 public key. It removes only the signature value, applies RFC 8785 JSON canonicalization to the signed object, and checks the raw ECDSA value. Duplicate JSON property names and invalid Unicode preclude verification. Signature chains, multiple signatures, certificate paths, exclusions, extensions and other algorithms are reported as present with verification unperformed. Missing Web Crypto or a required key also leaves verification open.

An embedded key can establish signature validity. Attribution additionally requires the recipient to select an independently trusted public key and author name. Coordinates must match the key used in verification and the name must match a declared SBOM author or BOM creator. A key identifier alone cannot establish that association. The demo trust file illustrates the input format.

## Target and referenced SBOMs

The target is taken from `metadata.component`. If it is absent, the assessment flags an unidentified target and still reports the listed subcomponents. A component or service used to generate the BOM can serve as a valid graph endpoint without becoming part of the product inventory.

An external reference of type `bom` is listed with its source location. The reviewer can supply a direct companion document. For a CycloneDX BOM-Link the serial number and version must match exactly. A fragment must identify an existing bom-ref. Matching files receive their own field counts, target, signature and attribution. Duplicate candidate documents, unmatched versions, missing fragments, web URLs without local identity evidence and unsupplied files remain unassessed. The checker performs no remote retrieval or recursive traversal of linked SBOMs.

## Reading the result

The 17 Data Fields retain their Appendix A names. Counts describe the submitted files and supplied evidence. Signature trust, unknown information and unresolved scope remain visible individually. The assessment does not evaluate the full set of Practices and Processes.

## Differences from other tools

Compared with `sbom-tools validate --standard cisa-2026`:

- bomcheck accepts device identifiers (`cdx:device:*`, `bomcheck:part-number`) and `bomcheck:*` markers. sbom-tools does not know them.
- bomcheck does not accept `supplier` as Component Producer. sbom-tools does.
- bomcheck fails a component whose only hashes use a non-NIST algorithm (MD5, SHA-1). sbom-tools only warns.
- bomcheck requires CycloneDX 1.7.

## Changing the rules

Change the checker in `packages/checker`, add a test, and bump `RULES_VERSION` in `packages/checker/src/meta.ts`. Every result and every log entry records the rules version it was computed with.
