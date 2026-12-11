# Verification report

Release 0.2.0, rules `cisa2026-cdx1.7-r4`, checked 11 December 2026.

| Check | Result |
|---|---|
| Checker tests | 159 passed across 3 test files. |
| Category-partition examples | All 122 regenerated examples matched their field, stage and diagnostic expectations. Tests also compared committed example bytes with the generator output. |
| New assessment tests | 14 tests exercised all nine walkthrough BOMs, trusted and untrusted attribution, edited signatures, duplicate JSON names, unsupported signatures, dependency endpoint types, and companion-file identity. |
| Type checking and build | Checker and app TypeScript checks passed. The production build created the hosted application and self-contained HTML. |
| Offline browser exercise | All nine walkthrough BOMs opened in Chromium and Firefox from a local file URL. The exercise selected inputs, ran the worker, downloaded each hand-in ZIP, checked original BOM bytes and compared the exported assessment with its log entry. |

## Reproduce the checks

From the project directory, run `npm ci`, `npm test`, `npm -w packages/checker run typecheck` and `npm run build`. To run only the new cases, use `npm -w packages/checker run test -- test/assessment.test.ts`. Use the answer key in `quick-assessment/README.md` for the offline browser exercise.

The original external-validator and mutation comparisons applied to release r3. Their methodology and historical findings are preserved in [the r3 report](test-report-r3.md). The r4 verification covers the checks listed above.
