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

export function StateLegend() {
  return (
    <div className="legend" aria-label="Field states">
      {(Object.keys(STATE_INFO) as FieldState[]).map((s) => (
        <span key={s} className="legend-item">
          <StatePill state={s} /> {STATE_INFO[s].label}
        </span>
      ))}
    </div>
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
