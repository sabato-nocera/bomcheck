# bomcheck

bomcheck is a web page for checking Bills of Materials, built for a Master's course on Embedded Systems. A group of students submits a CycloneDX 1.7 JSON BOM and says whether they used the LLM to produce that version (if so, they also give the conversation and its link). bomcheck validates the file against the official CycloneDX 1.7 JSON schema, checks the 17 data fields of the CISA 2026 Minimum Elements for an SBOM for every component (software, hardware and AI), and saves the submission on the course's storage.

bomcheck works in three stages and stops at the first that fails:
1. Is the file valid JSON?
2. Does it conform to CycloneDX 1.7?
3. Only if both pass, are the CISA data fields filled in?

The check runs in the student's browser; the submission is then saved by the course's storage service, a Google Apps Script web app that writes to the lecturer's Google Drive ([server/](server)). **Nothing is downloaded or kept in the browser**: no files, no log, no keys, no history. The result is shown only once the submission is saved.

The page is published at <https://sabato-nocera.github.io/bomcheck/>. The rules are described in [docs/rules.md](docs/rules.md), and how bomcheck was tested in [docs/test-report.md](docs/test-report.md). Setting up the storage service is described in [server/SETUP.md](server/SETUP.md).

The [examples](examples) folder holds 133 example BOMs, built by category partition over the CycloneDX 1.7 standard and the CISA 2026 data fields. They range from malformed JSON to compliant BOMs. [examples/README.md](examples/README.md) explains them, and `examples/catalog.csv` gives each file's expected and actual outcome.

## The form

1. **Group name**, the group's colour (e.g. `SAFFRON`), and **Group number** (e.g. `8`). The page joins them into the group ID `SAFFRON_8` and shows it under the form.
2. **BOM file** (up to 10 MB)
3. **Did you use the LLM to produce this version?** Yes (the LLM generated or changed it) or No (edited by hand). The page reminds students that if they changed the LLM's output by hand, they submit the LLM's output first, as it is (Yes), and then their edited version (No).
4. Only after Yes, and shown only then: **Link to the LLM conversation** and **the LLM conversation**, pasted whole (up to 10 MB). Every group uses the same LLM, so the form does not ask which.

All fields are required. After each saved submission the form starts empty again, except for the group name and number, which the page keeps in memory while the tab is open. Group IDs are matched ignoring case and leading zeros (`saffron` and `08` give `SAFFRON_8`). Only IDs listed in the storage service's Groups sheet are accepted, plus every `DEMO_N` (`DEMO_0`, `DEMO_1`, …), which is stored apart from the study data.

While bomcheck checks and saves a submission, the page says to wait and to keep the page open until the receipt appears, and the browser asks for confirmation if the page is closed or reloaded.

## What students see

- **A receipt**: "Saved as submission #7 for BLUE_4 at 14:32".
- **The result**: the badge, both scores (CISA compliance and information completeness), how many of the 17 elements are satisfied, and the three stages. Below it, two tabs:
  - **CISA elements**: the 17 elements as a checklist (document, then every component). Opening one shows what was found (the components concerned, with line numbers in the student's file), how to fix it (what is accepted, how to say "unknown", where it goes in CycloneDX JSON, an example) and the CISA text.
  - **Components**: the table of components, showing those with problems first, plus totals per element.
  - A file that fails stage 1 or 2 gets a plain-language explanation instead, with the line, the column and the likely cause.
- **Signing**: every BOM that passes stages 1 and 2 is signed by bomcheck with a key created for that check only (ES256, public key embedded; SBOM Author Signature, see [docs/rules.md](docs/rules.md)). The result shown is that of the signed copy, which is stored with the submission. A file whose values would change when rewritten (a key written twice, a number that would be rounded) is not signed, and the page says why.
- **If saving fails** (network, server busy, server error), the page says "Not saved" and offers **Try again**, which sends the same submission again; the storage service recognises a repeated submission and saves it only once. An unknown group ID is refused without storing anything.

## What is stored

For each submission, in the lecturer's Drive, `bomcheck submissions/<GROUP>/<date time> #<number>/`, one file per field of the form:

- `group.txt`: the group ID (name and number joined, e.g. `SAFFRON_8`)
- `bom-original_<file name>`: the BOM file exactly as selected, byte for byte
- `bom-signed.cdx.json`: the BOM as signed by bomcheck (when it could be signed)
- `used-llm.txt`: `yes` or `no`
- `conversation-link.txt`, `conversation.txt`: only when the LLM was used
- `result.json`: the full result shown to the students
- `result-summary.txt`: the same result in plain text (stages, scores, the 17 elements and what to fix)
- `submission.json`: all of the above in one file for scripts, with the file hashes, the server's time and number, and bomcheck's version, rules and build

and one row in the index spreadsheet (group, number, time, stage reached, scores, whether the LLM was used, the link, the conversation's length, hashes, version, rules, build, and a link to the folder). Every submission is stored, including files that stop at stage 1 or 2. Nothing else is recorded: no IP addresses, no browser details, no page events.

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

`app/public/config.json` holds the address of the course's real storage service. To try the page locally without writing to it, run `npm run dev:server`, build the page, set `"submitUrl": "http://127.0.0.1:4180/exec"` in `app/dist/config.json` (the built copy, not the committed one), serve it with `npm -w app run preview`, and use the group `BLUE` 4, `RED` 2 or `DEMO` with any number.

## Licence

Apache-2.0. Some checks are ported from sbom-tools (MIT) and sbomqs (Apache-2.0), and the CycloneDX schemas are Apache-2.0. See [NOTICE](NOTICE).
