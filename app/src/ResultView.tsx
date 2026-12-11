import { useMemo, useState } from 'react';
import {
  COMPONENT_ELEMENTS,
  COMPONENT_LABELS,
  DOCUMENT_ELEMENTS,
  DOCUMENT_LABELS,
  FIELD_STATES,
  UNSCORED,
  type CheckResult,
  type ComponentElementId,
  type ComponentResult,
  type FieldState,
} from '@bomcheck/checker/meta';
import { Score, StateLegend, StatePill, formatBytes } from './ui';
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

function reasons(r: CheckResult): string[] {
  const out: string[] = [];
  if (!r.input.parsed) out.push('the file is not valid JSON');
  if (r.input.parsed && !r.schema.valid) out.push(`${r.schema.errorCount} schema error(s)`);
  if (r.input.specVersion !== '1.7') out.push(`specVersion is ${r.input.specVersion ? `"${r.input.specVersion}"` : 'missing'}`);
  if (r.stats.components === 0 && r.input.parsed) out.push('no components');
  for (const e of r.elements) if (e.scored && e.pass < e.total) out.push(`${e.label}: ${e.total - e.pass} of ${e.total} not satisfied`);
  return out;
}

export function ResultView({ result, official, uploadId }: { result: CheckResult; official: boolean; uploadId?: string }) {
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
    track('filter_changed', { upload: uploadId, filter: name, value });
  };

  if (!result.input.parsed) {
    return (
      <div className="card">
        <h2>Result</h2>
        <p className="badge no">Not compliant</p>
        {result.diagnostics.map((d, i) => (
          <p key={i} className={`diag-${d.severity}`}>
            {d.line ? `Line ${d.line}: ` : ''}
            {d.message}
          </p>
        ))}
      </div>
    );
  }

  const why = reasons(result);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const shown = filtered.slice(page * PAGE, page * PAGE + PAGE);
  const noteCount = result.components.reduce((n, c) => n + c.notes.length, 0);

  return (
    <div>
      <div className="card">
        <div className="row">
          <div className="grow">
            <h2>Result</h2>
            <p className="muted small">
              {official ? 'Official result (verified by the server).' : 'Result computed in your browser; the official check follows.'} {formatBytes(result.input.bytes)},{' '}
              {result.stats.components} component(s), rules {result.tool.rules}.
            </p>
          </div>
          <div>
            <span className={`badge ${result.compliant ? 'yes' : 'no'}`}>{result.compliant ? '✓ Compliant' : '✗ Not compliant'}</span>
          </div>
        </div>
        <div className="scores">
          <Score label="CISA compliance" value={result.scores.compliance} sub="asserted, declared unknown and withheld count" />
          <Score label="Information completeness" value={result.scores.completeness} sub="only asserted values count" />
        </div>
        {why.length > 0 && (
          <details className="small" style={{ marginTop: '0.6rem' }}>
            <summary>Not satisfied ({why.length})</summary>
            <ul>
              {why.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </details>
        )}
      </div>

      <div className="card">
        <h3>JSON schema (CycloneDX 1.7)</h3>
        {result.schema.valid ? (
          <p>
            <StatePill state="asserted" long /> valid
          </p>
        ) : (
          <>
            <p>
              <StatePill state="invalid" long /> {result.schema.errorCount} error(s){result.schema.truncated ? ` (first ${result.schema.errors.length} shown)` : ''}
            </p>
            <div className="table-wrap" style={{ maxHeight: '18rem' }}>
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
          </>
        )}
      </div>

      <div className="card">
        <h3>SBOM metadata</h3>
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
              const f = result.document[id];
              return (
                <tr key={id}>
                  <td>
                    {DOCUMENT_LABELS[id]}
                    {UNSCORED.has(id) && <div className="muted small">required by CISA; not scored in this course</div>}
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
            onBlur={() => search && track('filter_changed', { upload: uploadId, filter: 'search', value: search.slice(0, 80) })}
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
                    if (next !== null) track('component_expanded', { upload: uploadId, path: c.path });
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
