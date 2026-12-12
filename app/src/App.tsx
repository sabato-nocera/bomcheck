import { useCallback, useEffect, useRef, useState } from 'react';
import JSZip from 'jszip';
import { RULES_VERSION, BOMCHECK_VERSION, type CheckResult, type StoredSummary } from '@bomcheck/checker/meta';
import { MAX_BYTES, checkInWorker } from './check';
import {
  allEntries,
  allVersions,
  append,
  exportLog,
  loadSigningKey,
  logStatus,
  saveVersion,
  sha256Hex,
  versionBytes,
  type LogEntry,
} from './log';
import { ResultView } from './ResultView';
import { History } from './History';
import { Notice, Spinner, downloadBlob, formatBytes, formatTime } from './ui';
import { startTracking, track } from './track';
import { prepareSigning, shortFp, signText } from './signing';

type Step = 'idle' | 'reading' | 'signing' | 'checking' | 'saving' | 'zipping';
const STEP_LABEL: Record<Step, string> = {
  idle: '',
  reading: 'Reading the file…',
  signing: 'Signing…',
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
  zipName?: string;
}

const SIGN_PREF = 'bomcheck-sign';
const readPref = () => {
  try {
    return localStorage.getItem(SIGN_PREF) === '1';
  } catch {
    return false;
  }
};
const writePref = (on: boolean) => {
  try {
    localStorage.setItem(SIGN_PREF, on ? '1' : '0');
  } catch {
    /* storage unavailable: the choice is not remembered */
  }
};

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
`;

let started = false;

export function App() {
  const [file, setFile] = useState<File | null>(null);
  const [inputKey, setInputKey] = useState(0);
  const [note, setNote] = useState('');
  const [sign, setSign] = useState(readPref);
  const [keyFp, setKeyFp] = useState<string | null>(null);
  const [step, setStep] = useState<Step>('idle');
  const [error, setError] = useState('');
  const [warning, setWarning] = useState('');
  const [current, setCurrent] = useState<Current | null>(null);
  const [status, setStatus] = useState<{ startedAt?: string; checks: number; persistent: boolean } | null>(null);
  const [entries, setEntries] = useState<LogEntry[]>([]);
  const [dragging, setDragging] = useState(false);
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
    if (f) track('file_selected', { file: f.name, bytes: f.size, type: f.type, how });
  };

  const buildZip = async (c: Current): Promise<string> => {
    const detail = c.entry.detail as CheckDetail;
    await append('zip_downloaded', { check: c.entry.seq, file: c.fileName, sha256: detail.sha256 });
    const log = await exportLog();
    const zip = new JSZip();
    const bomName = ['log.json', 'result.json', 'README.txt'].includes(c.fileName) ? `bom-${c.fileName}` : safeName(c.fileName);
    zip.file(bomName, c.bytes);
    zip.file('result.json', JSON.stringify(c.result, null, 2));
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
    setWarning('');
    if (file.size > MAX_BYTES) {
      setError(`The file is ${formatBytes(file.size)}; the limit is ${formatBytes(MAX_BYTES)}.`);
      track('check_refused', { file: file.name, bytes: file.size, reason: 'too-large' });
      return;
    }
    try {
      setStep('reading');
      let bytes = new Uint8Array(await file.arrayBuffer());
      let name = file.name;
      const originalSha256 = await sha256Hex(bytes);
      let signedWith: string | undefined;
      if (sign) {
        setStep('signing');
        const key = await prepareSigning();
        setKeyFp(key.fingerprint);
        const signed = await signText(new TextDecoder('utf-8').decode(bytes), key);
        if (signed.ok) {
          bytes = new TextEncoder().encode(signed.text);
          name = `${file.name.replace(/\.json$/i, '')}.signed.json`;
          signedWith = key.fingerprint;
        } else {
          setWarning(`Not signed: ${signed.reason} The file was checked as it is.`);
        }
      }
      const sha256 = signedWith ? await sha256Hex(bytes) : originalSha256;
      setStep('checking');
      const out = await checkInWorker(bytes, sha256);
      setStep('saving');
      await saveVersion(sha256, name, bytes);
      const detail: CheckDetail = {
        file: name,
        ...(signedWith ? { originalFile: file.name, originalSha256, signedWith } : {}),
        bytes: bytes.length,
        sha256,
        note: note.trim(),
        ms: out.ms,
        version: BOMCHECK_VERSION,
        rules: RULES_VERSION,
        summary: out.summary,
      };
      const entry = await append('check', detail);
      const c: Current = { fileName: name, bytes, result: out.result, entry };
      setCurrent(c);
      setNote('');
      setFile(null);
      setInputKey((k) => k + 1);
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

  const detail = current?.entry.detail as CheckDetail | undefined;
  const firstCheck = status !== null && status.checks === 0;

  return (
    <>
      <header className="topbar">
        <span className="brand">bomcheck</span>
        <span className="muted small topbar-sub">CycloneDX 1.7 and the CISA 2026 Minimum Elements</span>
      </header>
      <main>
        <section className="card" aria-labelledby="check-title">
          <h2 id="check-title">Check a BOM</h2>
          {status && !status.persistent && (
            <Notice kind="error">This browser does not keep the log after the page is closed. Keep the ZIP that downloads after each check.</Notice>
          )}

          <div
            className={`dropzone${dragging ? ' dragging' : ''}${file ? ' has-file' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              if (!busy) setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              if (!busy && e.dataTransfer.files[0]) pick(e.dataTransfer.files[0], 'drop');
            }}
          >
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
            {firstCheck && ' (This browser has no checks yet.)'}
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
                  writePref(e.target.checked);
                  track('sign_option_changed', { on: e.target.checked });
                }}
              />
              Sign this BOM with this browser&rsquo;s key before checking
            </label>
            <p className="hint">
              Adds the <strong>SBOM Author Signature</strong>: bomcheck signs the file (ES256) and puts the public key inside it, so anyone can verify it on
              any computer. Sign last: any later edit breaks the signature. The signed file is the one saved in the ZIP; hand in that one.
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
          {warning && <Notice kind="info">{warning}</Notice>}
          {error && <Notice kind="error">{error}</Notice>}
        </section>

        {current && detail && (
          <div ref={resultRef} className="result-anchor">
            <section className="card">
              <div className="row">
                <div className="grow">
                  <h2>This check</h2>
                  <p className="small">
                    <strong>{current.fileName}</strong> · {formatTime(current.entry.at)} · {formatBytes(current.bytes.length)}
                  </p>
                  <p className="small">
                    <span className="muted">Change:</span> {detail.note}
                  </p>
                  <p className="small muted mono break">sha256 {detail.sha256}</p>
                  {detail.signedWith && <p className="small muted">Signed in this browser with key {shortFp(detail.signedWith)}.</p>}
                </div>
                <div className="zip-box">
                  <button disabled={busy} onClick={() => void downloadAgain()}>
                    Download ZIP again
                  </button>
                  <p className="small muted">
                    {current.zipName ? (
                      <>
                        Downloaded <span className="mono break">{current.zipName}</span>: the BOM as checked, result, log and every earlier version.
                      </>
                    ) : (
                      'The ZIP holds the BOM as checked, the result, the log and every earlier version.'
                    )}
                  </p>
                </div>
              </div>
            </section>
            <ResultView result={current.result} checkSeq={current.entry.seq} />
          </div>
        )}

        <History
          entries={entries}
          onDownload={async (sha256, fallbackName) => {
            const v = await versionBytes(sha256);
            if (!v) return false;
            downloadBlob(v.name || fallbackName, new Blob([v.bytes as BlobPart], { type: 'application/json' }));
            track('version_downloaded', { sha256 });
            return true;
          }}
        />
      </main>
    </>
  );
}
