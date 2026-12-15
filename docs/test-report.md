# How bomcheck was tested

This report covers rules version `cisa2026-cdx1.7-r3`, tested on 11 December 2026.

> **bomcheck 0.4.2 (rules unchanged, r8; storage service unchanged, version 4).** While a submission is checked and saved, the page now says only "Checking your BOM…" and "Please wait, and keep this page open. bomcheck is checking your BOM. … until the result appears below." It no longer mentions saving or the course server at that point. Tests: 279 + 19; browser runs of 41 and 55 checks, which now also check that the waiting texts mention neither saving nor a server.
>
> **bomcheck 0.4.1 (rules unchanged, r8; storage service unchanged, version 4).** The group name and number boxes sit side by side on every screen width, including phones, and stay level when only one shows an error (the two fields share their rows). The example colour is RED. The question is now "Did you use the LLM for this version?" with the answers Yes and No, whether or not the version was also edited by hand; the note about submitting the LLM's output before an edited version is gone. Tests: 279 checker and 19 storage-service tests; browser runs of 40 checks (now also checking that the two boxes are level) and 55 checks.
>
> **bomcheck 0.4.0 (rules unchanged, r8).** The form is shorter: the group ID is typed as a group name (the colour) and a group number, which the page joins (`saffron` and `08` give `SAFFRON_8`); "What did you change" and the LLM name and version are gone, because every group uses the same LLM; "How was this version produced?" became "Did you use the LLM to produce this version?" (Yes/No), stored as `used-llm.txt`. While a submission is checked and saved, a notice says to wait and keep the page open until the receipt appears, and closing or reloading the page asks for confirmation. Storage service version 4 (submission format 3; the page told to reload otherwise); the sheet has 19 columns and stale header cells are cleared. Tests: 279 checker and 19 storage-service tests; the main browser run (39 checks: the new fields and their errors, what is kept after a save, the wait notice, the leave-page warning, Yes/No storage, retries, demos, no browser storage) and the extended run (55 checks, including accessibility of the waiting state, Tab order through the new fields, name and number corner cases, and the near-limit 9.9 MB BOM with a 9.4 MB conversation: Ctrl+V 2.4 s, saved in 17 s against the local stand-in).
>
> **bomcheck 0.3.2 (rules unchanged, r8).** Extended browser testing found that the scan run before signing (duplicate keys, numbers that would be rounded) recomputed line numbers from the start of the file for every property name, so its time grew with the square of the file size: 15 s for 0.8 MB, over a minute for the 1.7 MB example X05, and a page that never finished for a 10 MB BOM. It now indexes line starts once and converts offsets only when it reports a problem: 91 ms for 9.9 MB. Its output is unchanged on 13,021 inputs (all examples, line-ending variants, inserted duplicates and inexact numbers, truncated and damaged files); a regression test covers a 7 MB file. Also: the scrollable list of schema errors can be reached with the keyboard, and the page has a level-one heading (axe-core reports no remaining issues). The extended browser run (48 checks) covered files that are not CycloneDX JSON, files that cannot be signed, a BOM already signed by someone else, 400 schema errors, slow and failing services (HTML page, outdated page, too large, busy), double clicks, two tabs submitting at once, drag and drop, keyboard-only use, unusual text (emoji, right-to-left, zero-width characters, tags), field limits, and a 9.9 MB BOM with a 9.4 MB conversation pasted with Ctrl+V (pasted in 2.6 s, checked, signed, compressed and saved in 18 s against the local stand-in).
>
> **bomcheck 0.3.1 (rules unchanged, r8).** The BOM file and the conversation may now be up to 10 MB each (were 5 MB); storage service version 3. The size tests were moved to the new limits.
>
> **bomcheck 0.3.0 (rules unchanged, r8).** The form asks what changed *and why*, and whether the version was generated or changed by the LLM or edited by hand ("both" is gone; students submit the LLM's output before editing it). Only LLM versions show, send and store the LLM, the LLM version (now a separate field), the conversation link and the conversation. After each saved submission every field is cleared except the group ID. The storage service stores one file per form field plus a plain-text `result-summary.txt`, treats every `DEMO_N` as a demo, rewrites the spreadsheet header when the columns change, and tells an outdated page to reload (submission format 2). Tests: 19 for the storage service (new: hand edits store no LLM field even if sent, the LLM fields are required for LLM versions, every `DEMO_N`, header update, outdated page) and 45 browser checks (new: field order, the LLM part shown only for LLM versions, reset of every field but the group ID, one file per field with exactly what was typed, the summary's content, a hidden LLM field is not sent).
>
> **bomcheck 0.2.0 (rules unchanged, r8).** Nothing is downloaded or kept in the browser any more: the ZIP, the browser log, the stored versions, the browser's signing key and the history are gone. Each check is submitted to the course's storage service (`server/Code.gs`, a Google Apps Script web app) with the group ID, the change note, how the version was produced, the LLM conversation and its link, and the LLM and model; the result is shown only once the submission is saved. Every BOM that passes stages 1 and 2 is signed with a key created for that check only. The storage service is tested in Node against stand-ins for the Google services (`server/test/`, 17 tests: storage layout, group IDs, limits, retries without duplicates, failed saves, formula injection, damaged requests); the page was tested end to end in Chromium against the same service code (41 checks: receipts, stored files byte for byte, independent verification of the stored signature, kept and cleared fields, unknown group, server error, lost answer, busy service, stage-1 files, field limits, `DEMO_0`, a browser without compression, phone width, and no browser storage, downloads or third-party requests).
>
> **Changed in r8.** Two `dependencies` entries for the same `bom-ref` now stop the check at stage 2 (previously the first one silently decided). The example suite has 133 frames (new: S14, S15, C20W). `NOASSERTION`, `UNKNOWN` or `WITHHELD` as a SWID `tagId` is now declared unknown or withheld, as in the other identifier fields (previously it counted as an identifier). Explanations only: lifecycle entries in the wrong form, the licence advice for unknown licences, line numbers for files with CR line endings. The app records the build (commit and build time) in every check, the log and the ZIP.
>
> **Changed in r7.** New state *declared withheld* for the text `WITHHELD` (a bomcheck convention for CISA's withheld information); it counts for compliance, not completeness. The example suite has 130 frames.
>
> **Changed in r6.** An empty `hashes` list declares the hash unknown (CISA p. 13). Stage 1 and 2 problems are explained in plain words by a JSON scanner that agrees with `JSON.parse` on 30,000 fuzzed files. Signing happens after stages 1–2, never changes a value, and keeps line numbers in the selected file. The example suite has 129 frames.
>
> **Changed in r5.** The SBOM Author Signature is now scored and verified cryptographically (JSF + JCS, Web Crypto); the verifier passes the 64 JSF reference vectors and the JCS reference vectors (`packages/checker/test/signature.test.ts`), and a signature made in the browser was verified independently with Python's `rfc8785` and `cryptography`. Stage 3 no longer reports findings outside the 17 elements (unreachable components, duplicates, missing target, no compositions). Commit hashes in `pedigree.commits[].uid` count as identifiers. The example suite has 125 frames, all signed with Ed25519 unless the frame is about the signature.
>
> **Changed in r4.** bomcheck no longer has conventions of its own: the `bomcheck:unknown`, `bomcheck:withheld` and `bomcheck:not-applicable` properties, the `bomcheck:part-number` identifier and the "declared withheld" state were removed. The notes not grounded in CISA were removed too (PURL/version and CPE/type mismatches, deprecated SPDX ids, reserved domains). The rows below about markers and part numbers describe r3. In r4, those components fail the corresponding fields, as they do in sbom-tools. The example suite now has 117 frames.

bomcheck was checked against independent tools wherever one exists:
- **CycloneDX standard (stages 1–2)**: two other JSON Schema validators, including the official CycloneDX library, plus the official JSON Schema test suite.
- **CISA 2026 data fields (stage 3)**: sbom-tools.
- **Inputs**: the example suite, the official CycloneDX example BOMs, a real generator's output, and 30,000 randomly mutated BOMs.

Every disagreement was examined. Each one turned out to be either a bug, fixed with a regression test, or a deliberate rule, listed below.

## Bugs found and fixed

| # | Bug | Found by | Fix |
|---|---|---|---|
| 1 | URLs and other `iri-reference` values were barely checked. An unexpanded `${project.artifactId}`, `<`, `>`, `|`, a colon in the first segment of a relative reference, several `@` or a non-numeric port all passed. | official CycloneDX examples, random mutations, JSON Schema test suite | RFC 3987 check: map to a URI as the RFC prescribes and check RFC 3986 |
| 2 | `date-time` accepted forms that RFC 3339 forbids: `+0100` without a colon, a space instead of `T`, hour 24, minute 60. | random mutations, JSON Schema test suite | strict RFC 3339 pattern, then calendar and leap-second checks |
| 3 | `idn-email` accepted malformed addresses such as `a..b@x`, `.a@x`, `a@-x` or `a@x.`. | JSON Schema test suite | RFC 6531 pattern (dot-atom or quoted local part, valid domain labels) |
| 4 | `uri` accepted non-numeric ports and brackets outside the host. | JSON Schema test suite | same authority checks as for IRIs |
| 5 | A `dependsOn` entry pointing to no component was not treated as a violation of the standard. | example S10 | stage 2 now reports it |
| 6 | The dependency element failed a component that another component lists in `dependsOn` but that has no entry of its own. CISA defines the element as the relationship between two components, which such a listing documents. | review against the CISA text, comparison with sbom-tools | the component now passes, with a note that its own dependencies are not stated |
| 7 | Scores were rounded to the nearest 0.1, so 99.97 showed as 100.0 although some values were not asserted. | example X05 | scores are rounded down |
| 8 | A UTF-8 byte order mark made the Node.js checker reject a file that the browser accepted. | example F08 | the mark is ignored everywhere |
| 9 | The displayed hash could be the MD5 one when a SHA-256 was also present (display only). | review | the approved digest is shown |

## 1. Example suite (category partition)

The suite has 122 frames, kept in [`examples/`](../examples). Their expected outcomes (the stage where checking stops, field states, diagnostics and badge) were written before bomcheck was run. All 122 match, and they run as tests on every push.

## 2. Stages 1–2: JSON and CycloneDX 1.7

The independent oracles were:
- **python-jsonschema 4.26.0**: draft-07, with format checks, on the same pinned CycloneDX 1.7 schemas.
- **cyclonedx-python-lib 11.14.0**: `JsonStrictValidator` for 1.7, part of the official CycloneDX tooling.

| Input | Files | Disagreements before the fixes | After |
|---|---|---|---|
| Example suite | 121 JSON files | – | 1 (S13, deliberate, see below) |
| Official CycloneDX examples ([bom-examples](https://github.com/CycloneDX/bom-examples)) | 66 | 1 (bug 1) | 0 |
| Random mutations of 58 seed BOMs (3 runs) | 30,000 | 8 (bugs 1–2) | leap seconds and e-mail only (see below) |

**Official JSON Schema test suite**: these are the 245 tests for the five formats the CycloneDX schema uses (`date-time`, `date`, `iri-reference`, `idn-email`, `uri`). Before the fixes, 37 disagreed; now 13 do:
- **11 are deliberate.** The newest suite expects RFC 9557 time-zone suffixes, such as `…Z[Europe/London]`, and knowledge of which days actually had leap seconds. The CycloneDX 1.7 schema is draft-07, where `date-time` means RFC 3339. The official CycloneDX library rejects these suffixes too.
- **2 are edge cases**: an IPv4 address with a leading zero inside an IPv6 literal.

**Remaining differences with the Python validators, all deliberate:**
- **Leap seconds**: Python's RFC 3339 checker rejects `23:59:60`, which RFC 3339 and the JSON Schema test suite accept.
- **E-mail addresses**: Python accepts any text containing `@` as an `idn-email`, for example `a b@c.d` or `pkg:npm/x@1`. bomcheck follows RFC 6531. A student whose BOM has such an address will fail stage 2 in bomcheck but pass the official Python validator.
- **`NaN`**: Python's JSON reader accepts `NaN`, which is not valid JSON.

## 3. Stage 3: CISA 2026 data fields

The oracle was **sbom-tools 0.4.0**, `validate --standard cisa-2026`. It ran on 143 files:
- 87 examples that reach stage 3;
- 55 official CycloneDX examples, with `specVersion` set to 1.7;
- one real SBOM, made by cyclonedx-py for a Python environment with 204 components.

**70,930 element verdicts agree.** The disagreements, grouped:

| Count | Disagreement | Why |
|---|---|---|
| 433 + 41 | A missing hash fails both Hash Value and Hash Algorithm; missing tools fail both Tool Name and Tool Version. sbom-tools reports one finding. | CISA lists them as separate elements |
| 257 | `bomcheck:unknown` and `bomcheck:withheld` markers pass in bomcheck | sbom-tools does not know the course's markers |
| 88 | Hardware identified by `bomcheck:part-number` or `cdx:device:*` passes in bomcheck | CISA accepts organisation-specific identifiers |
| 60 | A licence given only as a name (e.g. `License :: OSI Approved :: BSD License`) fails in bomcheck | CISA asks for an identifier, or a pointer to the full licence |
| 15 | `supplier` alone does not count as the producer in bomcheck | CISA's producer is the entity that created the component; CycloneDX's supplier may be a distributor |
| 102 | Cryptographic assets are judged like other components in bomcheck; sbom-tools skips them | bomcheck judges every component (open question below) |
| 35 files | Dependencies are judged per component in bomcheck and per document in sbom-tools | per component is stricter |
| 7 | Placeholders and empty values (`TBD`, `""`, `latest`, all-zero digest) fail in bomcheck | sbom-tools accepts them |
| 4 | A malformed CPE, an invalid SPDX expression, a BLAKE3-only hash, or a digest of the wrong length fails in bomcheck | sbom-tools does not check these |
| 2 | SWID and OmniBOR identifiers pass in bomcheck | CISA lists them; sbom-tools does not read them from CycloneDX |
| 3 | Tool version `in-dev` passes in bomcheck | sbom-tools' version heuristic rejects it |
| 1 | The deprecated `metadata.manufacture` is not taken as the SBOM author | it names the component's manufacturer, not the BOM's author |
| 2 | Timestamp "in the future" | artefact of the test's fixed clock |

No disagreement pointed to a bug in stage 3, except bug 6, which was found by reading the CISA text alongside these results.

**The real SBOM** (cyclonedx-py, 204 Python packages) reached stage 3 with compliance 67.5. Every failure was correct:
- no author, signature or lifecycle;
- no producer for any package (the generator does not write one);
- no hashes;
- 35 licences given only as classifier names;
- one package in no dependency relationship.

## 4. Robustness

bomcheck never crashed on any of the 30,188 inputs: the mutations, the official examples and the example suite. On every result, these properties held:
- data fields and scores exist only when stages 1 and 2 pass;
- 0 ≤ completeness ≤ compliance ≤ 100;
- the badge implies compliance 100.

## 5. Review against the CISA 2026 text

Every document and component rule was re-read against the CISA 2026 definitions:
- Producer, License and Dependency Relationship, and the SBOM Version text that allows serial numbers, were each checked against the CISA wording; this led to bug 6.
- Other details were confirmed against the CycloneDX 1.6+ field definitions: `metadata.manufacturer` is the BOM's creator, `supplier` may be a distributor, and an empty `dependsOn` means "no dependencies".

## Open choices for the instructor

These are rules, not bugs. Each could reasonably go either way.

1. **Cryptographic assets.** They are judged like software, so an algorithm such as AES needs a version, hash, licence and producer. sbom-tools skips them, and CISA speaks of software components.
2. **Licences given only as a name.** Should well-known names such as "MIT License" be accepted?
3. **Double weight of a missing hash or tool.** A missing hash currently costs both its elements; so does a missing tool.
4. **E-mail strictness.** RFC 6531 is stricter than the official Python validator.
