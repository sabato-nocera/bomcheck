# bomcheck

bomcheck is a web page for checking Bills of Materials, built for a Master's course on Embedded Systems. A student picks a CycloneDX 1.7 JSON BOM and writes one sentence about what changed. bomcheck then validates the file against the official CycloneDX 1.7 JSON schema and checks the 17 data fields of the CISA 2026 Minimum Elements for an SBOM for every component (software, hardware and AI).

bomcheck works in three stages and stops at the first that fails:
1. Is the file valid JSON?
2. Does it conform to CycloneDX 1.7?
3. Only if both pass, are the CISA data fields filled in?

Everything runs in the student's browser. There is no server, no account and nothing is uploaded.

The page is published at <https://sabato-nocera.github.io/bomcheck/>. The rules are described in [docs/rules.md](docs/rules.md), and how bomcheck was tested in [docs/test-report.md](docs/test-report.md).

The [examples](examples) folder holds 133 example BOMs, built by category partition over the CycloneDX 1.7 standard and the CISA 2026 data fields. They range from malformed JSON to compliant BOMs. [examples/README.md](examples/README.md) explains them, and `examples/catalog.csv` gives each file's expected and actual outcome.

## What students get

- **The result**: the badge, both scores (CISA compliance and information completeness), how many of the 17 elements are satisfied, and the three stages. Below it, three tabs:
  - **CISA elements**: the 17 elements as a checklist (document, then every component). Opening one shows what was found (the components concerned, with line numbers in the student's file), how to fix it (what is accepted, how to say "unknown", where it goes in CycloneDX JSON, an example) and the CISA text.
  - **Components**: the table of components, showing those with problems first, plus totals per element.
  - **Your checks**: the history.
  - A file that fails stage 1 or 2 gets a plain-language explanation instead, with the line, the column and the likely cause.
- **Signing**, on by default: the BOM is signed with the browser's own key after it passes stages 1 and 2 (SBOM Author Signature; see [docs/rules.md](docs/rules.md)). The signed file can be verified in any browser.
- **A ZIP, downloaded automatically after every check** (and again on request), containing:
  - the BOM exactly as checked
  - `result.json`: the full result they saw
  - `log.json`: the browser's log
  - `versions/`: every distinct BOM checked in that browser, so each earlier version can be recovered
- **"Your checks in this browser"**: every check with its note, scores and SHA-256, and a button to download that version's BOM.

Students keep the ZIP and hand it in themselves.

## The log

The browser keeps a log in its own storage (IndexedDB) for this site. It records:

- **Every check**: time, file name, size, SHA-256 of the BOM as checked, the student's note, both scores, the badge, the field states per element and per component type, the signing key's fingerprint, the rules version, and the build (commit and build time) that ran the check. When bomcheck signed the file, the entry also has the original file name and SHA-256.
- **The BOM versions**: each distinct BOM is stored once (compressed), keyed by its SHA-256, which links it to its check entries.
- **The signing key**: created on first use; its fingerprint and public key are logged (`signing_key_created`). The private key cannot be read out of the browser.
- **Interaction events**:
  - page opened, shown or hidden, plus a heartbeat every minute while visible
  - file selected (picker or drag and drop), signing option changed
  - filters changed, components opened, legend and "Why and how" panels opened
  - errors
  - ZIP and version downloads

The page never clears the log. Clearing the browser's site data starts a new log, whose first entry records when it began. Each browser has its own log, so a student who uses two computers hands in two different logs. In a private window the log lasts only until the window closes, and the page warns about this.

Each entry has a hash chain field:

```
hash = SHA-256( JSON.stringify([seq, at, kind, detail, prev]) )   (hex)
```

Here `prev` is the previous entry's hash, and `""` for the first entry (`log_started`). If an entry is edited or removed by hand, the chain no longer matches. This catches casual edits; it is not proof against a determined student.

## Publishing

The `deploy-app` workflow builds the page and publishes it on GitHub Pages on every push to `main`. In **Settings → Pages**, **Source** must be set to **GitHub Actions**. No secrets are needed.

## Development

```sh
npm install          # also downloads the CycloneDX 1.7 schemas and verifies their checksums
npm test             # checker tests, including the 133 example BOMs in examples/
npm -w packages/checker run examples -- ../../examples   # regenerate examples/ after changing the frames or the rules
npm run build        # the web page, in app/dist
npm -w app run dev   # local dev server
```

## Licence

Apache-2.0. Some checks are ported from sbom-tools (MIT) and sbomqs (Apache-2.0), and the CycloneDX schemas are Apache-2.0. See [NOTICE](NOTICE).
