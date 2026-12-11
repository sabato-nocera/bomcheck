import { useMemo, useState } from 'react';
import {
  COMPONENT_ELEMENTS,
  COMPONENT_LABELS,
  DOCUMENT_ELEMENTS,
  DOCUMENT_LABELS,
  FIELD_STATES,
  type CheckResult,
  type ComponentElementId,
  type ComponentResult,
  type FieldState,
} from '@bomcheck/checker/meta';
import { StateLegend, StatePill, formatBytes } from './ui';
import { track } from './track';

const PAGE = 50;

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

function Mark({ ok }: { ok: boolean | null }) {
  const [cls, sym, label] = ok === null ? ['tone-neutral', '–', 'not checked'] : ok ? ['tone-good', '✓', 'passed'] : ['tone-critical', '✗', 'failed'];
  return (
    <span className={`pill ${cls}`} title={label} aria-label={label}>
      {sym}
    </span>
  );
}

/** The three stages: JSON, CycloneDX 1.7, Data Fields. */
function Stages({ result }: { result: CheckResult }) {
  const json = result.stoppedAt !== 'json';
  const standard = json ? !result.stoppedAt : null;
  const line = (d: { line?: number; message: string }) => (d.line ? `line ${d.line}: ${d.message}` : d.message);
  const jsonProblems = result.stoppedAt === 'json' ? result.diagnostics.map(line) : [];
  const problems: string[] = [];
  if (result.stoppedAt === 'standard') {
    if (!result.schema.valid) problems.push(`${result.schema.errorCount} schema error(s), listed below`);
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
        <Mark ok={standard} /> <strong>2. CycloneDX 1.7</strong>: {standard === null ? 'not checked' : standard ? 'schema and reference checks passed' : 'does not conform'}
        {problems.length > 0 && (
          <ul className="small">
            {problems.map((p, i) => (
              <li key={i}>{p}</li>
            ))}
          </ul>
        )}
      </li>
      <li>
        <Mark ok={standard ? true : null} /> <strong>3. Data Fields</strong>:{' '}
        {standard ? 'checked' : json ? 'outside this assessment until the CycloneDX 1.7 JSON checks pass' : 'not checked'}
      </li>
    </ol>
  );
}

function SchemaErrors({ result }: { result: CheckResult }) {
  if (result.schema.errorCount === 0) return null;
  return (
    <div className="card">
      <h3>Schema errors (CycloneDX 1.7)</h3>
      <p className="small muted">
        {result.schema.errorCount} error(s){result.schema.truncated ? `, first ${result.schema.errors.length} shown` : ''}.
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
    </div>
  );
}

export function ResultView({ result, checkSeq }: { result: CheckResult; checkSeq?: number }) {
  const [category, setCategory] = useState('all');
  const [type, setType] = useState('all');
  const [stateFilter, setStateFilter] = useState<'all' | FieldState>('all');
  const [elementFilter, setElementFilter] = useState<'all' | ComponentElementId>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<number | null>(null);

  const types = useMemo(() => [...new Set(result.components.map((c) => c.type ?? '(none)'))].sort(), [result]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return result.components.filter((c) => {
      if (category !== 'all' && c.category !== category) return false;
      if (type !== 'all' && (c.type ?? '(none)') !== type) return false;
      if (q && !`${c.name ?? ''} ${c.version ?? ''} ${c.bomRef ?? ''} ${c.path}`.toLowerCase().includes(q)) return false;
      if (stateFilter !== 'all') {
        const ids = elementFilter === 'all' ? COMPONENT_ELEMENTS : [elementFilter];
        if (!ids.some((id) => c.fields[id].state === stateFilter)) return false;
      }
      return true;
    });
  }, [result, category, type, search, stateFilter, elementFilter]);

  const changeFilter = (name: string, value: string, set: (v: never) => void) => {
    set(value as never);
    setPage(0);
    track('filter_changed', { check: checkSeq, filter: name, value });
  };

  if (result.stoppedAt || !result.document || !result.assessment) {
    return (
      <div>
        <div className="card">
          <div className="row">
            <div className="grow">
              <h2>Assessment of SBOM Minimum Elements</h2>
              <p className="muted small">
                {formatBytes(result.input.bytes)}, rules {result.tool.rules}.
              </p>
            </div>
            <div>
              <span className="badge no">Data Fields not assessed</span>
            </div>
          </div>
          <Stages result={result} />
        </div>
        <SchemaErrors result={result} />
      </div>
    );
  }
  const document = result.document;
  const { signature, target, fields, linkedBoms } = result.assessment;
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const shown = filtered.slice(page * PAGE, page * PAGE + PAGE);
  const noteCount = result.components.reduce((n, c) => n + c.notes.length, 0);

  return (
    <div>
      <div className="card">
        <div className="row">
          <div className="grow">
            <h2>Assessment of SBOM Minimum Elements</h2>
            <p className="muted small">
              {formatBytes(result.input.bytes)}, {result.stats.components} component(s), rules {result.tool.rules}.
            </p>
          </div>
        </div>
        <dl className="assessment">
          <dt>Target component</dt>
          <dd>{target ? target.name || target.path : 'Unidentified. Component Data for the target remains open.'}</dd>
          <dt>SBOM Author Signature</dt>
          <dd>{signature.presence === 'absent' ? 'Missing. ' : 'Present. '}{signature.detail}</dd>
          <dt>Explicitly Identifying Unknown Information</dt>
          <dd>{fields['declared-unknown']} unknown to the SBOM author · {fields['declared-withheld']} withheld by the SBOM author · {fields.missing} missing without a declaration</dd>
        </dl>
        {linkedBoms.length > 0 && <details open>
          <summary>Referenced SBOMs ({linkedBoms.length})</summary>
          <ul>{linkedBoms.map(link => <li key={link.path}>{link.url} · {link.path} · {link.detail ?? "Not assessed"} {link.file && <strong>{link.file}</strong>}{link.fields && <span> · target {link.target ?? "unidentified"} · {link.fields.missing} missing · {link.fields['declared-unknown']} unknown · {link.fields['declared-withheld']} withheld · signature {link.signature?.presence} ({link.signature?.verification})</span>}</li>)}</ul>
        </details>}
        <Stages result={result} />
      </div>

      <div className="card">
        <h3>SBOM Metadata</h3>
        <StateLegend />
        <table>
          <thead>
            <tr>
              <th>CISA 2026 element</th>
              <th>State</th>
              <th>Given as</th>
              <th>Value</th>
              <th>Details</th>
            </tr>
          </thead>
          <tbody>
            {DOCUMENT_ELEMENTS.map((id) => {
              const f = document[id];
              return (
                <tr key={id}>
                  <td>
                    {DOCUMENT_LABELS[id]}
                  </td>
                  <td>
                    <StatePill state={f.state} long />
                  </td>
                  <td className="mono">{f.form}</td>
                  <td className="mono">{f.value ?? ''}</td>
                  <td className="small">
                    {(f.messages ?? []).map((m, i) => (
                      <div key={i}>{m}</div>
                    ))}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="card">
        <h3>Component Data</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>CISA 2026 element</th>
                <th className="num">Components assessed</th>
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
                      {e.total}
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

      <div className="card">
        <h3>Components</h3>
        <div className="filters">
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
          <span className="muted small">{filtered.length} shown</span>
        </div>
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
      </div>

      {(result.diagnostics.length > 0 || noteCount > 0) && (
        <div className="card">
          <h3>Other findings</h3>
          <ul className="small">
            {result.diagnostics.map((d, i) => (
              <li key={i} className={`diag-${d.severity}`}>
                [{d.severity}] {d.line ? `line ${d.line}: ` : ''}
                {d.message}
              </li>
            ))}
          </ul>
          {noteCount > 0 && <p className="muted small">{noteCount} note(s) on individual components are shown in their details.</p>}
        </div>
      )}
    </div>
  );
}

function ComponentRow({ c, open, onToggle }: { c: ComponentResult; open: boolean; onToggle: () => void }) {
  return (
    <>
      <tr className="clickable" onClick={onToggle} aria-expanded={open}>
        <td className="num">{c.line ?? ''}</td>
        <td>
          <strong>{c.name ?? '(no name)'}</strong> {c.version && <span className="muted">{c.version}</span>}
          {c.isTarget && <span className="muted small"> (target)</span>}
          {c.notes.length > 0 && <span className="muted small"> · {c.notes.length} note(s)</span>}
        </td>
        <td className="small">{c.type ?? ''}</td>
        {COMPONENT_ELEMENTS.map((id) => (
          <td key={id}>
            <StatePill state={c.fields[id].state} />
          </td>
        ))}
      </tr>
      {open && (
        <tr>
          <td />
          <td colSpan={2 + COMPONENT_ELEMENTS.length}>
            <div className="small mono">{c.path}</div>
            <table>
              <tbody>
                {COMPONENT_ELEMENTS.map((id) => {
                  const f = c.fields[id];
                  return (
                    <tr key={id}>
                      <td style={{ width: '13rem' }}>{COMPONENT_LABELS[id]}</td>
                      <td style={{ width: '12rem' }}>
                        <StatePill state={f.state} long />
                      </td>
                      <td className="mono small" style={{ width: '12rem' }}>
                        {f.form}
                      </td>
                      <td className="small">
                        {f.value && <div className="mono">{f.value}</div>}
                        {(f.messages ?? []).map((m, i) => (
                          <div key={i}>{m}</div>
                        ))}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {c.notes.length > 0 && (
              <ul className="messages">
                {c.notes.map((n, i) => (
                  <li key={i} className={`diag-${n.severity}`}>
                    [{n.severity}] {n.message}
                  </li>
                ))}
              </ul>
            )}
          </td>
        </tr>
      )}
    </>
  );
}
