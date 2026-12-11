# bomcheck rules (`cisa2026-cdx1.7-r1`)

bomcheck checks one CycloneDX JSON file in three steps:

1. **Schema**: the file is validated against the official CycloneDX **1.7** JSON schema, pinned to commit `52dc6af` of `CycloneDX/specification` and verified by checksum. Any other `specVersion` fails.
2. **CISA 2026 data fields**: the 17 data fields of the *2026 Minimum Elements for a Software Bill of Materials*. The component-level fields are checked for every component, including `metadata.component` (the product the BOM describes) and nested components.
3. **Scores**: two scores from 0 to 100, plus a "Compliant" badge.

There are no online lookups. Every check uses only the file itself.

## Field states

Every field of every component (and of the document) gets exactly one state:

| State | Meaning | Counts for compliance | Counts for completeness |
|---|---|---|---|
| asserted | a usable value is given | yes | yes |
| declared unknown | explicitly declared unknown (`NOASSERTION`, `UNKNOWN`, a `bomcheck:unknown` marker, or an incomplete `compositions` aggregate) | yes | no |
| declared withheld | explicitly declared withheld (`bomcheck:withheld` marker) | yes | no |
| declared not applicable | explicitly declared not applicable (`NONE`, `bomcheck:not-applicable`) | no | no |
| placeholder | a filler value such as `TBD`, `N/A`, `unknown-version`, `latest`, an all-zero digest | no | no |
| invalid | present but wrong (bad PURL/CPE, bad SPDX expression, non-NIST hash algorithm, bad timestamp, `versionRange` instead of `version`) | no | no |
| empty | the key is present with an empty value | no | no |
| missing | not given at all | no | no |

CISA 2026 asks authors to state when information is **unknown**. It does not offer "not applicable", so `declared not applicable` does not pass. For example, a hardware part with no licence should declare it unknown rather than not applicable.

Each result also records the **form** in which a value was given (for example `purl`, `cpe`, `cdx:device:sku`, `spdx-id`, `expression`, `name+url`, `sentinel:NOASSERTION`, `marker:unknown`, `supplier-only`). This allows analyses of *how* students fill each field, not only *whether* they do.

## Markers

CycloneDX has no standard way to say "unknown" for some fields (hashes, licences, identifiers). bomcheck therefore reads these component or document `properties`:

```json
{ "name": "bomcheck:unknown",        "value": "hashes: no executable artifact for a sensor" }
{ "name": "bomcheck:withheld",       "value": "version: under NDA" }
{ "name": "bomcheck:not-applicable", "value": "licenses" }
```

The value lists one or more field names, separated by commas or semicolons, optionally followed by `: reason`. Field names may be CycloneDX names (`hashes`, `licenses`, `purl`, `dependencies`, …) or CISA element names (`Component Hash Value`). For the document level, put the marker in `metadata.properties`. A marker never overrides a real value: if a value is given, the value is judged. Misspelled markers (`bomcheck:unknwon`) and unknown field names are reported.

## Document level (`metadata`)

| CISA element | Read from |
|---|---|
| SBOM Author | `metadata.authors[].name`, or `metadata.manufacturer.name`. Tools alone or a supplier alone do not count. |
| SBOM Author Signature | a JSF `signature` on the BOM (presence only; not cryptographically verified). **Reported, not scored.** |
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
| Component Identifiers | any of `purl`, `cpe` (2.2 or 2.3), `swid`, `omniborId`, `swhid`, the CycloneDX device properties `cdx:device:sku`, `cdx:device:serialNumber`, `cdx:device:gs1:*`, or `bomcheck:part-number`. Each one is checked for syntax. |
| Component Hash Value / Algorithm | `hashes[]`: the digest must be hexadecimal with the right length for its algorithm and not a fabricated pattern. The algorithm must be NIST-approved (SHA-256/384/512, SHA3-256/384/512). One approved hash is enough. |
| Component License | `licenses[]`: an SPDX `expression`, an SPDX `id`, or a `name` with a `url` or `text`. A bare `name` is invalid unless it is an SPDX id. `NOASSERTION` means declared unknown. Deprecated SPDX ids are noted. |
| Component Dependency Relationship | the component's `bom-ref` has an entry in `dependencies[]` (an empty `dependsOn` states "no dependencies"). Missing entries covered by an incomplete `compositions[].dependencies` aggregate count as declared unknown. |

Component categories: `device` is **hardware**; `machine-learning-model` and `data` are **AI**; every other type is **software**. The raw CycloneDX type is kept as well.

## Other findings

These are reported without changing any field state:

- duplicate `bom-ref`s
- dependency references to unknown components
- components unreachable from `metadata.component`
- repeated components
- a missing `metadata.component`
- missing completeness declarations (`compositions`)
- PURL versions that disagree with `version`
- CPE parts that disagree with the component type
- reserved domains such as `example.com` used in contacts

## Scores and badge

- **CISA compliance**: for each scored element, the share of items (components, or the document) in a passing state (asserted, declared unknown, declared withheld). The score is the mean of these shares × 100.
- **Information completeness**: the same, but only *asserted* counts.
- **Compliant**: shown only when the file is schema-valid, uses CycloneDX 1.7, lists at least one component, and every scored element passes for every item.

The signature is reported but not scored, because it is required by CISA but not by the course.

## Differences from other tools

Compared with `sbom-tools validate --standard cisa-2026`:

- bomcheck accepts device identifiers (`cdx:device:*`, `bomcheck:part-number`) and `bomcheck:*` markers. sbom-tools does not know them.
- bomcheck does not accept `supplier` as Component Producer. sbom-tools does.
- bomcheck fails a component whose only hashes use a non-NIST algorithm (MD5, SHA-1). sbom-tools only warns.
- bomcheck requires CycloneDX 1.7.

## Changing the rules

Change the checker in `packages/checker`, add a test, and bump `RULES_VERSION` in `packages/checker/src/meta.ts`. Every result and every log entry records the rules version it was computed with.
