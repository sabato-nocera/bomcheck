// The result as the students saw it, in plain text. It is stored with each submission as
// result-summary.txt (the storage service adds the group, the number and the time on top).
import type { CheckResult } from '@bomcheck/checker/meta';
import { statusOf } from './ResultView';
import { formatBytes } from './ui';

const MAX_LISTED = 200;

export function resultSummaryText(result: CheckResult, file: { name: string; bytes: number; signed: boolean; notSigned?: string[] }): string {
  const out: string[] = [];
  out.push(`File: ${file.name} (${formatBytes(file.bytes)})`);
  if (file.signed) out.push('Signed by bomcheck: yes (the result below is that of the signed copy)');
  else {
    out.push(`Signed by bomcheck: no${file.notSigned?.length ? `. ${file.notSigned[0]}` : ''}`);
    for (const m of file.notSigned?.slice(1) ?? []) out.push(`  ${m}`);
  }

  const json = result.stoppedAt !== 'json';
  const standard = json ? !result.stoppedAt : null;
  const fields = standard ? result.compliant : null;
  const mark = (ok: boolean | null) => (ok === null ? '–' : ok ? '✓' : '✗');
  out.push(`Stages: 1. JSON ${mark(json)} · 2. CycloneDX 1.7 ${mark(standard)} · 3. CISA 2026 elements ${mark(fields)}`);
  out.push(result.compliant ? 'Compliant' : 'Not compliant');

  if (result.scores && result.document) {
    const satisfied = result.elements.filter((e) => e.total > 0 && e.pass === e.total).length;
    const fix = result.elements.length - satisfied;
    out.push(`CISA compliance: ${result.scores.compliance} (values given, declared unknown or withheld)`);
    out.push(`Information completeness: ${result.scores.completeness} (only values given)`);
    out.push(`Elements satisfied: ${satisfied} of ${result.elements.length} (${fix === 0 ? 'nothing to fix' : `${fix} to fix`})`);
    for (const [title, level] of [
      ['SBOM (document)', 'document'],
      ['Every component', 'component'],
    ] as const) {
      out.push('', title);
      for (const e of result.elements.filter((x) => x.level === level)) {
        const st = statusOf(result, e.id);
        out.push(`  ${st.symbol} ${e.label}: ${st.text}`);
      }
    }
  } else {
    out.push('', result.stoppedAt === 'json' ? 'Stage 1: the file is not a JSON object' : 'Stage 2: the file does not conform to CycloneDX 1.7');
    for (const d of result.diagnostics) {
      const where = d.line !== undefined ? `line ${d.line}${d.column !== undefined ? `, column ${d.column}` : ''}: ` : '';
      out.push(`  ${where}${d.message}`);
      if (d.hint) out.push(`    ${d.hint}`);
    }
    const errors = result.schema.errors;
    if (result.schema.errorCount > 0) {
      out.push('', `Schema errors (${result.schema.errorCount}):`);
      for (const e of errors.slice(0, MAX_LISTED)) out.push(`  ${e.line !== undefined ? `line ${e.line}` : 'top level'} ${e.path}: ${e.message}`);
      if (result.schema.errorCount > Math.min(errors.length, MAX_LISTED)) out.push(`  …and ${result.schema.errorCount - Math.min(errors.length, MAX_LISTED)} more`);
    }
  }
  return `${out.join('\n')}\n`;
}
