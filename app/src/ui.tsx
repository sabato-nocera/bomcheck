import { CISA_DOCUMENT, GUIDE, type ElementId, type FieldState } from '@bomcheck/checker/meta';
import { useState, type ReactNode } from 'react';
import { track } from './track';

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
  'declared-unknown': 'the value is explicitly declared unknown: NOASSERTION or UNKNOWN as the value, an empty hashes list ("hashes": []) for hashes, or an unknown or incomplete compositions aggregate for dependencies. CISA asks authors to say when information is unknown, so this satisfies CISA compliance, but not information completeness.',
  'declared-withheld': 'the value is known to the author but purposefully not disclosed, written as WITHHELD. CISA asks authors to state this separately from unknown information, so it satisfies CISA compliance, but not information completeness; CISA notes that readers may consider a BOM incomplete if essential data is withheld. WITHHELD is a bomcheck convention: CycloneDX has no standard value for it.',
  'declared-not-applicable': 'the value is declared not applicable with NONE. CISA has no such option, so it does not satisfy CISA.',
  'placeholder': 'a filler value is given instead of data (e.g. TBD, N/A, latest, an all-zero digest). Does not satisfy CISA.',
  'invalid': 'a value is given but is not acceptable (e.g. a malformed PURL or CPE, a non-SPDX licence without URL or text, a hash algorithm not approved by NIST, a signature that cannot be verified). Does not satisfy CISA.',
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
    <details className="key" onToggle={(e) => (e.currentTarget as HTMLDetailsElement).open && track('legend_opened')}>
      <summary>Legend: what the states, scores and terms mean</summary>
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
            <td>where or how the value was found, e.g. purl, cpe, spdx-id, expression, name+url, sentinel:NOASSERTION, supplier-only, jsf:verified.</td>
          </tr>
          <tr>
            <td>
              <strong>Satisfied</strong>
            </td>
            <td>items in a state that satisfies CISA (asserted, declared unknown or declared withheld), out of all items.</td>
          </tr>
          <tr>
            <td>
              <strong>CISA compliance</strong>
            </td>
            <td>for each of the 17 CISA 2026 elements, the share of items that satisfy it, averaged over the elements (0–100).</td>
          </tr>
          <tr>
            <td>
              <strong>Information completeness</strong>
            </td>
            <td>the same, counting only asserted values.</td>
          </tr>
          <tr>
            <td>
              <strong>Compliant</strong>
            </td>
            <td>the file conforms to CycloneDX 1.7, lists components, and every element is satisfied for the document and for every component.</td>
          </tr>
          <tr>
            <td>
              <strong>How to fix</strong>
            </td>
            <td>what bomcheck accepts, how to say a value is unknown, where the value goes in CycloneDX 1.7 JSON, and an example. “What CISA 2026 says” quotes the CISA text.</td>
          </tr>
        </tbody>
      </table>
    </details>
  );
}

/** Drop the element name the checker puts in front of each message. */
export function cleanMessage(message: string, label: string): string {
  let m = message;
  if (m.startsWith(`${label}: `)) m = m.slice(label.length + 2);
  else if (m.startsWith(`${label} at `)) m = `At ${m.slice(label.length + 4)}`;
  return m.charAt(0).toUpperCase() + m.slice(1);
}

/** What bomcheck accepts, how to say "unknown", where the value goes, an example and links. */
export function HowTo({ id }: { id: ElementId }) {
  const g = GUIDE[id];
  return (
    <div className="howto">
      <ul>
        {g.accepts.map((a, i) => (
          <li key={i}>{a}</li>
        ))}
      </ul>
      {g.unknown && (
        <p>
          <strong>Value unknown?</strong> {g.unknown}
        </p>
      )}
      <p className="where">
        <strong>Where:</strong>{' '}
        {g.where.map((w, i) => (
          <span key={i}>
            {i > 0 && ', '}
            <code>{w}</code>
          </span>
        ))}
      </p>
      <pre>
        <code>{g.example}</code>
      </pre>
      <p className="small">
        {g.links.map((l, i) => (
          <span key={i}>
            {i > 0 && ' · '}
            <a href={l.url} target="_blank" rel="noreferrer">
              {l.label}
            </a>
          </span>
        ))}
      </p>
    </div>
  );
}

/** The CISA 2026 definition and sentences for an element, quoted, collapsed by default. */
export function CisaText({ id, checkSeq }: { id: ElementId; checkSeq?: number }) {
  const g = GUIDE[id];
  return (
    <details className="cisa-text" onToggle={(e) => (e.currentTarget as HTMLDetailsElement).open && track('cisa_text_opened', { check: checkSeq, element: id })}>
      <summary>What CISA 2026 says</summary>
      <blockquote className="cisa">
        <p>
          <strong>Definition:</strong> “{g.cisa.definition}”
        </p>
        {g.cisa.text.map((t, i) => (
          <p key={i}>“{t}”</p>
        ))}
        <footer className="small muted">
          <a href={CISA_DOCUMENT.url} target="_blank" rel="noreferrer">
            {CISA_DOCUMENT.title}
          </a>
          , page {g.cisa.page}
        </footer>
      </blockquote>
    </details>
  );
}

/** A compact "Why and how" toggle (used in the components table). */
export function GuideToggle({ id, checkSeq, satisfied = false }: { id: ElementId; checkSeq?: number; satisfied?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="guide-toggle">
      <button
        className="link"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
          if (!open) track('guide_opened', { check: checkSeq, element: id });
        }}
      >
        {open ? 'Hide' : satisfied ? 'Why and how' : 'How to fix'}
      </button>
      {open && (
        <div className="guide">
          <HowTo id={id} />
          <CisaText id={id} checkSeq={checkSeq} />
        </div>
      )}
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
