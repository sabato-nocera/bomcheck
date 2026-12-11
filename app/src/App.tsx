import { useEffect, useRef, useState } from 'react';
import JSZip from 'jszip';
import { COMPONENT_LABELS, DOCUMENT_LABELS, RULES_VERSION, BOMCHECK_VERSION, type CheckResult, type StoredSummary } from '@bomcheck/checker/meta';
import { MAX_BYTES, checkInWorker } from './check';
import { append, exportLog, lastCheck, logStatus, sha256Hex, type LogEntry } from './log';
import { ResultView } from './ResultView';
import { Notice, Spinner, downloadBlob, formatBytes, formatTime } from './ui';
import { startTracking, track } from './track';

type Step = 'idle' | 'reading' | 'checking' | 'saving';
const STEP_LABEL: Record<Step, string> = { idle: '', reading: 'Reading the file…', checking: 'Checking…', saving: 'Saving to the log…' };

interface CheckDetail {
  file: string;
  bytes: number;
  sha256: string;
  note: string;
  ms: number;
  version: string;
  rules: string;
  summary: StoredSummary;
}

interface Current {
  fileName: string;
  bytes: Uint8Array;
  result: CheckResult;
  entry: LogEntry;
  previous?: LogEntry;
}

const LABEL: Record<string, string> = { ...DOCUMENT_LABELS, ...COMPONENT_LABELS };

let started = false;

export function App() {
  const [file, setFile] = useState<File | null>(null);
  const [inputKey, setInputKey] = useState(0);
  const [note, setNote] = useState('');
  const [step, setStep] = useState<Step>('idle');
  const [error, setError] = useState('');
  const [current, setCurrent] = useState<Current | null>(null);
  const [status, setStatus] = useState<{ startedAt?: string; checks: number; persistent: boolean } | null>(null);
  const [zipping, setZipping] = useState(false);
  const busy = step !== 'idle';
  const resultRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!started) {
      started = true;
      startTracking();
    }
    void logStatus().then(setStatus);
  }, []);

  const runCheck = async () => {
    if (!file || !note.trim()) return;
    setError('');
    if (file.size > MAX_BYTES) {
      setError(`The file is ${formatBytes(file.size)}; the limit is ${formatBytes(MAX_BYTES)}.`);
      track('check_refused', { file: file.name, bytes: file.size, reason: 'too-large' });
      return;
    }
    try {
      setStep('reading');
      const bytes = new Uint8Array(await file.arrayBuffer());
      const sha256 = await sha256Hex(bytes);
      setStep('checking');
      const out = await checkInWorker(bytes, sha256);
      setStep('saving');
      const previous = await lastCheck();
      const detail: CheckDetail = {
        file: file.name,
        bytes: file.size,
        sha256,
        note: note.trim(),
        ms: out.ms,
        version: BOMCHECK_VERSION,
        rules: RULES_VERSION,
        summary: out.summary,
      };
      const entry = await append('check', detail);
      setCurrent({ fileName: file.name, bytes, result: out.result, entry, previous });
      setNote('');
      setFile(null);
      setInputKey((k) => k + 1);
      setStatus(await logStatus());
      requestAnimationFrame(() => resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setError(message);
      track('check_error', { file: file.name, bytes: file.size, message: message.slice(0, 300) });
    } finally {
      setStep('idle');
    }
  };

  const downloadZip = async () => {
    if (!current) return;
    setZipping(true);
    try {
      await append('zip_downloaded', { check: current.entry.seq, file: current.fileName, sha256: (current.entry.detail as CheckDetail).sha256 });
      const log = await exportLog();
      const zip = new JSZip();
      const bomName = current.fileName === 'log.json' || current.fileName === 'result.json' ? `bom-${current.fileName}` : current.fileName;
      zip.file(bomName, current.bytes);
      zip.file('log.json', JSON.stringify(log, null, 2));
      zip.file('result.json', JSON.stringify(current.result, null, 2));
      const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
      const base = current.fileName.replace(/\.json$/i, '').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 60) || 'bom';
      const t = new Date(current.entry.at);
      const pad = (n: number) => String(n).padStart(2, '0');
      const stamp = `${t.getFullYear()}${pad(t.getMonth() + 1)}${pad(t.getDate())}-${pad(t.getHours())}${pad(t.getMinutes())}${pad(t.getSeconds())}`;
      downloadBlob(`bomcheck-${base}-${stamp}.zip`, blob);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setZipping(false);
    }
  };

  return (
    <>
      <header className="topbar">
        <span className="brand">bomcheck</span>
        <span className="muted small">CycloneDX 1.7 · CISA 2026</span>
        <span className="spacer" />
        <span className="muted small">Checks run in your browser; nothing is uploaded.</span>
      </header>
      <main>
        <div className="card">
          <h2>Check a BOM</h2>
          <p className="muted small">
            CycloneDX 1.7 JSON, up to 100 MB. Every check is recorded in this browser's log
            {status?.startedAt ? ` (${status.checks} check(s) since ${formatTime(status.startedAt)})` : ''}.
          </p>
          {status && !status.persistent && (
            <Notice kind="error">This browser does not keep the log after the page is closed. Download the ZIP before leaving.</Notice>
          )}
          <label htmlFor="bom-file">BOM file</label>
          <input
            key={inputKey}
            id="bom-file"
            type="file"
            accept=".json,application/json"
            disabled={busy}
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              setFile(f);
              if (f) track('file_selected', { file: f.name, bytes: f.size, type: f.type });
            }}
          />
          <label htmlFor="note">What did you change since your previous check? (one sentence, required)</label>
          <textarea id="note" maxLength={500} value={note} disabled={busy} onChange={(e) => setNote(e.target.value)} />
          <div className="actions">
            <button className="primary" disabled={busy || !file || !note.trim()} onClick={() => void runCheck()}>
              Check
            </button>
            {busy && <Spinner label={STEP_LABEL[step]} />}
          </div>
          {error && <Notice kind="error">{error}</Notice>}
        </div>

        {current && (
          <div ref={resultRef}>
            <div className="card">
              <div className="row">
                <div className="grow">
                  <h2>This check</h2>
                  <p className="small">
                    <strong>{current.fileName}</strong> · {formatTime(current.entry.at)} · {formatBytes(current.bytes.length)}
                  </p>
                  <p className="small muted">{(current.entry.detail as CheckDetail).note}</p>
                  <p className="small muted mono">sha256 {(current.entry.detail as CheckDetail).sha256}</p>
                </div>
                <div>
                  <button className="primary" disabled={zipping} onClick={() => void downloadZip()}>
                    {zipping ? 'Preparing…' : 'Download ZIP'}
                  </button>
                  <p className="small muted" style={{ maxWidth: '16rem' }}>
                    The BOM as checked, log.json and result.json.
                  </p>
                </div>
              </div>
            </div>
            {current.previous && <Comparison previous={current.previous} now={current.entry} />}
            <ResultView result={current.result} checkSeq={current.entry.seq} />
          </div>
        )}
      </main>
    </>
  );
}

function Comparison({ previous, now }: { previous: LogEntry; now: LogEntry }) {
  const a = (previous.detail as CheckDetail).summary;
  const b = (now.detail as CheckDetail).summary;
  if (!a || !b) return null;
  const before = new Map(a.elements.map((e) => [e.id, e]));
  const fmt = (e?: { pass: number; total: number }) => (e ? `${e.pass}/${e.total}` : '–');
  const score = (v: number | null | undefined) => (typeof v === 'number' ? v.toFixed(1) : 'not checked');
  const stage = (x: StoredSummary) => (x.stoppedAt === 'json' ? '1 (JSON)' : x.stoppedAt === 'standard' ? '2 (CycloneDX 1.7)' : '3 (data fields)');
  const ids = b.elements.length ? b.elements.map((e) => e.id) : a.elements.map((e) => e.id);
  const after = new Map(b.elements.map((e) => [e.id, e]));
  return (
    <div className="card">
      <h3>Compared with your previous check</h3>
      <p className="small muted">
        {(previous.detail as CheckDetail).file} · {formatTime(previous.at)}
      </p>
      <p>
        stage reached {stage(a)} → {stage(b)} · CISA compliance {score(a.compliance)} → {score(b.compliance)} · information completeness {score(a.completeness)} →{' '}
        {score(b.completeness)} · {a.compliant ? 'compliant' : 'not compliant'} → {b.compliant ? 'compliant' : 'not compliant'} · schema errors {a.schemaErrors} →{' '}
        {b.schemaErrors}
      </p>
      {ids.length > 0 && (
      <div className="table-wrap" style={{ maxHeight: 'none' }}>
        <table>
          <thead>
            <tr>
              <th>CISA 2026 element</th>
              <th className="num">Previous</th>
              <th className="num">Now</th>
            </tr>
          </thead>
          <tbody>
            {ids.map((id) => {
              const p = before.get(id);
              const e = after.get(id);
              const changed = !p || !e || p.pass !== e.pass || p.total !== e.total;
              return (
                <tr key={id} style={changed ? { fontWeight: 600 } : undefined}>
                  <td>{LABEL[id] ?? id}</td>
                  <td className="num">{fmt(p)}</td>
                  <td className="num">{fmt(e)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      )}
    </div>
  );
}
