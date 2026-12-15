# bomcheck

bomcheck is a web page for checking Bills of Materials, built for a Master's course on Embedded Systems. A group of students submits a CycloneDX 1.7 JSON BOM, together with what they changed since their previous check, how the version was produced, and their LLM conversation. bomcheck validates the file against the official CycloneDX 1.7 JSON schema, checks the 17 data fields of the CISA 2026 Minimum Elements for an SBOM for every component (software, hardware and AI), and saves the submission on the course's storage.

bomcheck works in three stages and stops at the first that fails:
1. Is the file valid JSON?
2. Does it conform to CycloneDX 1.7?
3. Only if both pass, are the CISA data fields filled in?

The check runs in the student's browser; the submission is then saved by the course's storage service, a Google Apps Script web app that writes to the lecturer's Google Drive ([server/](server)). **Nothing is downloaded or kept in the browser**: no files, no log, no keys, no history. The result is shown only once the submission is saved.

The page is published at <https://sabato-nocera.github.io/bomcheck/>. The rules are described in [docs/rules.md](docs/rules.md), and how bomcheck was tested in [docs/test-report.md](docs/test-report.md). Setting up the storage service is described in [server/SETUP.md](server/SETUP.md).

The [examples](examples) folder holds 133 example BOMs, built by category partition over the CycloneDX 1.7 standard and the CISA 2026 data fields. They range from malformed JSON to compliant BOMs. [examples/README.md](examples/README.md) explains them, and `examples/catalog.csv` gives each file's expected and actual outcome.

## The form

| Field | Required | Kept for the next check in the same tab |
|---|---|---|
| Group ID, written `COLOR_N` (e.g. `BLUE_4`) | yes | yes |
| BOM file (up to 5 MB) | yes | no |
| What did you change since your previous check? | yes | no |
| How was this version produced? (by the LLM / edited by hand / both) | yes | no |
| Link to the LLM conversation | yes, unless edited by hand | yes |
| The LLM conversation, pasted whole (up to 5 MB) | yes, unless edited by hand | no |
| LLM and model | yes | yes |

Kept fields live in the page's memory only, and are gone when the tab is closed. Group IDs are matched ignoring case, spaces, hyphens and leading zeros (`blue 4`, `Blue-4` and `BLUE_04` are all `BLUE_4`). Only IDs listed in the storage service's Groups sheet are accepted, plus `DEMO_0`, which is stored apart from the study data.

## What students see

- **A receipt**: "Saved as submission #7 for BLUE_4 at 14:32".
- **The result**: the badge, both scores (CISA compliance and information completeness), how many of the 17 elements are satisfied, and the three stages. Below it, two tabs:
  - **CISA elements**: the 17 elements as a checklist (document, then every component). Opening one shows what was found (the components concerned, with line numbers in the student's file), how to fix it (what is accepted, how to say "unknown", where it goes in CycloneDX JSON, an example) and the CISA text.
  - **Components**: the table of components, showing those with problems first, plus totals per element.
  - A file that fails stage 1 or 2 gets a plain-language explanation instead, with the line, the column and the likely cause.
- **Signing**: every BOM that passes stages 1 and 2 is signed by bomcheck with a key created for that check only (ES256, public key embedded; SBOM Author Signature, see [docs/rules.md](docs/rules.md)). The result shown is that of the signed copy, which is stored with the submission. A file whose values would change when rewritten (a key written twice, a number that would be rounded) is not signed, and the page says why.
- **If saving fails** (network, server busy, server error), the page says "Not saved" and offers **Try again**, which sends the same submission again; the storage service recognises a repeated submission and saves it only once. An unknown group ID is refused without storing anything.

## What is stored

For each submission, in the lecturer's Drive, `bomcheck submissions/<GROUP>/<date time> #<number>/`:

- `original_<file name>`: the file exactly as selected, byte for byte
- `signed.cdx.json`: the BOM as signed by bomcheck (when it could be signed)
- `result.json`: the full result shown to the students
- `conversation.txt`: the pasted conversation (when given)
- `submission.json`: the form fields, the file hashes, the server's time and number, and bomcheck's version, rules and build

and one row in the index spreadsheet (group, number, time, stage reached, scores, how produced, change, LLM, link, hashes, version, rules, build, and a link to the folder). Every submission is stored, including files that stop at stage 1 or 2. Nothing else is recorded: no IP addresses, no browser details, no page events.

## Publishing

The `deploy-app` workflow builds the page and publishes it on GitHub Pages on every push to `main`. In **Settings → Pages**, **Source** must be set to **GitHub Actions**. No secrets are needed: the storage service's address, in `app/public/config.json`, is public by nature (anyone who opens the page can see it), and the service accepts only the course's group IDs.

## Development

```sh
npm install          # also downloads the CycloneDX 1.7 schemas and verifies their checksums
npm test             # checker tests (including the 133 example BOMs) and storage-service tests
npm -w packages/checker run examples -- ../../examples   # regenerate examples/ after changing the frames or the rules
npm run build        # the web page, in app/dist
npm run dev:server   # a local stand-in for the storage service (see server/dev-server.mjs)
npm -w app run dev   # local dev server for the page
```

To try the page locally, run `npm run dev:server`, set `"submitUrl": "http://127.0.0.1:4180/exec"` in `app/public/config.json` (do not commit this), and use the group ID `BLUE_4`, `RED_2` or `DEMO_0`.

## Licence

Apache-2.0. Some checks are ported from sbom-tools (MIT) and sbomqs (Apache-2.0), and the CycloneDX schemas are Apache-2.0. See [NOTICE](NOTICE).
