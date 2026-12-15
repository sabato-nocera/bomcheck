# bomcheck rules (`cisa2026-cdx1.7-r8`)

bomcheck reads only what CycloneDX 1.7 defines, plus the explicit-unknown values `NOASSERTION`, `UNKNOWN` and `NONE` used across SBOM tools (from SPDX). It adds one convention of its own, `WITHHELD`, because CycloneDX has no way to say that information is known but withheld, which CISA asks authors to state (see *Withheld information* below). It judges everything against the CISA 2026 text.

bomcheck checks one file in three stages and stops at the first one that fails:

1. **JSON**: the file must be a JSON object. A UTF-8 byte order mark at the start is ignored.
2. **CycloneDX 1.7**: the file must meet all of these:
   - It is valid against the official CycloneDX **1.7** JSON schema. The schema is pinned to commit `52dc6af` of `CycloneDX/specification` and verified by checksum. String formats follow their RFCs: `date-time` is RFC 3339 (no offsets without a colon, no time-zone suffixes), `iri-reference` is RFC 3987, `uri` is RFC 3986, and `idn-email` is RFC 6531.
   - `specVersion` is `"1.7"`.
   - It follows two rules of the standard that the schema cannot express: every `bom-ref` is unique, every `dependencies[].ref` and `dependsOn` entry points to an existing `bom-ref`, and each `bom-ref` has at most one entry in `dependencies` (two entries for the same component make the dependency relationship depend on their order, so the author is asked to merge them).
3. **CISA 2026 data fields**: the 17 data fields of the *2026 Minimum Elements for a Software Bill of Materials* ([PDF](https://www.ic3.gov/CSA/2026/260729.pdf)). The component-level fields are checked for every component, including `metadata.component` (the product the BOM describes) and nested components. Then the two scores (0 to 100) and the "Compliant" badge are computed. Stage 3 reports field states only: nothing outside the 17 elements is reported.

A file that fails stage 1 or 2 gets no data-field results and no scores. Its result explains the problem in plain words:

- **Stage 1**: empty files, CycloneDX XML, other XML or HTML, UTF-16 text, PDFs, ZIP archives and images are recognised and named. For a JSON syntax error, bomcheck's own scanner (`packages/checker/src/jsonscan.ts`, which agrees with `JSON.parse` on 30,000 fuzzed files) gives the line, the column, the line itself with a marker, and the likely cause: a trailing comma, a missing comma or colon, a comment, single quotes, an unquoted name, `NaN`, `True`, a leading zero, a line break inside a string, an unclosed string, a cut-off file, or text after the end.
- **Stage 2**: the schema errors with line numbers, plus explanations for an SPDX document, a missing `specVersion`, a `specVersion` written as a number, older CycloneDX versions, and lifecycle entries in the wrong form (a value that is not a CycloneDX phase in `phase`, both `phase` and `name`, or a `description` next to `phase`); the lifecycle explanation repeats the author's value, so that `WITHHELD` or a custom phase name is not turned into NOASSERTION.

There are no online lookups. Every check uses only the file itself.

For each element, the page shows a "Why and how" panel: the CISA definition and the relevant sentences quoted verbatim with their page, what bomcheck accepts, where the value goes in CycloneDX 1.7 JSON, a small example, and links to the CycloneDX documentation. The text lives in `packages/checker/src/guide.ts`.

## Field states

Every field of every component (and of the document) gets exactly one of eight states:

| State | Meaning | Counts for compliance | Counts for completeness |
|---|---|---|---|
| asserted | a usable value is given | yes | yes |
| declared unknown | explicitly declared unknown with `NOASSERTION` or `UNKNOWN` as the value; for hashes, an empty `hashes` list; for dependencies, an incomplete or unknown `compositions` aggregate | yes | no |
| declared withheld | known but purposefully withheld, written `WITHHELD` (bomcheck convention, see below) | yes | no |
| declared not applicable | explicitly declared not applicable with `NONE` as the value | no | no |
| placeholder | a filler value such as `TBD`, `N/A`, `unknown-version`, `latest`, an all-zero digest | no | no |
| invalid | present but wrong (bad PURL/CPE, bad SPDX expression, non-NIST hash algorithm, bad timestamp, `versionRange` instead of `version`) | no | no |
| empty | the key is present with an empty value | no | no |
| missing | not given at all | no | no |

CISA 2026 asks authors to state when information is **unknown**, for every data field (p. 13: "If information required for any of the data fields is not provided, the SBOM author should explicitly state whether the information is unknown…"). It does not offer "not applicable", so `declared not applicable` does not pass. For example, a hardware part with no licence should declare it unknown (licence name `NOASSERTION`) rather than not applicable.

How to declare a value unknown in CycloneDX 1.7:

| Element | How |
|---|---|
| Author, Tool name/version, Producer, Name, Version, Identifiers, Licence, Generation context (custom lifecycle name) | `NOASSERTION` (or `UNKNOWN`) as the value of the normal field |
| Hash value and algorithm | an empty list, `"hashes": []`. CycloneDX accepts only hexadecimal digests, so `NOASSERTION` cannot be written there; the explicit empty list is the only way to state it in the format. A component without a `hashes` key at all is *missing*. |
| Dependency relationship | a `compositions` entry whose aggregate is not `complete` (e.g. `unknown`) listing the component under `dependencies` |
| Timestamp, SBOM version, data format name/version, signature | cannot be unknown: the SBOM author produces them |

Elsewhere, an empty list stays *empty* (fails).

**Withheld information.** CISA asks authors to "separate information that is known but purposefully withheld from that which is unknown", and notes that "organizations may consider an SBOM incomplete if the SBOM author withholds essential component data" (p. 13–14). CycloneDX has no standard value for this, so bomcheck adopts one convention: the text `WITHHELD` (any letter case), wherever `NOASSERTION` is accepted. It gives the state *declared withheld*, which counts for CISA compliance but not for information completeness, exactly like *declared unknown*, and is counted and shown separately so that readers can judge it. It is not available for hashes or dependencies. `NOASSERTION` remains the standard way to say that a value is not provided.

Each result also records the **form** in which a value was given (for example `purl`, `cpe`, `cdx:device:sku`, `spdx-id`, `expression`, `name+url`, `sentinel:NOASSERTION`, `supplier-only`). This allows analyses of *how* students fill each field, not only *whether* they do.

## Document level (`metadata`)

| CISA element | Read from |
|---|---|
| SBOM Author | `metadata.authors[].name`, or `metadata.manufacturer.name`. Tools alone or a supplier alone do not count. |
| SBOM Author Signature | the top-level JSF `signature` of the BOM, verified (see below). Signatures on single components do not count. |
| SBOM Data Format Name / Version | `bomFormat` = `CycloneDX`; `specVersion` = `1.7` |
| SBOM Generation Context | `metadata.lifecycles[].phase`, or a custom lifecycle `name` |
| SBOM Timestamp | `metadata.timestamp`, RFC 3339 with a time zone. A time more than 10 minutes in the future is invalid. |
| SBOM Tool Name / Version | `metadata.tools.components[]` / `services[]` (or the legacy array): `name` and `version` |
| SBOM Version | `version` (integer ≥ 1) together with `serialNumber` (`urn:uuid:…`); either one alone also passes, as CISA allows a serial number to identify the SBOM |

## Component level (every component)

| CISA element | Read from |
|---|---|
| Component Producer | `manufacturer.name`, or `authors[].name`, or the deprecated `author`. `supplier` alone does **not** count: CycloneDX defines the supplier as the entity that supplied the component, possibly a distributor, while CISA defines the producer as the entity that created it. |
| Component Name | `name` |
| Component Version | `version` (`versionRange` is invalid; `latest` and similar are placeholders) |
| Component Identifiers | any of `purl`, `cpe` (2.2 or 2.3), `swid`, `omniborId`, `swhid`, a commit hash (40 or 64 hex digits) in `pedigree.commits[].uid` (CISA lists commit hashes), the CycloneDX device properties `cdx:device:sku`, `cdx:device:serialNumber`, `cdx:device:gs1:*` (from the official CycloneDX property taxonomy). The syntax of each PURL, CPE, OmniBOR id and SWHID is checked. `NOASSERTION`, `UNKNOWN` or `WITHHELD` in any of these fields, including a SWID `tagId`, declares the identifier unknown or withheld. CISA also mentions UUIDs and organization-specific identifiers; CycloneDX has no field for them, so they cannot be recognised without a convention of bomcheck's own. |
| Component Hash Value / Algorithm | `hashes[]`: the digest must be hexadecimal with the right length for its algorithm and not a fabricated pattern. The algorithm must be NIST-approved (SHA-256/384/512, SHA3-256/384/512). One approved hash is enough. |
| Component License | `licenses[]`: an SPDX `expression`, an SPDX `id`, or a `name` with a `url` or `text`. A bare `name` is invalid unless it is an SPDX id. `NOASSERTION` means declared unknown; `NONE` means not applicable. |
| Component Dependency Relationship | CISA defines this element as the relationship between two components. It passes when the component's `bom-ref` has an entry in `dependencies[]` (an empty `dependsOn` states "no dependencies") or appears in another component's `dependsOn`. A component with no entry that is covered by an incomplete `compositions[].dependencies` aggregate counts as declared unknown. A component with no `bom-ref`, or in no relationship at all, is missing. |

Component categories: `device` is **hardware**; `machine-learning-model` and `data` are **AI**; every other type is **software**. The raw CycloneDX type is kept as well.

## SBOM Author Signature

CISA 2026 defines the element as "a digital signature attributable to the SBOM author" that gives "assurance that the claimed signatory signed the information and that the information was not modified after signature generation", using an algorithm approved by NIST DSS, ISO/IEC 14888-4 or ENISA. bomcheck checks:

1. A `signature` object at the top level: a single JSF signature, `signers` (multiple signatures) or `chain` (a signature chain). An empty one is *empty*; none is *missing*.
2. Every signature uses an approved algorithm. Of the JSF algorithms, NIST FIPS 186-5 approves `RS256/384/512`, `PS256/384/512`, `ES256/384/512`, `Ed25519` and `Ed448`. `HS256/384/512` are message authentication codes (shared secret), not digital signatures. Proprietary algorithms (URIs) are not approved.
3. Every signature carries its `publicKey` (JWK) or `certificatePath` (X.509, first certificate used). A `keyId` alone cannot be verified by anyone reading the BOM, so the signature is *invalid* (form `jsf:not-verifiable`). The certificate chain itself is not validated.
4. RSA keys have at least 2048 bits; an EC key's curve matches its algorithm.
5. Every signature verifies: the BOM is canonicalized with JCS (RFC 8785), with the signature's `value` (and, for `signers`, the other signers) removed and JSF `excludes` applied, and checked with Web Crypto. Any change after signing makes it *invalid*.

The result records each signer's algorithm, key fingerprint (SHA-256 of the RFC 7638 JWK thumbprint input) and certificate subject. bomcheck does not compare the signer with the SBOM Author: a key says nothing about a person's identity.

The page signs every submitted BOM itself (ES256, public key embedded), with a key pair created for that check only: the private key exists in the browser's memory during the check and is never stored. The signed copy is stored with the submission and verifies anywhere; the group ID of the submission, not the key, ties it to the group. Signing follows these rules:

1. The selected file is checked as it is first. It is signed only if it passes stages 1 and 2; otherwise the result is that of the selected file and the page says why it was not signed.
2. Signing rewrites the file (indented JSON, signature at the end) and replaces any earlier signature, valid or not.
3. If rewriting would change a value (a key written twice in one object, of which only the last survives, or a number that cannot be stored exactly), the file is not signed, and the page lists the lines to fix.
4. The signed file is checked, but every line number in the result refers to the selected file.
5. Signing and checking run in a Web Worker, so large files do not freeze the page.

The verifier is tested against the JSF reference test vectors (`packages/checker/test/fixtures/jsf`) and the JCS ones (`fixtures/jcs`), and a browser-made signature was verified independently with Python's `rfc8785` and `cryptography`.

## Scores and badge

- **CISA compliance**: for each of the 17 elements, the share of items (components, or the document) in a passing state (asserted, declared unknown or declared withheld). The score is the mean of these shares × 100.
- **Information completeness**: the same, but only *asserted* counts.
- **Compliant**: shown only when the file passes stages 1 and 2, lists at least one component, and every element passes for every item.
- Scores are rounded down to one decimal, so 100 means that nothing is missing.

All 17 elements count, the signature included.

## Differences from other tools

Compared with `sbom-tools validate --standard cisa-2026`:

- bomcheck accepts the CycloneDX device identifiers (`cdx:device:*`). sbom-tools does not read them.
- bomcheck does not accept `supplier` as Component Producer. sbom-tools does.
- bomcheck fails a component whose only hashes use a non-NIST algorithm (MD5, SHA-1). sbom-tools only warns.
- bomcheck requires CycloneDX 1.7.
- bomcheck verifies the signature cryptographically and requires an approved algorithm and an embedded key.

## Changing the rules

Change the checker in `packages/checker`, add a test, and bump `RULES_VERSION` in `packages/checker/src/meta.ts`. Every result and every stored submission records the rules version it was computed with.
