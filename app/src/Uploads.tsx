import { useEffect, useRef, useState } from 'react';
import { COMPONENT_LABELS, DOCUMENT_LABELS, RULES_VERSION, type CheckResult } from '@bomcheck/checker/meta';
import { downloadBom, downloadResult, groupUploads, profilesById, submitUpload, type Profile, type Upload } from './api';
import { MAX_BYTES, MAX_GZ_BYTES, checkInWorker, gzip, sha256Hex, type CheckOutcome } from './check';
import { supabase, errorText } from './supabase';
import { ResultView } from './ResultView';
import { Notice, Spinner, StatePill, downloadBlob, formatBytes, formatTime } from './ui';
import { track } from './track';

type Step = 'idle' | 'hashing' | 'checking' | 'compressing' | 'uploading' | 'done' | 'error';
const STEP_LABEL: Record<Step, string> = {
  idle: '',
  hashing: 'Reading the file…',
  checking: 'Checking…',
  compressing: 'Compressing…',
  uploading: 'Submitting…',
  done: '',
  error: '',
};

export function UploadPanel({ onSubmitted }: { onSubmitted: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState('');
  const [step, setStep] = useState<Step>('idle');
  const [error, setError] = useState('');
  const [outcome, setOutcome] = useState<CheckOutcome | null>(null);
  const [uploadId, setUploadId] = useState<string | null>(null);
  const [official, setOfficial] = useState<Upload | null>(null);
  const pending = useRef<{ file: File; gz: Blob; sha256: string; outcome: CheckOutcome } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const busy = step !== 'idle' && step !== 'done' && step !== 'error';

  // Wait for the official re-check of the latest submission.
  useEffect(() => {
    if (!uploadId) return;
    let stopped = false;
    const started = Date.now();
    const poll = async () => {
      if (stopped) return;
      const { data } = await supabase.from('uploads').select('*').eq('id', uploadId).maybeSingle();
      const u = data as Upload | null;
      if (u && (u.status === 'verified' || u.status === 'failed')) {
        setOfficial(u);
        onSubmitted();
        return;
      }
      if (Date.now() - started < 45 * 60 * 1000) window.setTimeout(poll, 15000);
    };
    const t = window.setTimeout(poll, 15000);
    return () => {
      stopped = true;
      window.clearTimeout(t);
    };
  }, [uploadId, onSubmitted]);

  const submitPending = async () => {
    const p = pending.current;
    if (!p) return;
    setStep('uploading');
    try {
      const { id } = await submitUpload({
        file: p.file,
        gz: p.gz,
        sha256: p.sha256,
        note,
        summary: p.outcome.summary,
        rules: RULES_VERSION,
        ms: p.outcome.ms,
        specVersion: p.outcome.result.input.specVersion,
      });
      pending.current = null;
      setUploadId(id);
      setOutcome(p.outcome);
      setStep('done');
      track('upload_submitted', { upload: id, compliance: p.outcome.result.scores.compliance, completeness: p.outcome.result.scores.completeness });
      onSubmitted();
    } catch (e) {
      setError(errorText(e));
      setStep('error');
      track('upload_failed', { message: errorText(e).slice(0, 300) });
    }
  };

  const start = async () => {
    if (!file) return;
    setError('');
    setOutcome(null);
    setUploadId(null);
    setOfficial(null);
    if (file.size > MAX_BYTES) {
      setError(`The file is ${formatBytes(file.size)}; the limit is ${formatBytes(MAX_BYTES)}.`);
      setStep('error');
      track('upload_rejected', { reason: 'too-large', bytes: file.size });
      return;
    }
    try {
      track('check_started', { file: file.name, bytes: file.size });
      setStep('hashing');
      const sha256 = await sha256Hex(file);
      setStep('checking');
      const result = await checkInWorker(file, sha256);
      track('check_finished', { ms: result.ms, compliance: result.result.scores.compliance, completeness: result.result.scores.completeness, compliant: result.result.compliant });
      setStep('compressing');
      const gz = await gzip(file);
      if (gz.size > MAX_GZ_BYTES) throw new Error(`Even compressed, the file is ${formatBytes(gz.size)}; the limit is ${formatBytes(MAX_GZ_BYTES)}.`);
      pending.current = { file, gz, sha256, outcome: result };
      await submitPending();
    } catch (e) {
      setError(errorText(e));
      setStep('error');
      track('check_error', { message: errorText(e).slice(0, 300) });
    }
  };

  const result: CheckResult | undefined = outcome?.result;

  return (
    <>
      <div className="card">
        <h2>Check a BOM</h2>
        <p className="muted small">CycloneDX 1.7 JSON, up to 100 MB. Every check is recorded for your group.</p>
        <label htmlFor="bom-file">BOM file</label>
        <input
          id="bom-file"
          ref={inputRef}
          type="file"
          accept=".json,application/json"
          disabled={busy}
          onChange={(e) => {
            const f = e.target.files?.[0] ?? null;
            setFile(f);
            pending.current = null;
            if (f) track('file_selected', { file: f.name, bytes: f.size, type: f.type });
          }}
        />
        <label htmlFor="note">What did you change since the previous upload? (one sentence, required)</label>
        <textarea id="note" maxLength={500} value={note} disabled={busy} onChange={(e) => setNote(e.target.value)} />
        <div className="actions">
          <button className="primary" disabled={busy || !file || !note.trim()} onClick={() => void start()}>
            Check and submit
          </button>
          {step === 'error' && pending.current && (
            <button disabled={busy} onClick={() => void submitPending()}>
              Retry submission
            </button>
          )}
          {busy && <Spinner label={STEP_LABEL[step]} />}
        </div>
        {error && <Notice kind="error">{error}</Notice>}
        {step === 'done' && !official && (
          <Notice>Submitted. The official re-check usually finishes within a few minutes; it will appear here and in the history.</Notice>
        )}
        {official?.status === 'verified' && official.verified_summary && (
          <Notice kind="success">
            Official result: CISA compliance {official.verified_summary.compliance.toFixed(1)}, information completeness{' '}
            {official.verified_summary.completeness.toFixed(1)}, {official.verified_summary.compliant ? 'compliant' : 'not compliant'}.
          </Notice>
        )}
        {official?.status === 'failed' && <Notice kind="error">The official re-check failed: {official.verify_error ?? 'unknown error'}.</Notice>}
      </div>
      {result && <ResultView result={result} official={false} uploadId={uploadId ?? undefined} />}
    </>
  );
}

// ---------------------------------------------------------------- history

export function History({ groupId, refresh }: { groupId: string; refresh: number }) {
  const [uploads, setUploads] = useState<Upload[] | null>(null);
  const [names, setNames] = useState<Map<string, Profile>>(new Map());
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    groupUploads(groupId)
      .then(async (u) => {
        if (!live) return;
        setUploads(u);
        setNames(await profilesById(u.map((x) => x.user_id)));
      })
      .catch((e) => setError(errorText(e)));
    return () => {
      live = false;
    };
  }, [groupId, refresh]);

  if (error) return <Notice kind="error">{error}</Notice>;
  if (!uploads) return <Spinner label="Loading history…" />;
  const open = uploads.find((u) => u.id === openId);
  if (open) {
    return (
      <div>
        <button className="link" onClick={() => setOpenId(null)}>
          ← Back to the history
        </button>
        <UploadDetail upload={open} uploader={names.get(open.user_id)?.full_name} />
      </div>
    );
  }
  return (
    <div className="card">
      <h2>Group history</h2>
      {uploads.length === 0 ? <p className="muted">No uploads yet.</p> : <UploadTable uploads={uploads} names={names} onOpen={(id) => {
        setOpenId(id);
        track('upload_opened', { upload: id });
      }} />}
    </div>
  );
}

export function UploadTable({
  uploads,
  names,
  groups,
  onOpen,
}: {
  uploads: Upload[];
  names: Map<string, Profile>;
  groups?: Map<string, string>;
  onOpen: (id: string) => void;
}) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Time</th>
            {groups && <th>Group</th>}
            <th>By</th>
            <th>Note</th>
            <th className="num">Compliance</th>
            <th className="num">Completeness</th>
            <th>Compliant</th>
            <th>Status</th>
            <th className="num">Size</th>
          </tr>
        </thead>
        <tbody>
          {uploads.map((u) => {
            const s = u.verified_summary ?? u.client_summary;
            return (
              <tr key={u.id} className="clickable" onClick={() => onOpen(u.id)}>
                <td className="small">{formatTime(u.created_at)}</td>
                {groups && <td>{u.group_id ? groups.get(u.group_id) ?? '?' : ''}</td>}
                <td>{names.get(u.user_id)?.full_name ?? ''}</td>
                <td className="small" style={{ maxWidth: '22rem' }}>
                  {u.note}
                </td>
                <td className="num">{s ? s.compliance.toFixed(1) : ''}</td>
                <td className="num">{s ? s.completeness.toFixed(1) : ''}</td>
                <td>{s ? (s.compliant ? 'yes' : 'no') : ''}</td>
                <td className="small">{u.status === 'verified' ? 'official' : u.status === 'failed' ? 'check failed' : 'browser only, pending'}</td>
                <td className="num small">{formatBytes(u.bytes)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function UploadDetail({ upload, uploader, groupName, staff = false }: { upload: Upload; uploader?: string; groupName?: string; staff?: boolean }) {
  const [result, setResult] = useState<CheckResult | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setResult(null);
    setError('');
    if (!upload.result_path) return;
    setLoading(true);
    downloadResult(upload)
      .then((r) => setResult(r ?? null))
      .catch((e) => setError(errorText(e)))
      .finally(() => setLoading(false));
  }, [upload]);

  const s = upload.verified_summary ?? upload.client_summary;
  const d = upload.diff;
  return (
    <div>
      <div className="card">
        <h2>Upload of {formatTime(upload.created_at)}</h2>
        <p>
          {groupName && (
            <>
              Group <strong>{groupName}</strong> ·{' '}
            </>
          )}
          by <strong>{uploader ?? '?'}</strong> · {upload.file_name ?? ''} · {formatBytes(upload.bytes)}
        </p>
        <p>
          <em>{upload.note}</em>
        </p>
        <p className="small muted mono">sha256 {upload.sha256}</p>
        {staff && (
          <p className="small muted">
            IP {upload.ip ?? '?'} · {upload.user_agent ?? ''}
          </p>
        )}
        {upload.status !== 'verified' && s && (
          <Notice>
            {upload.status === 'failed' ? `The official re-check failed: ${upload.verify_error ?? 'unknown error'}. ` : 'The official re-check is pending. '}
            Browser result: CISA compliance {s.compliance.toFixed(1)}, information completeness {s.completeness.toFixed(1)}.
          </Notice>
        )}
        {upload.verified_summary && upload.client_summary && upload.verified_summary.compliance !== upload.client_summary.compliance && (
          <Notice>
            The browser computed CISA compliance {upload.client_summary.compliance.toFixed(1)}; the official check computed {upload.verified_summary.compliance.toFixed(1)}.
          </Notice>
        )}
        {staff && (
          <div className="actions">
            <button
              onClick={() =>
                void downloadBom(upload)
                  .then((b) => downloadBlob(`${upload.id}.json.gz`, b))
                  .catch((e) => setError(errorText(e)))
              }
            >
              Download the submitted file (.json.gz)
            </button>
          </div>
        )}
      </div>
      {d && <DiffView diff={d} />}
      {loading && <Spinner label="Loading the official result…" />}
      {error && <Notice kind="error">{error}</Notice>}
      {result && <ResultView result={result} official uploadId={upload.id} />}
    </div>
  );
}

function DiffView({ diff }: { diff: NonNullable<Upload['diff']> }) {
  const [c0, c1] = diff.scores.compliance;
  const [p0, p1] = diff.scores.completeness;
  const label = (el: string) => (DOCUMENT_LABELS as Record<string, string>)[el] ?? (COMPONENT_LABELS as Record<string, string>)[el] ?? el;
  return (
    <div className="card">
      <h3>Compared with the previous upload of the group</h3>
      <p>
        CISA compliance {c0.toFixed(1)} → {c1.toFixed(1)} · information completeness {p0.toFixed(1)} → {p1.toFixed(1)} · schema errors {diff.schemaErrors[0]} →{' '}
        {diff.schemaErrors[1]} · {diff.improved} field(s) improved, {diff.worsened} worsened · components added {diff.componentsAdded.length}, removed{' '}
        {diff.componentsRemoved.length}
      </p>
      {diff.changes.length > 0 && (
        <details>
          <summary>Field changes ({diff.changes.length + (diff.changesTruncated ?? 0)})</summary>
          <div className="table-wrap" style={{ maxHeight: '22rem' }}>
            <table>
              <thead>
                <tr>
                  <th>Component</th>
                  <th>Element</th>
                  <th>Before</th>
                  <th>After</th>
                </tr>
              </thead>
              <tbody>
                {diff.changes.map((ch, i) => (
                  <tr key={i}>
                    <td className="small">{ch.component ?? 'SBOM metadata'}</td>
                    <td className="small">{label(ch.element)}</td>
                    <td>
                      <StatePill state={ch.from} long /> <span className="mono small">{ch.fromForm}</span>
                    </td>
                    <td>
                      <StatePill state={ch.to} long /> <span className="mono small">{ch.toForm}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
      {(diff.componentsAdded.length > 0 || diff.componentsRemoved.length > 0) && (
        <details>
          <summary>Components added or removed</summary>
          <p className="small">Added: {diff.componentsAdded.join(', ') || 'none'}</p>
          <p className="small">Removed: {diff.componentsRemoved.join(', ') || 'none'}</p>
        </details>
      )}
    </div>
  );
}
