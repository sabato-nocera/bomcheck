import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { RULES_VERSION, BOMCHECK_VERSION, type CheckResult } from '@bomcheck/checker/meta';
import { BUILD, BUILD_LABEL } from './build';
import { checkInWorker } from './check';
import { ComponentsTab, ElementsTab, ResultSummary, StoppedView } from './ResultView';
import { resultSummaryText } from './summaryText';
import { Notice, Spinner, formatBytes, formatTime } from './ui';
import {
  MAX_BOM_BYTES,
  MAX_CHANGE_CHARS,
  MAX_CONVERSATION_BYTES,
  MAX_LINK_CHARS,
  MAX_LLM_CHARS,
  SubmitError,
  encodeEnvelope,
  encodeFile,
  groupLooksValid,
  isWebLink,
  loadSubmitUrl,
  normalizeGroup,
  sendSubmission,
  sha256Hex,
  utf8Length,
  type Envelope,
  type ProducedBy,
  type Receipt,
} from './submit';

type Step = 'idle' | 'checking' | 'saving';
const STEP_LABEL: Record<Step, string> = { idle: '', checking: 'Checking and signing…', saving: 'Saving your submission…' };

const PRODUCED: [ProducedBy, string][] = [
  ['llm', 'Generated or changed by the LLM'],
  ['manual', 'Edited by hand'],
];

/** One saved submission, as shown below the form. */
interface Current {
  n: number;
  receipt: Receipt;
  fileName: string;
  fileBytes: number;
  sha256: string;
  signed?: { sha256: string; bytes: number };
  notSigned?: string[];
  change: string;
  result: CheckResult;
}

/** A checked submission that is not saved yet: kept in memory so that it can be sent again. */
interface Pending {
  envelope: Envelope;
  shown: Omit<Current, 'receipt'>;
}

interface Failure {
  message: string;
  /** Sending the same submission again may work (network, server, busy). */
  retry: boolean;
}

type Tab = 'elements' | 'components';

const RETRYABLE = new Set(['network', 'server', 'busy', 'server-error']);

function newId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

let counter = 0;

export function App() {
  const [submitUrl, setSubmitUrl] = useState<string | null | undefined>(undefined);
  // Kept between checks while the tab is open (in memory only).
  const [group, setGroup] = useState('');
  // Cleared after each saved submission.
  const [file, setFile] = useState<File | null>(null);
  const [inputKey, setInputKey] = useState(0);
  const [change, setChange] = useState('');
  const [producedBy, setProducedBy] = useState<ProducedBy | null>(null);
  // Only for versions produced by the LLM.
  const [llm, setLlm] = useState('');
  const [llmVersion, setLlmVersion] = useState('');
  const [link, setLink] = useState('');
  const [conversation, setConversation] = useState('');

  const [step, setStep] = useState<Step>('idle');
  const [failure, setFailure] = useState<Failure | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [current, setCurrent] = useState<Current | null>(null);
  const [dragging, setDragging] = useState(false);
  const [formOpen, setFormOpen] = useState(true);
  const [tab, setTab] = useState<Tab>('elements');
  const resultRef = useRef<HTMLDivElement>(null);
  const busy = step !== 'idle';

  useEffect(() => {
    void loadSubmitUrl().then(setSubmitUrl);
  }, []);

  /** Any edit makes a failed submission stale: the next attempt checks the form again. */
  const edited = () => {
    if (pending) setPending(null);
    if (failure) setFailure(null);
  };

  const pick = (f: File | null) => {
    edited();
    setFile(f);
    if (f) setFormOpen(true);
  };

  // ---------------------------------------------------------------- validation
  const groupId = normalizeGroup(group);
  const byLlm = producedBy === 'llm';
  const conversationBytes = useMemo(() => utf8Length(conversation), [conversation]);
  const fieldError = {
    group: group.trim() && !groupLooksValid(groupId) ? 'Write your group ID as COLOR_N, for example BLUE_4.' : '',
    file: file && file.size > MAX_BOM_BYTES ? `The file is ${formatBytes(file.size)}; the limit is ${formatBytes(MAX_BOM_BYTES)}.` : '',
    link: byLlm && link.trim() && !isWebLink(link.trim()) ? 'Paste the whole link, starting with https://' : '',
    conversation: byLlm && conversationBytes > MAX_CONVERSATION_BYTES ? `The conversation is ${formatBytes(conversationBytes)}; the limit is ${formatBytes(MAX_CONVERSATION_BYTES)}.` : '',
  };
  const missing = [
    !group.trim() && 'your group ID',
    !file && 'the BOM file',
    !change.trim() && 'what you changed and why',
    !producedBy && 'how this version was produced',
    byLlm && !llm.trim() && 'the LLM',
    byLlm && !llmVersion.trim() && 'the LLM version',
    byLlm && !link.trim() && 'the link to the conversation',
    byLlm && !conversation.trim() && 'the conversation',
  ].filter((x): x is string => !!x);
  const ready = !!submitUrl && missing.length === 0 && !Object.values(fieldError).some(Boolean);

  // ---------------------------------------------------------------- check and save
  const save = async (p: Pending, url: string) => {
    setStep('saving');
    setFailure(null);
    try {
      const receipt = await sendSubmission(url, p.envelope);
      setCurrent({ ...p.shown, receipt });
      setPending(null);
      // A new submission starts empty, except for the group ID.
      setFile(null);
      setInputKey((k) => k + 1);
      setChange('');
      setProducedBy(null);
      setLlm('');
      setLlmVersion('');
      setLink('');
      setConversation('');
      setFormOpen(false);
      setTab('elements');
      requestAnimationFrame(() => resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    } catch (e) {
      const code = e instanceof SubmitError ? e.code : 'server';
      const message = e instanceof Error ? e.message : String(e);
      setPending(RETRYABLE.has(code) ? p : null);
      setFailure({ message, retry: RETRYABLE.has(code) });
    } finally {
      setStep('idle');
    }
  };

  const submit = async () => {
    if (!ready || !file || !producedBy || !submitUrl) return;
    setFailure(null);
    setPending(null);
    setStep('checking');
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const sha256 = await sha256Hex(bytes);
      const out = await checkInWorker({ bytes, sha256 });
      const llmPart = byLlm ? { llm: llm.trim(), llmVersion: llmVersion.trim(), link: link.trim(), conversation } : { llm: '', llmVersion: '', link: '', conversation: '' };
      const envelope = await encodeEnvelope({
        clientId: newId(),
        group: group.trim(),
        form: { change: change.trim(), producedBy, ...llmPart },
        file: await encodeFile(file.name, bytes, sha256),
        signed: out.signed ? { sha256: out.signed.sha256, text: out.signed.text } : null,
        notSigned: out.notSigned ?? null,
        result: out.result,
        summary: out.summary,
        tool: { name: 'bomcheck', version: BOMCHECK_VERSION, rules: RULES_VERSION, build: BUILD },
        summaryText: resultSummaryText(out.result, { name: file.name, bytes: bytes.length, signed: !!out.signed, notSigned: out.notSigned }),
        checkedAt: out.result.checkedAt,
        ms: out.ms,
      });
      const shown: Pending['shown'] = {
        n: ++counter,
        fileName: file.name,
        fileBytes: bytes.length,
        sha256,
        signed: out.signed ? { sha256: out.signed.sha256, bytes: out.signed.bytes } : undefined,
        notSigned: out.notSigned,
        change: change.trim(),
        result: out.result,
      };
      await save({ envelope, shown }, submitUrl);
    } catch (e) {
      setFailure({ message: e instanceof Error ? e.message : String(e), retry: false });
      setStep('idle');
    }
  };

  // ---------------------------------------------------------------- form
  const dropHandlers = {
    onDragOver: (e: DragEvent) => {
      e.preventDefault();
      if (!busy) setDragging(true);
    },
    onDragLeave: () => setDragging(false),
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      setDragging(false);
      if (!busy && e.dataTransfer.files[0]) pick(e.dataTransfer.files[0]);
    },
  };

  const failureBox = failure && (
    <Notice kind="error">
      <strong>Not saved.</strong> {failure.message}
      {failure.retry && pending && submitUrl && (
        <>
          {' '}
          Your result appears once the submission is saved.
          <div className="actions">
            <button className="primary" disabled={busy} onClick={() => void save(pending, submitUrl)}>
              Try again
            </button>
          </div>
        </>
      )}
    </Notice>
  );

  const form = (
    <section className="card" aria-labelledby="check-title">
      <div className="row">
        <h2 id="check-title" className="grow">
          {current ? 'Check and submit a new version' : 'Check and submit a BOM'}
        </h2>
        {current && (
          <button className="link" onClick={() => setFormOpen(false)} disabled={busy}>
            Close
          </button>
        )}
      </div>
      {submitUrl === null && (
        <Notice kind="error">bomcheck is not connected to the course server yet, so BOMs cannot be checked. (The server&rsquo;s address is missing from config.json.)</Notice>
      )}

      <Field id="group" label="Group ID" hint="Your group's colour and number, for example BLUE_4." error={fieldError.group}>
        <input
          id="group"
          type="text"
          className="short"
          autoComplete="off"
          spellCheck={false}
          maxLength={50}
          value={group}
          disabled={busy}
          aria-describedby="group-hint"
          onChange={(e) => {
            edited();
            setGroup(e.target.value);
          }}
        />
      </Field>

      <Field id="bom-file" label="BOM file" error={fieldError.file}>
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
                <span className="muted small dropzone-hint">CycloneDX 1.7 JSON, up to {formatBytes(MAX_BOM_BYTES)}</span>
              </>
            )}
          </label>
          <input key={inputKey} id="bom-file" className="visually-hidden" type="file" accept=".json,application/json" disabled={busy} onChange={(e) => pick(e.target.files?.[0] ?? null)} />
        </div>
      </Field>

      <Field id="change" label="What did you change since your previous check and why?" hint="A sentence or two. If this is your first check, just say so.">
        <textarea
          id="change"
          aria-describedby="change-hint"
          maxLength={MAX_CHANGE_CHARS}
          value={change}
          disabled={busy}
          onChange={(e) => {
            edited();
            setChange(e.target.value);
          }}
        />
      </Field>

      <fieldset className="choices" disabled={busy} aria-describedby="produced-hint">
        <legend>How was this version produced?</legend>
        <p className="hint" id="produced-hint">
          If you changed the LLM&rsquo;s output by hand, submit the LLM&rsquo;s output first, as it is, then submit your edited version.
        </p>
        {PRODUCED.map(([value, label]) => (
          <label key={value} className="radio">
            <input
              type="radio"
              name="produced-by"
              value={value}
              checked={producedBy === value}
              onChange={() => {
                edited();
                setProducedBy(value);
              }}
            />
            {label}
          </label>
        ))}
      </fieldset>

      {byLlm && (
        <div className="llm-part">
          <Field id="llm" label="LLM" hint="For example: ChatGPT, Claude, Gemini.">
            <input
              id="llm"
              type="text"
              className="short"
              maxLength={MAX_LLM_CHARS}
              value={llm}
              disabled={busy}
              aria-describedby="llm-hint"
              onChange={(e) => {
                edited();
                setLlm(e.target.value);
              }}
            />
          </Field>

          <Field id="llm-version" label="LLM version" hint="The model shown in the LLM, for example GPT-5.">
            <input
              id="llm-version"
              type="text"
              className="short"
              maxLength={MAX_LLM_CHARS}
              value={llmVersion}
              disabled={busy}
              aria-describedby="llm-version-hint"
              onChange={(e) => {
                edited();
                setLlmVersion(e.target.value);
              }}
            />
          </Field>

          <Field id="link" label="Link to the LLM conversation" hint="The conversation's share link, starting with https://" error={fieldError.link}>
            <input
              id="link"
              type="url"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              maxLength={MAX_LINK_CHARS}
              value={link}
              disabled={busy}
              aria-describedby="link-hint"
              onChange={(e) => {
                edited();
                setLink(e.target.value);
              }}
            />
          </Field>

          <Field
            id="conversation"
            label="The LLM conversation"
            hint={`Copy the whole conversation so far and paste it here, not only the latest messages.${conversation ? ` (${formatBytes(conversationBytes)})` : ''}`}
            error={fieldError.conversation}
          >
            <textarea
              id="conversation"
              className="tall"
              aria-describedby="conversation-hint"
              value={conversation}
              disabled={busy}
              onChange={(e) => {
                edited();
                setConversation(e.target.value);
              }}
            />
          </Field>
        </div>
      )}

      <div className="actions">
        <button className="primary" disabled={busy || !ready} onClick={() => void submit()}>
          Check and submit
        </button>
        {busy ? (
          <Spinner label={STEP_LABEL[step]} />
        ) : missing.length > 0 ? (
          <span className="muted small">Still needed: {missing.join(', ')}.</span>
        ) : (
          groupLooksValid(groupId) && (
            <span className="small">
              You are submitting as <strong>{groupId}</strong>.
            </span>
          )
        )}
      </div>
      {failureBox}
    </section>
  );

  // ---------------------------------------------------------------- page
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
              Check and submit a new version
            </button>
            <span className="muted small">or drop a file here</span>
          </div>
        )}

        {current && (
          <div ref={resultRef} className="result-anchor">
            <section className="card">
              <h2>
                Result <span className="muted small">· {formatTime(current.receipt.receivedAt)}</span>
              </h2>
              <Notice kind="success">
                Saved as submission <strong>#{current.receipt.seq}</strong> for <strong>{current.receipt.group}</strong> at {new Date(current.receipt.receivedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.
              </Notice>
              <p className="small break">
                <strong>{current.fileName}</strong> · {formatBytes(current.fileBytes)} · <span className="muted">change:</span> {current.change}
              </p>
              {current.signed && <p className="small signed-note">✓ Signed by bomcheck. The signed copy is stored with your submission.</p>}
              {current.notSigned && (
                <Notice kind="info">
                  <strong>Not signed.</strong> {current.notSigned[0]}
                  {current.notSigned.length > 1 && (
                    <ul className="small">
                      {current.notSigned.slice(1).map((m, i) => (
                        <li key={i}>{m}</li>
                      ))}
                    </ul>
                  )}
                </Notice>
              )}
              <ResultSummary result={current.result} />
              <details className="small muted">
                <summary>File details</summary>
                <p className="mono break">your file: sha256 {current.sha256}</p>
                {current.signed && <p className="mono break">signed copy: sha256 {current.signed.sha256}</p>}
                <p>
                  rules {current.result.tool.rules} · build {BUILD_LABEL}
                </p>
              </details>
            </section>

            {current.result.stoppedAt || !current.result.document ? (
              <StoppedView key={current.n} result={current.result} />
            ) : (
              <section className="card tabs-card">
                <div className="tabs" role="tablist">
                  {(
                    [
                      ['elements', 'CISA elements'],
                      ['components', `Components (${current.result.components.length})`],
                    ] as [Tab, string][]
                  ).map(([id, label]) => (
                    <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
                      {label}
                    </button>
                  ))}
                </div>
                {tab === 'elements' && <ElementsTab key={current.n} result={current.result} />}
                {tab === 'components' && <ComponentsTab key={current.n} result={current.result} />}
              </section>
            )}
          </div>
        )}
      </main>
      <footer className="page-foot small muted">
        bomcheck {BOMCHECK_VERSION} · rules {RULES_VERSION} · build {BUILD_LABEL}
      </footer>
    </>
  );
}

function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {hint && (
        <p className="hint" id={`${id}-hint`}>
          {hint}
        </p>
      )}
      {children}
      {error && (
        <p className="field-error small" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
