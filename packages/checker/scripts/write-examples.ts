// Writes the example BOMs, their catalogue (expected outcome and bomcheck's actual outcome) and
// the category-partition specification to a folder.
// Usage: npm -w packages/checker run examples -- <output folder>
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assessBom } from '../src/index.js';
import { EXAMPLES_NOW, compare, frames, materialise } from '../test/examples/frames.js';

const out = process.argv[2] ?? 'bomcheck-examples';
const here = dirname(fileURLToPath(import.meta.url));
rmSync(out, { recursive: true, force: true });

const stage = (s?: string) => (s === 'json' ? 'stops at 1 (JSON)' : s === 'standard' ? 'stops at 2 (CycloneDX 1.7)' : '3 (data fields checked)');
const rows: Record<string, unknown>[] = [];
for (const fr of frames) {
  const { path, content } = materialise(fr);
  mkdirSync(dirname(join(out, path)), { recursive: true });
  writeFileSync(join(out, path), content);
  const text = Buffer.isBuffer(content) ? content.toString('utf8') : content;
  const r = await assessBom(text, { now: EXAMPLES_NOW });
  const problems = compare(fr, r);
  const e = fr.expect;
  rows.push({
    id: fr.id,
    file: path,
    category: fr.category,
    choice: fr.choice,
    description: fr.title,
    expected_stage: stage(e.stoppedAt),
    expected_fields: (e.fields ?? []).map((x) => `${x.element}@${x.where || '(no name)'}=${x.state}${x.form ? ` [${x.form}]` : ''}`).join('; '),
    expected_diagnostics: (e.diagnostics ?? []).join('; '),
    bomcheck_stage: stage(r.stoppedAt),
    bomcheck_schema_errors: r.schema.errorCount,
    target_component: r.assessment?.target?.name ?? '',
    signature_presence: r.assessment?.signature.presence ?? '',
    signature_verification: r.assessment?.signature.verification ?? '',
    unknown: r.assessment?.fields['declared-unknown'] ?? '',
    withheld: r.assessment?.fields['declared-withheld'] ?? '',
    missing: r.assessment?.fields.missing ?? '',
    matches: problems.length ? `NO: ${problems.join('; ')}` : 'yes',
  });
}

const cols = Object.keys(rows[0]!);
const cell = (v: unknown) => {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
writeFileSync(join(out, 'catalog.csv'), '﻿' + [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\r\n') + '\r\n');
writeFileSync(join(out, 'catalog.json'), JSON.stringify(rows, null, 2) + '\n');
copyFileSync(join(here, '..', 'test', 'examples', 'SPEC.md'), join(out, 'README.md'));
const bad = rows.filter((r) => r.matches !== 'yes');
console.log(`${rows.length} example(s) written to ${out}; ${bad.length} differ from the expected outcome`);
for (const r of bad) console.log(`  ${r.id}: ${r.matches}`);

if (bad.length) process.exitCode = 1;
