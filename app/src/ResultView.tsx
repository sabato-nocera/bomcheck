import { useMemo, useState } from 'react';
import {
  COMPONENT_ELEMENTS,
  COMPONENT_LABELS,
  DOCUMENT_ELEMENTS,
  DOCUMENT_LABELS,
  FIELD_STATES,
  PASSING_STATES,
  type CheckResult,
  type ComponentElementId,
  type ComponentResult,
  type Diagnostic,
  type ElementId,
  type FieldResult,
  type FieldState,
} from '@bomcheck/checker/meta';
import { CisaText, GuideToggle, HowTo, Score, StateKey, StatePill, cleanMessage } from './ui';
import { track } from './track';

const PAGE = 50;
const AFFECTED_SHOWN = 10;

const SHORT: Record<ComponentElementId, string> = {
  producer: 'Producer',
  name: 'Name',
  version: 'Version',
  identifiers: 'Identifiers',
  hashValue: 'Hash value',
  hashAlgorithm: 'Hash alg.',
  license: 'License',
  dependencies: 'Dependencies',
};

const LABELS: Record<ElementId, string> = { ...DOCUMENT_LABELS, ...COMPONENT_LABELS };
const fails = (f: FieldResult) => !PASSING_STATES.has(f.state);
const hasProblem = (c: ComponentResult) => COMPONENT_ELEMENTS.some((id) => fails(c.fields[id]));
const componentName = (c: ComponentResult) => `${c.name ?? '(no name)'}${c.version ? ` ${c.version}` : ''}`;
const isDocument = (id: ElementId): id is (typeof DOCUMENT_ELEMENTS)[number] => (DOCUMENT_ELEMENTS as string[]).includes(id);

// ---------------------------------------------------------------- header

function Mark({ ok }: { ok: boolean | null }) {
  const [cls, sym, label] = ok === null ? ['tone-neutral', '–', 'not checked'] : ok ? ['tone-good', '✓', 'passed'] : ['tone-critical', '✗', 'failed'];
  return (
    <span className={`pill ${cls}`} title={label} aria-label={label}>
      {sym}
    </span>
  );
}

/** The three stages on one line. */
export function Stages({ result }: { result: CheckResult }) {
  const json = result.stoppedAt !== 'json';
  const standard = json ? !result.stoppedAt : null;
  const fields = standard ? result.compliant : null;
  return (
    <ol className="stages-inline" aria-label="Stages">
      <li>
        <Mark ok={json} /> 1. JSON
      </li>
      <li>
        <Mark ok={standard} /> 2. CycloneDX 1.7
      </li>
      <li>
        <Mark ok={fields} /> 3. CISA 2026 elements
      </li>
    </ol>
  );
}

/** Badge, scores and stages. */
export function ResultSummary({ result }: { result: CheckResult }) {
  const s = result.scores;
  const satisfied = result.elements.filter((e) => e.total > 0 && e.pass === e.total).length;
  const fix = result.elements.length - satisfied;
  return (
    <div className="summary">
      <div className="summary-top">
        <span className={`badge ${result.compliant ? 'yes' : 'no'}`}>{result.compliant ? '✓ Compliant' : '✗ Not compliant'}</span>
        <Stages result={result} />
      </div>
      {s ? (
        <div className="scores">
          <Score label="CISA compliance" value={s.compliance} sub="values given, declared unknown or withheld" />
          <Score label="Information completeness" value={s.completeness} sub="only values given" />
          <div className="score score-plain">
            <div className="score-value">
              {satisfied}/{result.elements.length}
            </div>
            <div className="score-label">elements satisfied</div>
            <div className="score-sub">{fix === 0 ? 'nothing to fix' : `${fix} to fix`}</div>
          </div>
        </div>
      ) : (
        <p className="small">
          {result.stoppedAt === 'json' ? 'The file could not be read as a JSON object.' : 'The file does not conform to CycloneDX 1.7.'} The CISA elements are checked once
          stages 1 and 2 pass.
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- stopped at stage 1 or 2

function Problem({ d }: { d: Diagnostic }) {
  return (
    <li className="problem">
      <div>
        {d.line !== undefined && (
          <span className="mono muted">
            line {d.line}
            {d.column !== undefined ? `, column ${d.column}` : ''}:{' '}
          </span>
        )}
        <strong>{d.message}</strong>
      </div>
      {d.excerpt !== undefined && (
        <pre className="excerpt" aria-label="The line with the problem">
          {d.excerpt}
          {'\n'}
          {' '.repeat(d.caret ?? 0)}^
        </pre>
      )}
      {d.hint && <div className="small">{d.hint}</div>}
    </li>
  );
}

export function StoppedView({ result }: { result: CheckResult }) {
  const [all, setAll] = useState(false);
  const errors = result.schema.errors;
  const shown = all ? errors : errors.slice(0, 25);
  return (
    <section className="card">
      <h3>{result.stoppedAt === 'json' ? 'Stage 1: the file is not a JSON object' : 'Stage 2: the file does not conform to CycloneDX 1.7'}</h3>
      {result.diagnostics.length > 0 && (
        <ul className="problems">
          {result.diagnostics.map((d, i) => (
            <Problem key={i} d={d} />
          ))}
        </ul>
      )}
      {result.schema.errorCount > 0 && (
        <>
          <h4>
            Schema errors <span className="muted">({result.schema.errorCount})</span>
          </h4>
          <p className="small muted">Line numbers refer to the file you selected. Fixing the first error often removes several later ones.</p>
          <ul className="schema-errors">
            {shown.map((e, i) => (
              <li key={i}>
                <span className="mono muted">{e.line !== undefined ? `line ${e.line}` : 'top level'}</span> <span className="mono">{e.path}</span>: {e.message}
              </li>
            ))}
          </ul>
          {errors.length > 25 && (
            <button className="link" onClick={() => setAll(!all)}>
              {all ? 'Show the first 25' : `Show all ${errors.length}${result.schema.truncated ? ` (of ${result.schema.errorCount})` : ''}`}
            </button>
          )}
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- CISA elements

interface Status {
  tone: string;
  symbol: string;
  text: string;
  ok: boolean;
}

function statusOf(result: CheckResult, id: ElementId): Status {
  if (isDocument(id)) {
    const f = result.document![id];
    const ok = !fails(f);
    const text = f.state === 'asserted' ? f.value ?? 'given' : f.state.replace(/-/g, ' ');
    const sym = f.state === 'asserted' ? '✓' : f.state === 'declared-withheld' ? 'W' : '?';
    return { ok, tone: ok ? (f.state === 'asserted' ? 'tone-good' : 'tone-warning') : 'tone-critical', symbol: ok ? sym : '✗', text };
  }
  const n = result.components.length;
  if (n === 0) return { ok: false, tone: 'tone-critical', symbol: '✗', text: 'no components listed' };
  const bad = result.components.filter((c) => fails(c.fields[id])).length;
  const unknown = result.components.filter((c) => c.fields[id].state === 'declared-unknown').length;
  const withheld = result.components.filter((c) => c.fields[id].state === 'declared-withheld').length;
  if (bad > 0) return { ok: false, tone: 'tone-critical', symbol: '✗', text: `${bad} of ${n} component${n === 1 ? '' : 's'} not satisfied` };
  if (unknown + withheld > 0) {
    const parts = [unknown ? `${unknown} declared unknown` : '', withheld ? `${withheld} declared withheld` : ''].filter(Boolean).join(', ');
    return { ok: true, tone: 'tone-warning', symbol: '?', text: `all ${n} satisfied, ${parts}` };
  }
  return { ok: true, tone: 'tone-good', symbol: '✓', text: `all ${n} given` };
}

function Found({ result, id }: { result: CheckResult; id: ElementId }) {
  const [all, setAll] = useState(false);
  if (isDocument(id)) {
    const f = result.document![id];
    return (
      <div className="found">
        <div className="field-head">
          <StatePill state={f.state} long />
          {f.value && <span className="mono field-value break">{f.value}</span>}
        </div>
        <div className="small muted">
          Given as <span className="mono">{f.form}</span>
          {f.path && (
            <>
              {' '}
              at <span className="mono">{f.path}</span>
            </>
          )}
        </div>
        {(f.messages ?? []).map((m, i) => (
          <div key={i} className="small">
            {cleanMessage(m, LABELS[id])}
          </div>
        ))}
        {id === 'sbomAuthorSignature' && result.signature && (
          <ul className="small signers">
            {result.signature.signers.map((s, i) => (
              <li key={i}>
                {s.ok ? '✓ verified' : s.verifiable ? '✗ not valid' : '✗ not verifiable'}
                {s.algorithm && <> · {s.algorithm}</>}
                {s.fingerprint && (
                  <>
                    {' '}
                    · key <span className="mono break">{s.fingerprint}</span>
                  </>
                )}
                {s.subject && <> · certificate “{s.subject}”</>}
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }
  const failing = result.components.filter((c) => fails(c.fields[id as ComponentElementId]));
  const unknown = result.components.filter((c) => ['declared-unknown', 'declared-withheld'].includes(c.fields[id as ComponentElementId].state));
  const list = failing.length ? failing : unknown;
  const shown = all ? list : list.slice(0, AFFECTED_SHOWN);
  if (result.components.length === 0) return <p className="small">The BOM lists no components. Add the product in metadata.component and its parts in components.</p>;
  return (
    <div className="found">
      {failing.length === 0 && (
        <p className="small">
          Every component satisfies this element
          {unknown.length
            ? `; ${unknown.length} ${unknown.length === 1 ? 'declares' : 'declare'} it unknown or withheld (this counts for compliance, not for completeness):`
            : '.'}
        </p>
      )}
      {list.length > 0 && (
        <ul className="affected small">
          {shown.map((c) => {
            const f = c.fields[id as ComponentElementId];
            return (
              <li key={c.index}>
                <StatePill state={f.state} /> <strong>{componentName(c)}</strong>
                {c.line !== undefined && <span className="muted"> · line {c.line}</span>}
                {fails(f) &&
                  (f.messages ?? []).slice(0, 2).map((m, i) => (
                    <div key={i} className="muted">
                      {cleanMessage(m, LABELS[id])}
                    </div>
                  ))}
              </li>
            );
          })}
        </ul>
      )}
      {list.length > AFFECTED_SHOWN && (
        <button className="link" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${list.length}`}
        </button>
      )}
    </div>
  );
}

function ElementRow({ result, id, open, onToggle, checkSeq }: { result: CheckResult; id: ElementId; open: boolean; onToggle: () => void; checkSeq?: number }) {
  const st = statusOf(result, id);
  return (
    <li className={`element${open ? ' open' : ''}${st.ok ? '' : ' bad'}`}>
      <button className="element-head" aria-expanded={open} onClick={onToggle}>
        <span className={`pill ${st.tone}`} aria-hidden="true">
          {st.symbol}
        </span>
        <span className="element-label">{LABELS[id]}</span>
        <span className="element-status muted break">{st.text}</span>
        <span className="chevron" aria-hidden="true">
          {open ? '▾' : '▸'}
        </span>
      </button>
      {open && (
        <div className="element-body">
          <h4>What bomcheck found</h4>
          <Found result={result} id={id} />
          <h4>{st.ok ? 'What is accepted' : 'How to fix'}</h4>
          <HowTo id={id} />
          <CisaText id={id} checkSeq={checkSeq} />
        </div>
      )}
    </li>
  );
}

export function ElementsTab({ result, checkSeq }: { result: CheckResult; checkSeq?: number }) {
  const [open, setOpen] = useState<ElementId | null>(null);
  const [onlyBad, setOnlyBad] = useState(false);
  const toggle = (id: ElementId) => {
    const next = open === id ? null : id;
    setOpen(next);
    if (next) track('element_opened', { check: checkSeq, element: id });
  };
  const group = (title: string, ids: ElementId[]) => {
    const visible = onlyBad ? ids.filter((id) => !statusOf(result, id).ok) : ids;
    return (
      <>
        <h3 className="group-title">
          {title} <span className="muted small">({ids.filter((id) => statusOf(result, id).ok).length} of {ids.length} satisfied)</span>
        </h3>
        {visible.length === 0 ? (
          <p className="small muted">Nothing to fix here.</p>
        ) : (
          <ul className="elements">
            {visible.map((id) => (
              <ElementRow key={id} result={result} id={id} open={open === id} onToggle={() => toggle(id)} checkSeq={checkSeq} />
            ))}
          </ul>
        )}
      </>
    );
  };
  return (
    <div>
      <div className="tab-tools">
        <label className="checkbox small">
          <input type="checkbox" checked={onlyBad} onChange={(e) => setOnlyBad(e.target.checked)} /> Only elements to fix
        </label>
        <StateKey />
      </div>
      {group('SBOM (document)', [...DOCUMENT_ELEMENTS])}
      {group('Every component', [...COMPONENT_ELEMENTS])}
    </div>
  );
}

// ---------------------------------------------------------------- components

export function ComponentsTab({ result, checkSeq }: { result: CheckResult; checkSeq?: number }) {
  const [show, setShow] = useState<'problems' | 'all'>('problems');
  const [category, setCategory] = useState('all');
  const [type, setType] = useState('all');
  const [stateFilter, setStateFilter] = useState<'all' | FieldState>('all');
  const [elementFilter, setElementFilter] = useState<'all' | ComponentElementId>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<number | null>(null);

  const types = useMemo(() => [...new Set(result.components.map((c) => c.type ?? '(none)'))].sort(), [result]);
  const withProblems = useMemo(() => result.components.filter(hasProblem).length, [result]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return result.components.filter((c) => {
      if (show === 'problems' && !hasProblem(c)) return false;
      if (category !== 'all' && c.category !== category) return false;
      if (type !== 'all' && (c.type ?? '(none)') !== type) return false;
      if (q && !`${c.name ?? ''} ${c.version ?? ''} ${c.bomRef ?? ''} ${c.path}`.toLowerCase().includes(q)) return false;
      if (stateFilter !== 'all') {
        const ids = elementFilter === 'all' ? COMPONENT_ELEMENTS : [elementFilter];
        if (!ids.some((id) => c.fields[id].state === stateFilter)) return false;
      }
      return true;
    });
  }, [result, show, category, type, search, stateFilter, elementFilter]);

  const changeFilter = (name: string, value: string, set: (v: never) => void) => {
    set(value as never);
    setPage(0);
    track('filter_changed', { check: checkSeq, filter: name, value });
  };
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const shown = filtered.slice(page * PAGE, page * PAGE + PAGE);

  return (
    <div>
      <div className="filters">
        <div className="segmented" role="group" aria-label="Which components">
          <button aria-pressed={show === 'problems'} onClick={() => changeFilter('show', 'problems', setShow)}>
            With problems ({withProblems})
          </button>
          <button aria-pressed={show === 'all'} onClick={() => changeFilter('show', 'all', setShow)}>
            All ({result.components.length})
          </button>
        </div>
        <input
          type="search"
          placeholder="Search name, version, bom-ref"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(0);
          }}
          onBlur={() => search && track('filter_changed', { check: checkSeq, filter: 'search', value: search.slice(0, 80) })}
          aria-label="Search components"
        />
        <details className="more-filters">
          <summary>More filters</summary>
          <div className="filters">
            <select value={category} onChange={(e) => changeFilter('category', e.target.value, setCategory)} aria-label="Category">
              <option value="all">All categories</option>
              <option value="software">Software</option>
              <option value="hardware">Hardware</option>
              <option value="ai">AI</option>
              <option value="unknown">No type</option>
            </select>
            <select value={type} onChange={(e) => changeFilter('type', e.target.value, setType)} aria-label="Type">
              <option value="all">All types</option>
              {types.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <select value={stateFilter} onChange={(e) => changeFilter('state', e.target.value, setStateFilter)} aria-label="State">
              <option value="all">Any state</option>
              {FIELD_STATES.map((s) => (
                <option key={s} value={s}>
                  {s.replace(/-/g, ' ')}
                </option>
              ))}
            </select>
            <select value={elementFilter} onChange={(e) => changeFilter('element', e.target.value, setElementFilter)} aria-label="Element">
              <option value="all">in any element</option>
              {COMPONENT_ELEMENTS.map((id) => (
                <option key={id} value={id}>
                  in {COMPONENT_LABELS[id]}
                </option>
              ))}
            </select>
          </div>
        </details>
        <span className="muted small">{filtered.length} shown · select a row for details</span>
      </div>
      {filtered.length === 0 ? (
        <p className="small muted">{show === 'problems' && withProblems === 0 ? 'No component has a problem.' : 'No component matches the filters.'}</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th className="num">Line</th>
                <th>Component</th>
                <th>Type</th>
                {COMPONENT_ELEMENTS.map((id) => (
                  <th key={id} title={COMPONENT_LABELS[id]}>
                    {SHORT[id]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((c) => (
                <ComponentRow
                  key={c.index}
                  c={c}
                  checkSeq={checkSeq}
                  open={open === c.index}
                  onToggle={() => {
                    const next = open === c.index ? null : c.index;
                    setOpen(next);
                    if (next !== null) track('component_expanded', { check: checkSeq, path: c.path });
                  }}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && (
        <div className="pager">
          <button disabled={page === 0} onClick={() => setPage(page - 1)}>
            Previous
          </button>
          <span className="small">
            Page {page + 1} of {pages}
          </span>
          <button disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>
            Next
          </button>
        </div>
      )}
      <h3 className="group-title">Totals per element</h3>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>CISA 2026 element</th>
              <th className="num">Satisfied</th>
              {FIELD_STATES.map((s) => (
                <th key={s} className="num">
                  <StatePill state={s} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {result.elements
              .filter((e) => e.level === 'component')
              .map((e) => (
                <tr key={e.id}>
                  <td>{e.label}</td>
                  <td className="num">
                    {e.pass}/{e.total}
                  </td>
                  {FIELD_STATES.map((s) => (
                    <td key={s} className="num">
                      {e.states[s] || ''}
                    </td>
                  ))}
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ComponentRow({ c, open, onToggle, checkSeq }: { c: ComponentResult; open: boolean; onToggle: () => void; checkSeq?: number }) {
  return (
    <>
      <tr
        className="clickable"
        onClick={onToggle}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onToggle();
          }
        }}
        tabIndex={0}
        aria-expanded={open}
      >
        <td className="num">{c.line ?? ''}</td>
        <td>
          <span className="caret" aria-hidden="true">
            {open ? '▾' : '▸'}
          </span>{' '}
          <strong>{c.name ?? '(no name)'}</strong> {c.version && <span className="muted">{c.version}</span>}
          {c.isTarget && <span className="muted small"> (target)</span>}
        </td>
        <td className="small">{c.type ?? ''}</td>
        {COMPONENT_ELEMENTS.map((id) => (
          <td key={id}>
            <StatePill state={c.fields[id].state} />
          </td>
        ))}
      </tr>
      {open && (
        <tr className="details-row">
          <td colSpan={3 + COMPONENT_ELEMENTS.length}>
            <div className="small mono muted">{c.path}</div>
            <ul className="fields">
              {COMPONENT_ELEMENTS.map((id) => {
                const f = c.fields[id];
                return (
                  <li key={id} className={fails(f) ? 'field-bad' : ''}>
                    <div className="field-head">
                      <span className="field-label">{COMPONENT_LABELS[id]}</span>
                      <StatePill state={f.state} long />
                      {f.value && <span className="mono field-value break">{f.value}</span>}
                    </div>
                    {(f.messages ?? []).map((m, i) => (
                      <div key={i} className="small">
                        {cleanMessage(m, LABELS[id])}
                      </div>
                    ))}
                    {fails(f) && <GuideToggle id={id} checkSeq={checkSeq} />}
                  </li>
                );
              })}
            </ul>
          </td>
        </tr>
      )}
    </>
  );
}
