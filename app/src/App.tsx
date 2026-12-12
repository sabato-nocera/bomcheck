import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import JSZip from 'jszip';
import { RULES_VERSION, BOMCHECK_VERSION, type CheckResult, type StoredSummary } from '@bomcheck/checker/meta';
import { BUILD, BUILD_LABEL } from './build';
import { MAX_BYTES, checkInWorker } from './check';
import { allEntries, allVersions, append, exportLog, loadSigningKey, logStatus, saveVersion, sha256Hex, versionBytes, type LogEntry } from './log';
import { ComponentsTab, ElementsTab, ResultSummary, StoppedView } from './ResultView';
import { History } from './History';
import { Notice, Spinner, downloadBlob, formatBytes, formatTime } from './ui';
import { startTracking, track } from './track';
import { prepareSigning, shortFp } from './signing';

type Step = 'idle' | 'reading' | 'checking' | 'saving' | 'zipping';
const STEP_LABEL: Record<Step, string> = {
  idle: '',
  reading: 'Reading the file…',
  checking: 'Checking…',
  saving: 'Saving to the log…',
  zipping: 'Preparing the ZIP…',
};

export interface CheckDetail {
  /** Name of the file as checked (".signed.json" when bomcheck signed it). */
  file: string;
  /** Name of the file the student selected, when bomcheck signed it. */
  originalFile?: string;
  bytes: number;
  /** SHA-256 of the BOM as checked; the same file is in the ZIP and in versions/. */
  sha256: string;
  /** SHA-256 of the selected file before bomcheck signed it. */
  originalSha256?: string;
  /** Fingerprint of this browser's key, when bomcheck signed the BOM. */
  signedWith?: string;
  /** Why the BOM was not signed, when signing was on. */
  notSigned?: string[];
  note: string;
  ms: number;
  version: string;
  rules: string;
  build?: { commit: string; builtAt: string };
  summary: StoredSummary;
}

interface Current {
  fileName: string;
  bytes: Uint8Array;
  result: CheckResult;
  entry: LogEntry;
  zipName?: string;
}

type Tab = 'elements' | 'components' | 'history';

const pad = (n: number) => String(n).padStart(2, '0');
function stamp(iso: string): string {
  const t = new Date(iso);
  return `${t.getFullYear()}${pad(t.getMonth() + 1)}${pad(t.getDate())}-${pad(t.getHours())}${pad(t.getMinutes())}${pad(t.getSeconds())}`;
}
const safeName = (name: string) => name.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 80) || 'bom.json';

const ZIP_README = `bomcheck ZIP
============

<file>.json     the BOM exactly as it was checked (signed by bomcheck when its name ends in .signed.json)
result.json     the full result of this check
log.json        this browser's log: every check and page event, each entry chained to the
                previous one by SHA-256 (see "hash" in log.json)
versions/       every distinct BOM checked in this browser, named <first seen>-<sha256 prefix>-<file>;
                "check" entries in log.json give each version's full SHA-256

bomcheck ${BOMCHECK_VERSION}, rules ${RULES_VERSION}, build ${BUILD.commit} (built ${BUILD.builtAt || 'locally'})
`;

let started = false;

export function App() {
  const [file, setFile] = useState<File | null>(null);
  const [inputKey, setInputKey] = useState(0);
  const [note, setNote] = useState('');
  const [sign, setSign] = useState(true);
  const [keyFp, setKeyFp] = useState<string | null>(null);
  const [step, setStep] = useState<Step>('idle');
  const [error, setError] = useState('');
  const [current, setCurrent] = useState<Current | null>(null);
  const [status, setStatus] = useState<{ startedAt?: string; checks: number; persistent: boolean } | null>(null);
  const [entries, setEntries] = useState<LogEntry[]>([]);
  const [dragging, setDragging] = useState(false);
  const [formOpen, setFormOpen] = useState(true);
  const [tab, setTab] = useState<Tab>('elements');
  const busy = step !== 'idle';
  const resultRef = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    setStatus(await logStatus());
    setEntries(await allEntries());
  }, []);

  useEffect(() => {
    if (!started) {
      started = true;
      startTracking();
    }
    void refresh();
    void loadSigningKey().then((k) => k && setKeyFp(k.fingerprint));
  }, [refresh]);

  const pick = (f: File | null, how: string) => {
    setFile(f);
    setError('');
    if (f) {
      setFormOpen(true);
      track('file_selected', { file: f.name, bytes: f.size, type: f.type, how });
    }
  };

  const buildZip = async (c: Current): Promise<string> => {
    const detail = c.entry.detail as CheckDetail;
    await append('zip_downloaded', { check: c.entry.seq, file: c.fileName, sha256: detail.sha256 });
    const log = await exportLog();
    const zip = new JSZip();
    const bomName = ['log.json', 'result.json', 'README.txt'].includes(c.fileName) ? `bom-${c.fileName}` : safeName(c.fileName);
    zip.file(bomName, c.bytes);
    zip.file('result.json', JSON.stringify({ ...c.result, tool: { ...c.result.tool, build: BUILD } }, null, 2));
    zip.file('log.json', JSON.stringify(log, null, 2));
    zip.file('README.txt', ZIP_README);
    for (const v of await allVersions()) {
      const got = await versionBytes(v.sha256);
      if (got) zip.file(`versions/${stamp(v.firstSeen)}-${v.sha256.slice(0, 12)}-${safeName(v.name)}`, got.bytes);
    }
    const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
    const base = c.fileName.replace(/\.json$/i, '').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 60) || 'bom';
    const name = `bomcheck-${base}-${stamp(c.entry.at)}.zip`;
    downloadBlob(name, blob);
    return name;
  };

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
      const original = new Uint8Array(await file.arrayBuffer());
      const originalSha256 = await sha256Hex(original);
      const key = sign ? await prepareSigning() : undefined;
      if (key) setKeyFp(key.fingerprint);
      setStep('checking');
      const out = await checkInWorker({ bytes: original, sha256: originalSha256, sign: key ? { privateKey: key.privateKey, publicJwk: key.publicJwk } : undefined });
      setStep('saving');
      const bytes = out.signed?.bytes ?? original;
      const sha256 = out.signed?.sha256 ?? originalSha256;
      const name = out.signed ? `${file.name.replace(/\.json$/i, '')}.signed.json` : file.name;
      await saveVersion(sha256, name, bytes);
      const detail: CheckDetail = {
        file: name,
        ...(out.signed ? { originalFile: file.name, originalSha256, signedWith: key!.fingerprint } : {}),
        ...(out.notSigned ? { notSigned: out.notSigned } : {}),
        bytes: bytes.length,
        sha256,
        note: note.trim(),
        ms: out.ms,
        version: BOMCHECK_VERSION,
        rules: RULES_VERSION,
        build: BUILD,
        summary: out.summary,
      };
      const entry = await append('check', detail);
      const c: Current = { fileName: name, bytes, result: out.result, entry };
      setCurrent(c);
      setNote('');
      setFile(null);
      setInputKey((k) => k + 1);
      setFormOpen(false);
      setSign(true);
      setTab('elements');
      requestAnimationFrame(() => resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
      setStep('zipping');
      try {
        const zipName = await buildZip(c);
        setCurrent({ ...c, zipName });
      } catch (e) {
        setError(`The check is saved, but the ZIP could not be prepared: ${e instanceof Error ? e.message : String(e)}`);
      }
      await refresh();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setError(message);
      track('check_error', { file: file.name, bytes: file.size, message: message.slice(0, 300) });
    } finally {
      setStep('idle');
    }
  };

  const downloadAgain = async () => {
    if (!current) return;
    setStep('zipping');
    try {
      const zipName = await buildZip(current);
      setCurrent({ ...current, zipName });
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setStep('idle');
    }
  };

  const downloadVersion = async (sha256: string, fallbackName: string) => {
    const v = await versionBytes(sha256);
    if (!v) return false;
    downloadBlob(v.name || fallbackName, new Blob([v.bytes as BlobPart], { type: 'application/json' }));
    track('version_downloaded', { sha256 });
    return true;
  };

  const detail = current?.entry.detail as CheckDetail | undefined;
  const checks = entries.filter((e) => e.kind === 'check').length;
  const dropHandlers = {
    onDragOver: (e: DragEvent) => {
      e.preventDefault();
      if (!busy) setDragging(true);
    },
    onDragLeave: () => setDragging(false),
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      setDragging(false);
      if (!busy && e.dataTransfer.files[0]) pick(e.dataTransfer.files[0], 'drop');
    },
  };

  const form = (
    <section className="card" aria-labelledby="check-title">
      <div className="row">
        <h2 id="check-title" className="grow">
          {current ? 'Check a new version' : 'Check a BOM'}
        </h2>
        {current && (
          <button className="link" onClick={() => setFormOpen(false)} disabled={busy}>
            Close
          </button>
        )}
      </div>
      {status && !status.persistent && <Notice kind="error">This browser does not keep the log after the page is closed. Keep the ZIP that downloads after each check.</Notice>}

      <div className={`dropzone${dragging ? ' dragging' : ''}${file ? ' has-file' : ''}`} {...dropHandlers}>
        <label htmlFor="bom-file" className="dropzone-label">
          {file ? (
            <>
              <strong>{file.name}</strong> <span className="muted">({formatBytes(file.size)})</span>
              <span className="muted small"> · choose another file or drop it here</span>
            </>
          ) : (
            <>
              <strong>Drop your BOM here</strong> <span className="muted">or click to choose a file</span>
              <span className="muted small dropzone-hint">CycloneDX 1.7 JSON, up to 100 MB</span>
            </>
          )}
        </label>
        <input
          key={inputKey}
          id="bom-file"
          className="visually-hidden"
          type="file"
          accept=".json,application/json"
          disabled={busy}
          onChange={(e) => pick(e.target.files?.[0] ?? null, 'picker')}
        />
      </div>

      <label htmlFor="note">What did you change since your previous check?</label>
      <p className="hint" id="note-hint">
        One sentence, required. If this is your first check, just say so.
        {checks === 0 && status && ' (This browser has no checks yet.)'}
      </p>
      <textarea id="note" aria-describedby="note-hint" maxLength={500} value={note} disabled={busy} onChange={(e) => setNote(e.target.value)} />

      <div className="sign-option">
        <label className="checkbox">
          <input
            type="checkbox"
            checked={sign}
            disabled={busy}
            onChange={(e) => {
              setSign(e.target.checked);
              track('sign_option_changed', { on: e.target.checked });
            }}
          />
          Sign this BOM with this browser&rsquo;s key before checking
        </label>
        <p className="hint">
          Adds the <strong>SBOM Author Signature</strong> (ES256, public key included, verifiable on any computer). Your file is checked first and signed only if it is valid
          CycloneDX 1.7; any earlier signature is replaced. Hand in the signed file from the ZIP, and sign again after every edit.
          {keyFp ? (
            <>
              {' '}
              This browser&rsquo;s key: <span className="mono">{shortFp(keyFp)}</span>.
            </>
          ) : (
            ' A key is created for this browser the first time you sign.'
          )}
        </p>
      </div>

      <div className="actions">
        <button className="primary" disabled={busy || !file || !note.trim()} onClick={() => void runCheck()}>
          Check{sign ? ' and sign' : ''}
        </button>
        {!busy && file && !note.trim() && <span className="muted small">Write the sentence above to enable the check.</span>}
        {busy && <Spinner label={STEP_LABEL[step]} />}
      </div>
      {error && <Notice kind="error">{error}</Notice>}
    </section>
  );

  return (
    <>
      <header className="topbar">
        <span className="brand">bomcheck</span>
        <span className="muted small topbar-sub">CycloneDX 1.7 and the CISA 2026 Minimum Elements</span>
      </header>
      <main>
        {!current || formOpen ? (
          form
        ) : (
          <div className={`newcheck${dragging ? ' dragging' : ''}`} {...dropHandlers}>
            <button className="primary" onClick={() => setFormOpen(true)}>
              Check a new version
            </button>
            <span className="muted small">or drop a file here</span>
            {busy && <Spinner label={STEP_LABEL[step]} />}
            {error && <Notice kind="error">{error}</Notice>}
          </div>
        )}

        {current && detail && (
          <div ref={resultRef} className="result-anchor">
            <section className="card">
              <div className="row">
                <div className="grow">
                  <h2>
                    Result <span className="muted small">· {formatTime(current.entry.at)}</span>
                  </h2>
                  <p className="small break">
                    <strong>{current.fileName}</strong> · {formatBytes(current.bytes.length)} · <span className="muted">change:</span> {detail.note}
                  </p>
                </div>
                <div className="zip-box">
                  <button disabled={busy} onClick={() => void downloadAgain()}>
                    Download ZIP again
                  </button>
                  <p className="small muted break">{current.zipName ? `Downloaded ${current.zipName}` : 'BOM, result, log and every earlier version.'}</p>
                </div>
              </div>
              {detail.signedWith && <p className="small signed-note">✓ Signed in this browser with key {shortFp(detail.signedWith)}.</p>}
              {detail.notSigned && (
                <Notice kind="info">
                  <strong>Not signed.</strong> {detail.notSigned[0]}
                  {detail.notSigned.length > 1 && (
                    <ul className="small">
                      {detail.notSigned.slice(1).map((m, i) => (
                        <li key={i}>{m}</li>
                      ))}
                    </ul>
                  )}
                </Notice>
              )}
              <ResultSummary result={current.result} />
              <details className="small muted">
                <summary>File details</summary>
                <p className="mono break">sha256 {detail.sha256}</p>
                {detail.originalSha256 && (
                  <p className="mono break">
                    selected file {detail.originalFile}: sha256 {detail.originalSha256}
                  </p>
                )}
                <p>
                  rules {current.result.tool.rules} · build {BUILD_LABEL}
                </p>
              </details>
            </section>

            {current.result.stoppedAt || !current.result.document ? (
              <StoppedView key={current.entry.seq} result={current.result} />
            ) : (
              <section className="card tabs-card">
                <div className="tabs" role="tablist">
                  {(
                    [
                      ['elements', 'CISA elements'],
                      ['components', `Components (${current.result.components.length})`],
                      ['history', `Your checks (${checks})`],
                    ] as [Tab, string][]
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      role="tab"
                      aria-selected={tab === id}
                      onClick={() => {
                        setTab(id);
                        track('tab_opened', { tab: id });
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {tab === 'elements' && <ElementsTab result={current.result} checkSeq={current.entry.seq} />}
                {tab === 'components' && <ComponentsTab result={current.result} checkSeq={current.entry.seq} />}
                {tab === 'history' && <History entries={entries} onDownload={downloadVersion} bare />}
              </section>
            )}
          </div>
        )}

        {(!current || current.result.stoppedAt || !current.result.document) && <History entries={entries} onDownload={downloadVersion} />}
      </main>
      <footer className="page-foot small muted">
        bomcheck {BOMCHECK_VERSION} · rules {RULES_VERSION} · build {BUILD_LABEL}
      </footer>
    </>
  );
}
