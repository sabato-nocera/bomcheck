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
  type DocumentElementId,
  type ElementId,
  type FieldResult,
  type FieldState,
} from '@bomcheck/checker/meta';
import { GuideToggle, Score, StateKey, StatePill, cleanMessage, formatBytes } from './ui';
import { track } from './track';

const PAGE = 50;
const AFFECTED_SHOWN = 8;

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

function Mark({ ok }: { ok: boolean | null }) {
  const [cls, sym, label] = ok === null ? ['tone-neutral', '–', 'not checked'] : ok ? ['tone-good', '✓', 'passed'] : ['tone-critical', '✗', 'failed'];
  return (
    <span className={`pill ${cls}`} title={label} aria-label={label}>
      {sym}
    </span>
  );
}

/** The three stages: JSON, CycloneDX 1.7, CISA 2026 data fields. */
function Stages({ result }: { result: CheckResult }) {
  const json = result.stoppedAt !== 'json';
  const standard = json ? !result.stoppedAt : null;
  const line = (d: { line?: number; message: string }) => (d.line ? `Line ${d.line}: ${d.message}` : d.message);
  const jsonProblems = result.stoppedAt === 'json' ? result.diagnostics.map(line) : [];
  const problems: string[] = [];
  if (result.stoppedAt === 'standard') {
    if (!result.schema.valid) problems.push(`${result.schema.errorCount} schema error(s), listed below.`);
    for (const d of result.diagnostics) problems.push(line(d));
  }
  return (
    <ol className="stages">
      <li>
        <Mark ok={json} /> <strong>1. JSON</strong>: {json ? 'valid JSON object' : 'not a valid JSON object'}
        {jsonProblems.length > 0 && (
          <ul className="small">
            {jsonProblems.map((p, i) => (
              <li key={i}>{p}</li>
            ))}
          </ul>
        )}
      </li>
      <li>
        <Mark ok={standard} /> <strong>2. CycloneDX 1.7</strong>: {standard === null ? 'not checked' : standard ? 'conforms to the schema and the standard' : 'does not conform'}
        {problems.length > 0 && (
          <ul className="small">
            {problems.map((p, i) => (
              <li key={i}>{p}</li>
            ))}
          </ul>
        )}
      </li>
      <li>
        <Mark ok={standard ? result.compliant : null} /> <strong>3. CISA 2026 data fields</strong>:{' '}
        {standard
          ? result.compliant
            ? 'every element satisfied'
            : 'some elements not satisfied, see “To fix”'
          : json
            ? 'not checked, because the file does not conform to CycloneDX 1.7'
            : 'not checked'}
      </li>
    </ol>
  );
}

function SchemaErrors({ result }: { result: CheckResult }) {
  if (result.schema.errorCount === 0) return null;
  return (
    <section className="card">
      <h3>Schema errors (CycloneDX 1.7)</h3>
      <p className="small muted">
        {result.schema.errorCount} error(s){result.schema.truncated ? `, first ${result.schema.errors.length} shown` : ''}. Fix these first: the CISA data fields
        are checked only once the file conforms to CycloneDX 1.7.
      </p>
      <div className="table-wrap" style={{ maxHeight: '24rem' }}>
        <table>
          <thead>
            <tr>
              <th className="num">Line</th>
              <th>Location</th>
              <th>Problem</th>
            </tr>
          </thead>
          <tbody>
            {result.schema.errors.map((e, i) => (
              <tr key={i}>
                <td className="num">{e.line ?? ''}</td>
                <td className="mono">{e.path}</td>
                <td>{e.message}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** The elements that are not satisfied, each with the items concerned and the guidance. */
function ToFix({ result, checkSeq }: { result: CheckResult; checkSeq?: number }) {
  const docItems = DOCUMENT_ELEMENTS.filter((id) => fails(result.document![id]));
  const compItems = COMPONENT_ELEMENTS.map((id) => ({ id, affected: result.components.filter((c) => fails(c.fields[id])) })).filter((x) => x.affected.length > 0);
  const noComponents = result.components.length === 0;
  const count = docItems.length + compItems.length + (noComponents ? 1 : 0);

  if (count === 0) {
    return (
      <div className="tofix tofix-done">
        <strong>Nothing to fix.</strong> Every CISA 2026 element is satisfied for the document and for every component.
      </div>
    );
  }
  return (
    <div className="tofix">
      <h3>
        To fix <span className="muted">({count} element{count === 1 ? '' : 's'})</span>
      </h3>
      <ul className="tofix-list">
        {noComponents && (
          <li>
            <div className="tofix-head">
              <strong>Components</strong> <StatePill state="missing" long />
            </div>
            <p className="small">The BOM lists no components, so none of the eight component elements can be satisfied. Add the target in metadata.component and its parts in components.</p>
          </li>
        )}
        {docItems.map((id) => {
          const f = result.document![id];
          return (
            <li key={id}>
              <div className="tofix-head">
                <strong>{DOCUMENT_LABELS[id]}</strong> <StatePill state={f.state} long />
              </div>
              {(f.messages ?? []).map((m, i) => (
                <p key={i} className="small">
                  {cleanMessage(m, DOCUMENT_LABELS[id])}
                </p>
              ))}
              <GuideToggle id={id} checkSeq={checkSeq} />
            </li>
          );
        })}
        {compItems.map(({ id, affected }) => (
          <li key={id}>
            <div className="tofix-head">
              <strong>{COMPONENT_LABELS[id]}</strong>{' '}
              <span className="small muted">
                {affected.length} of {result.components.length} component{result.components.length === 1 ? '' : 's'}
              </span>
            </div>
            <ul className="affected small">
              {affected.slice(0, AFFECTED_SHOWN).map((c) => {
                const f = c.fields[id];
                return (
                  <li key={c.index}>
                    <StatePill state={f.state} /> <strong>{componentName(c)}</strong>
                    {c.line ? <span className="muted"> (line {c.line})</span> : null}
                    {(f.messages ?? []).slice(0, 2).map((m, i) => (
                      <div key={i} className="muted">
                        {cleanMessage(m, COMPONENT_LABELS[id])}
                      </div>
                    ))}
                  </li>
                );
              })}
            </ul>
            {affected.length > AFFECTED_SHOWN && (
              <p className="small muted">…and {affected.length - AFFECTED_SHOWN} more: see the Components table below.</p>
            )}
            <GuideToggle id={id} checkSeq={checkSeq} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function DocumentFields({ result, checkSeq }: { result: CheckResult; checkSeq?: number }) {
  const document = result.document!;
  return (
    <ul className="fields">
      {DOCUMENT_ELEMENTS.map((id: DocumentElementId) => {
        const f = document[id];
        return (
          <li key={id} className={fails(f) ? 'field-bad' : ''}>
            <div className="field-head">
              <span className="field-label">{DOCUMENT_LABELS[id]}</span>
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
                {cleanMessage(m, DOCUMENT_LABELS[id])}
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
                        · key fingerprint <span className="mono break">{s.fingerprint}</span>
                      </>
                    )}
                    {s.subject && <> · certificate “{s.subject}”</>}
                  </li>
                ))}
              </ul>
            )}
            <GuideToggle id={id} checkSeq={checkSeq} satisfied={!fails(f)} />
          </li>
        );
      })}
    </ul>
  );
}

export function ResultView({ result, checkSeq }: { result: CheckResult; checkSeq?: number }) {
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

  if (result.stoppedAt || !result.document || !result.scores) {
    return (
      <div>
        <section className="card">
          <div className="row">
            <div className="grow">
              <h2>Result</h2>
              <p className="muted small">
                {formatBytes(result.input.bytes)} · rules {result.tool.rules}
              </p>
            </div>
            <span className="badge no">✗ Not compliant</span>
          </div>
          <Stages result={result} />
        </section>
        <SchemaErrors result={result} />
      </div>
    );
  }
  const scores = result.scores;
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const shown = filtered.slice(page * PAGE, page * PAGE + PAGE);

  return (
    <div>
      <section className="card">
        <div className="row">
          <div className="grow">
            <h2>Result</h2>
            <p className="muted small">
              {formatBytes(result.input.bytes)} · {result.stats.components} component(s) · rules {result.tool.rules}
            </p>
          </div>
          <span className={`badge ${result.compliant ? 'yes' : 'no'}`}>{result.compliant ? '✓ Compliant' : '✗ Not compliant'}</span>
        </div>
        <div className="scores">
          <Score label="CISA compliance" value={scores.compliance} sub="asserted and declared-unknown values count" />
          <Score label="Information completeness" value={scores.completeness} sub="only asserted values count" />
        </div>
        <Stages result={result} />
        <ToFix result={result} checkSeq={checkSeq} />
        <StateKey />
      </section>

      <section className="card">
        <h3>SBOM data (document level)</h3>
        <DocumentFields result={result} checkSeq={checkSeq} />
      </section>

      <section className="card">
        <h3>Component data: totals</h3>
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
      </section>

      <section className="card">
        <h3>Components</h3>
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
          <span className="muted small">{filtered.length} shown · click a row for details</span>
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
      </section>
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
