import { useState } from 'react';
import type { LogEntry } from './log';
import type { CheckDetail } from './App';
import { formatBytes, formatTime } from './ui';
import { shortFp } from './signing';

const FIRST = 8;

function outcome(d: CheckDetail): { text: string; tone: string } {
  const s = d.summary;
  if (s.stoppedAt === 'json') return { text: 'not valid JSON', tone: 'tone-critical' };
  if (s.stoppedAt === 'standard') return { text: 'not CycloneDX 1.7', tone: 'tone-critical' };
  const scores = `${s.compliance?.toFixed(1)} / ${s.completeness?.toFixed(1)}`;
  return s.compliant ? { text: `compliant · ${scores}`, tone: 'tone-good' } : { text: `not compliant · ${scores}`, tone: 'tone-serious' };
}

/** Every check made in this browser, newest first, with the BOM of each one. */
export function History({ entries, onDownload, bare = false }: { entries: LogEntry[]; onDownload: (sha256: string, name: string) => Promise<boolean>; bare?: boolean }) {
  const [all, setAll] = useState(false);
  const [missing, setMissing] = useState<Set<string>>(new Set());
  const checks = entries.filter((e) => e.kind === 'check').reverse();
  if (checks.length === 0) return null;
  const shown = all ? checks : checks.slice(0, FIRST);

  return (
    <section className={bare ? '' : 'card'} aria-labelledby="history-title">
      <h2 id="history-title" className={bare ? 'visually-hidden' : ''}>
        Your checks in this browser
      </h2>
      <p className="small muted">
        Newest first. Scores are CISA compliance / information completeness. Each row&rsquo;s BOM can be downloaded again; the ZIP contains all of them.
      </p>
      <ol className="history">
        {shown.map((e, i) => {
          const d = e.detail as CheckDetail;
          const o = outcome(d);
          const gone = missing.has(d.sha256);
          return (
            <li key={e.seq}>
              <div className="history-main">
                <span className="history-when">
                  Check {checks.length - i} · {formatTime(e.at)}
                </span>
                <span className="history-file">
                  <strong>{d.file}</strong> <span className="muted small">{formatBytes(d.bytes)}</span>
                </span>
                <span className={`pill ${o.tone}`}>{o.text}</span>
              </div>
              <div className="history-note">{d.note}</div>
              <div className="history-meta small muted">
                <span className="mono">sha256 {d.sha256.slice(0, 16)}…</span>
                {d.signedWith && <span> · signed with key {shortFp(d.signedWith)}</span>}
                {d.summary.signatureKeys && d.summary.signatureKeys.length > 0 && !d.signedWith && (
                  <span> · signature key {shortFp(d.summary.signatureKeys[0]!)}</span>
                )}
                <button
                  className="link"
                  disabled={gone}
                  onClick={async () => {
                    const ok = await onDownload(d.sha256, d.file);
                    if (!ok) setMissing(new Set([...missing, d.sha256]));
                  }}
                >
                  {gone ? 'BOM not stored (checked before versions were kept)' : 'Download this BOM'}
                </button>
              </div>
            </li>
          );
        })}
      </ol>
      {checks.length > FIRST && (
        <button className="link" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${checks.length} checks`}
        </button>
      )}
    </section>
  );
}
