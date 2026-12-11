# bomcheck

**Open `bomcheck.html` after extracting the ZIP.** It contains the complete browser application, worker and CycloneDX 1.7 schemas. The first exercise uses the files in [quick-assessment](quick-assessment/README.md). No installation or server is needed for this exercise.

## First check

1. Select `quick-assessment/02-signed.cdx.json` as the BOM. Enter a note such as “First signature check” and choose **Check**.
2. The signature verifies using the embedded key. Attribution to an independently trusted SBOM Author remains open.
3. Select the same BOM again and choose `demo-trusted-author.json` under **Trusted SBOM Author key**. Enter a note and check again. The verified signature now matches **Thermal Systems Lab**.
4. Keep that key selected and check `03-modified-after-signing.cdx.json`. The JSON and schema checks succeed. The **SBOM Author Signature** finding changes to failed.

## What is assessed

The report uses the **SBOM Metadata** and **Component Data** fields in Appendix A of the July 2026 *Minimum Elements for a Software Bill of Materials (SBOM)*. It also reports **Explicitly Identifying Unknown Information**. It covers CycloneDX 1.7 JSON and the evidence selected for this check.

- **SBOM Author Signature** reports presence, cryptographic verification and attribution to the SBOM Author separately. The verifier supports a single ES256 JSF signature over the entire document. See [the verification rules](docs/rules.md).
- **Component Data** covers the target in `metadata.component`, the inventory in `components`, and their nested components. An unidentified target remains visible alongside the findings for enumerated subcomponents.
- **Component Dependency Relationship** distinguishes operational dependencies, explicit empty entries, incoming relationships, implementation relationships and unstated dependencies. Referenced SBOMs can be supplied as companion files.
- **Explicitly Identifying Unknown Information** distinguishes information unknown to the SBOM author, information withheld by the SBOM author and omissions. Select a component row to see the field and the recorded reason.

Counts describe field observations. A two-component BOM has 25 observations across the 17 Data Fields, comprising nine SBOM Metadata observations and eight per component. The tool issues no overall compliance verdict.

## Results and hand-in

**Download ZIP** includes the checked BOM, `result.json`, any selected evidence files, and `log.json`. The log contains the full check and interaction history available to this browser for this site, including earlier filenames and notes. Download the ZIP before leaving if the result is needed for submission. Browser policies determine storage availability and lifetime. Checks run locally.

Results and new log summaries carry the rules version `cisa2026-cdx1.7-r4`. Historical entries retain their original format. In r4, `assessment` replaces r3’s score and badge fields. A null assessment means checking stopped during JSON, schema or reference validation. The `schema.valid` flag describes JSON Schema validation alone. A duplicate or dangling reference can stop the assessment even when that flag is true.

## Source, tests and deployment

The source uses Node.js 22.12+ or 24, npm workspaces, React, TypeScript and Vite. The ZIP includes pinned dependencies in the lockfile and checksum-verified schema files. From the directory containing this README:

```sh
npm ci
npm test
npm -w packages/checker run typecheck
npm run build
npm -w app run dev
```

The build produces `app/dist` for hosting and `bomcheck.html` for offline use. The GitHub Actions workflows test the source and build the Pages site. To regenerate the [122-case catalog](examples/README.md) from the authored test cases, run `npm -w packages/checker run examples -- ../../examples`.

In TypeScript, use `await assessBom(text, options, trustedAuthor)` for a file assessment including verification. The synchronous `checkBom` entry point records structural findings and signature presence only. For optional companion files, call `await assessLinks(result, files, options, trustedAuthor)`. See [rules](docs/rules.md) and [test results](docs/test-report.md).

Apache-2.0. See LICENSE, NOTICE and THIRD-PARTY-NOTICES.txt.
