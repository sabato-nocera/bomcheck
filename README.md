# bomcheck

bomcheck is a web page for checking Bills of Materials, built for a Master's course on Embedded Systems. A student picks a CycloneDX 1.7 JSON BOM and writes one sentence about what changed. bomcheck then validates the file against the official CycloneDX 1.7 JSON schema and checks the 17 data fields of the CISA 2026 Minimum Elements for an SBOM for every component (software, hardware and AI).

bomcheck works in three stages and stops at the first that fails:
1. Is the file valid JSON?
2. Does it conform to CycloneDX 1.7?
3. Only if both pass, are the CISA data fields filled in?

Everything runs in the student's browser. There is no server, no account and nothing is uploaded.

The page is published at <https://sabato-nocera.github.io/bomcheck/>. The rules are described in [docs/rules.md](docs/rules.md), and how bomcheck was tested in [docs/test-report.md](docs/test-report.md).

The [examples](examples) folder holds 122 example BOMs, built by category partition over the CycloneDX 1.7 standard and the CISA 2026 data fields. They range from malformed JSON to compliant BOMs. [examples/README.md](examples/README.md) explains them, and `examples/catalog.csv` gives each file's expected and actual outcome.

## What students get

- **The result**:
  - both scores (CISA compliance and information completeness) and the Compliant badge
  - the schema errors with line numbers
  - the state of every CISA field for the document and for every component
  - neutral diagnostics
- **A comparison with their previous check**: both scores and the totals per CISA element.
- **A ZIP to hand in**, one per check, containing:
  - the BOM exactly as checked
  - `result.json`: the full result they saw
  - `log.json`: the browser's log

Students keep the ZIP and hand it in themselves.

## The log

The browser keeps a log in its own storage (IndexedDB) for this site. It records:

- **Every check**: time, file name, size, SHA-256, the note, both scores, the badge, the field states per element and per component type, and the rules version.
- **Interaction events**:
  - page opened, shown or hidden, plus a heartbeat every minute while visible
  - file selected
  - filters changed and components opened
  - errors
  - ZIP downloads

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
npm test             # checker tests, including the 122 example BOMs in examples/
npm -w packages/checker run examples -- ../../examples   # regenerate examples/ after changing the frames or the rules
npm run build        # the web page, in app/dist
npm -w app run dev   # local dev server
```

## Licence

Apache-2.0. Some checks are ported from sbom-tools (MIT) and sbomqs (Apache-2.0), and the CycloneDX schemas are Apache-2.0. See [NOTICE](NOTICE).
