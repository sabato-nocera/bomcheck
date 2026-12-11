import type { FieldState } from '@bomcheck/checker/meta';
import type { ReactNode } from 'react';

export const STATE_INFO: Record<FieldState, { symbol: string; label: string; tone: 'good' | 'warning' | 'neutral' | 'serious' | 'critical' }> = {
  'asserted': { symbol: '✓', label: 'asserted', tone: 'good' },
  'declared-unknown': { symbol: '?', label: 'declared unknown', tone: 'warning' },
  'declared-withheld': { symbol: 'W', label: 'declared withheld', tone: 'warning' },
  'declared-not-applicable': { symbol: 'N/A', label: 'declared not applicable', tone: 'neutral' },
  'placeholder': { symbol: 'P', label: 'placeholder', tone: 'serious' },
  'invalid': { symbol: '✗', label: 'invalid', tone: 'serious' },
  'empty': { symbol: '∅', label: 'empty', tone: 'serious' },
  'missing': { symbol: '–', label: 'missing', tone: 'critical' },
};

export function StatePill({ state, long = false }: { state: FieldState; long?: boolean }) {
  const info = STATE_INFO[state];
  return (
    <span className={`pill tone-${info.tone}`} title={info.label} aria-label={info.label}>
      <span aria-hidden="true">{info.symbol}</span>
      {long && <span className="pill-label">{info.label}</span>}
    </span>
  );
}

/** What each field state means, and whether it satisfies CISA 2026. */
export const STATE_MEANING: Record<FieldState, string> = {
  'asserted': 'a usable value is given. Satisfies CISA.',
  'declared-unknown': 'the value is explicitly declared unknown (NOASSERTION, UNKNOWN, a bomcheck:unknown property, or an incomplete composition). Satisfies CISA.',
  'declared-withheld': 'the value is explicitly declared withheld (a bomcheck:withheld property). Satisfies CISA.',
  'declared-not-applicable': 'the value is declared not applicable (NONE or a bomcheck:not-applicable property). CISA has no such option, so it does not satisfy CISA.',
  'placeholder': 'a filler value is given instead of data (e.g. TBD, N/A, latest, an all-zero digest). Does not satisfy CISA.',
  'invalid': 'a value is given but is not acceptable (e.g. a malformed PURL or CPE, a non-SPDX licence without URL or text, a hash algorithm not approved by NIST). Does not satisfy CISA.',
  'empty': 'the field is present but empty. Does not satisfy CISA.',
  'missing': 'the field is not given at all. Does not satisfy CISA.',
};

/** Compact legend: symbol and name of each state. */
export function StateLegend() {
  return (
    <div className="legend" aria-label="Field states">
      {(Object.keys(STATE_INFO) as FieldState[]).map((s) => (
        <span key={s} className="legend-item" title={STATE_MEANING[s]}>
          <StatePill state={s} /> {STATE_INFO[s].label}
        </span>
      ))}
    </div>
  );
}

/** Full legend: symbol, name and meaning of each state, plus the other terms used in the result. */
export function StateKey() {
  return (
    <details className="key" open>
      <summary>Legend</summary>
      <table className="key-table">
        <tbody>
          {(Object.keys(STATE_INFO) as FieldState[]).map((s) => (
            <tr key={s}>
              <td>
                <StatePill state={s} long />
              </td>
              <td>{STATE_MEANING[s]}</td>
            </tr>
          ))}
          <tr>
            <td>
              <strong>Given as</strong>
            </td>
            <td>where or how the value was found, e.g. purl, cpe, spdx-id, expression, name+url, marker:unknown, supplier-only.</td>
          </tr>
          <tr>
            <td>
              <strong>Satisfied</strong>
            </td>
            <td>items in a state that satisfies CISA (asserted, declared unknown, declared withheld), out of all items.</td>
          </tr>
          <tr>
            <td>
              <strong>CISA compliance</strong>
            </td>
            <td>for each CISA element, the share of items that satisfy it, averaged over the elements (0–100). The SBOM Author Signature is not counted.</td>
          </tr>
          <tr>
            <td>
              <strong>Information completeness</strong>
            </td>
            <td>the same, counting only asserted values.</td>
          </tr>
          <tr>
            <td>
              <strong>Notes</strong>
            </td>
            <td>findings that do not change a field's state: [error], [warning] or [info].</td>
          </tr>
        </tbody>
      </table>
    </details>
  );
}

export function Score({ label, value, sub }: { label: string; value: number; sub?: string }) {
  return (
    <div className="score">
      <div className="score-value">{value.toFixed(1)}</div>
      <div className="score-label">{label}</div>
      {sub && <div className="score-sub">{sub}</div>}
    </div>
  );
}

export function Notice({ kind = 'info', children }: { kind?: 'info' | 'error' | 'success'; children: ReactNode }) {
  return (
    <div className={`notice notice-${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      {children}
    </div>
  );
}

export function Spinner({ label }: { label: string }) {
  return (
    <span className="spinner-wrap" role="status">
      <span className="spinner" aria-hidden="true" /> {label}
    </span>
  );
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function formatTime(iso: string | null | undefined): string {
  if (!iso) return '';
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export function downloadText(name: string, text: string, type = 'text/plain'): void {
  downloadBlob(name, new Blob([text], { type }));
}

export function downloadBlob(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
