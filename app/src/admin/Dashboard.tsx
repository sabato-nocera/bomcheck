import { useMemo, useState } from 'react';
import {
  COMPONENT_ELEMENTS,
  COMPONENT_LABELS,
  DOCUMENT_ELEMENTS,
  DOCUMENT_LABELS,
  FIELD_STATES,
  PASSING_STATES,
  UNSCORED,
  type StoredSummary,
} from '@bomcheck/checker/meta';
import type { Upload } from '../api';
import { STATE_INFO, StatePill } from '../ui';
import { ScoreTimeline, SeriesLegend, ShadeLegend, shade, type TimelinePoint } from './charts';
import { aggregate, profileMap, type AdminData } from './data';
import { CompletenessBars } from './bars';

type Range = 'all' | '7' | '30';
type Measure = 'pass' | 'asserted';
type Breakdown = 'category' | 'type';
type Source = 'latest' | 'all';

const ELEMENTS = [...DOCUMENT_ELEMENTS, ...COMPONENT_ELEMENTS];
const LABEL: Record<string, string> = { ...DOCUMENT_LABELS, ...COMPONENT_LABELS };

export function Dashboard({ data }: { data: AdminData }) {
  const [range, setRange] = useState<Range>('all');
  const [groupFilter, setGroupFilter] = useState('all');
  const [measure, setMeasure] = useState<Measure>('pass');
  const [breakdown, setBreakdown] = useState<Breakdown>('type');
  const [source, setSource] = useState<Source>('latest');
  const [tableView, setTableView] = useState(false);

  const people = useMemo(() => profileMap(data.profiles), [data]);
  const groups = useMemo(() => [...data.groups].sort((a, b) => a.name.localeCompare(b.name)), [data]);

  // Filters scope everything below them.
  const since = range === 'all' ? 0 : data.loadedAt - Number(range) * 86400e3;
  const inScope = (u: Upload) => new Date(u.created_at).getTime() >= since && (groupFilter === 'all' || u.group_id === groupFilter);
  const scoped = data.uploads.filter(inScope);
  const official = scoped.filter((u) => u.status === 'verified' && u.verified_summary);
  const shownGroups = groups.filter((g) => groupFilter === 'all' || g.id === groupFilter);

  const latestByGroup = new Map<string, Upload>();
  for (const u of official) if (u.group_id) latestByGroup.set(u.group_id, u); // uploads are in time order
  const sourceUploads = source === 'latest' ? [...latestByGroup.values()] : official;

  const tMin = Math.min(...official.map((u) => new Date(u.created_at).getTime()));
  const tMax = Math.max(...official.map((u) => new Date(u.created_at).getTime()));
  const domain: [number, number] = official.length ? [range === 'all' ? tMin : since, Math.max(tMax, range === 'all' ? tMax : data.loadedAt)] : [data.loadedAt, data.loadedAt];

  const series = shownGroups.map((g) => ({
    group: g,
    points: official
      .filter((u) => u.group_id === g.id)
      .map(
        (u): TimelinePoint => ({
          t: new Date(u.created_at).getTime(),
          compliance: u.verified_summary!.compliance,
          completeness: u.verified_summary!.completeness,
          compliant: u.verified_summary!.compliant,
          by: people.get(u.user_id)?.full_name ?? '?',
          note: u.note,
        }),
      ),
  }));

  const students = data.profiles.filter((p) => p.role === 'student').length;
  const compliantGroups = [...latestByGroup.values()].filter((u) => u.verified_summary!.compliant).length;
  const pending = scoped.filter((u) => u.status === 'uploading' || u.status === 'uploaded').length;

  return (
    <div>
      <div className="filters" role="group" aria-label="Filters">
        <select value={range} onChange={(e) => setRange(e.target.value as Range)} aria-label="Date range">
          <option value="all">All time</option>
          <option value="7">Last 7 days</option>
          <option value="30">Last 30 days</option>
        </select>
        <select value={groupFilter} onChange={(e) => setGroupFilter(e.target.value)} aria-label="Group">
          <option value="all">All groups</option>
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
      </div>

      <div className="scores" style={{ marginBottom: '1rem' }}>
        <Tile label="Students" value={students} />
        <Tile label="Groups" value={shownGroups.length} />
        <Tile label="Uploads" value={scoped.length} sub={pending ? `${pending} awaiting the official check` : undefined} />
        <Tile label="Official checks" value={official.length} />
        <Tile label="Groups compliant at their latest check" value={compliantGroups} sub={`of ${latestByGroup.size} with an official check`} />
      </div>

      <div className="card">
        <div className="row">
          <div className="grow">
            <h2>Scores over time</h2>
            <SeriesLegend />
          </div>
          <label className="small" style={{ fontWeight: 400 }}>
            <input type="checkbox" checked={tableView} onChange={(e) => setTableView(e.target.checked)} /> Table view
          </label>
        </div>
        {tableView ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Group</th>
                  <th>Time</th>
                  <th>By</th>
                  <th>Note</th>
                  <th className="num">CISA compliance</th>
                  <th className="num">Information completeness</th>
                  <th>Compliant</th>
                </tr>
              </thead>
              <tbody>
                {series.flatMap((s) =>
                  s.points.map((p, i) => (
                    <tr key={`${s.group.id}-${i}`}>
                      <td>{s.group.name}</td>
                      <td className="small">{new Date(p.t).toLocaleString()}</td>
                      <td>{p.by}</td>
                      <td className="small">{p.note}</td>
                      <td className="num">{p.compliance.toFixed(1)}</td>
                      <td className="num">{p.completeness.toFixed(1)}</td>
                      <td>{p.compliant ? 'yes' : 'no'}</td>
                    </tr>
                  )),
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(330px, 1fr))', gap: '0.8rem' }}>
            {series.map((s) => (
              <ScoreTimeline key={s.group.id} title={s.group.name} points={s.points} domain={domain} />
            ))}
          </div>
        )}
      </div>

      <div className="card">
        <h2>CISA 2026 elements by group</h2>
        <p className="small muted">Latest official check of each group. Each cell: share of items (components, or the SBOM itself) that satisfy the element.</p>
        <div className="filters">
          <select value={measure} onChange={(e) => setMeasure(e.target.value as Measure)} aria-label="Measure">
            <option value="pass">Satisfied (asserted, declared unknown or withheld)</option>
            <option value="asserted">Asserted only</option>
          </select>
        </div>
        <ShadeLegend label="Share" />
        <ElementTable latest={latestByGroup} groups={shownGroups} measure={measure} />
      </div>

      <div className="card">
        <h2>Field states by component {breakdown}</h2>
        <div className="filters">
          <select value={breakdown} onChange={(e) => setBreakdown(e.target.value as Breakdown)} aria-label="Breakdown">
            <option value="type">By CycloneDX component type</option>
            <option value="category">By category (software, hardware, AI)</option>
          </select>
          <select value={source} onChange={(e) => setSource(e.target.value as Source)} aria-label="Checks included">
            <option value="latest">Latest official check of each group</option>
            <option value="all">Every official check</option>
          </select>
        </div>
        <CompletenessBars summaries={sourceUploads.map((u) => u.verified_summary!)} breakdown={breakdown} />
        <ShadeLegend label="Share of the row" />
        <StateTable summaries={sourceUploads.map((u) => u.verified_summary!)} breakdown={breakdown} />
      </div>
    </div>
  );
}

function Tile({ label, value, sub }: { label: string; value: number; sub?: string }) {
  return (
    <div className="score">
      <div className="score-value" style={{ fontVariantNumeric: 'normal' }}>
        {value.toLocaleString()}
      </div>
      <div className="score-label">{label}</div>
      {sub && <div className="score-sub">{sub}</div>}
    </div>
  );
}

function ElementTable({ latest, groups, measure }: { latest: Map<string, Upload>; groups: { id: string; name: string }[]; measure: Measure }) {
  const rows = groups.filter((g) => latest.has(g.id));
  const total: Record<string, { n: number; d: number }> = {};
  const cells = rows.map((g) => {
    const s = latest.get(g.id)!.verified_summary!;
    const map: Record<string, { n: number; d: number }> = {};
    for (const e of s.elements) {
      const n = measure === 'pass' ? e.pass : e.asserted;
      map[e.id] = { n, d: e.total };
      const t = (total[e.id] ??= { n: 0, d: 0 });
      t.n += n;
      t.d += e.total;
    }
    return { g, map };
  });
  if (rows.length === 0) return <p className="muted">No official checks in this selection.</p>;
  const cell = (c: { n: number; d: number } | undefined, key: string) => {
    if (!c || c.d === 0) return <td key={key} className="muted">–</td>;
    const share = c.n / c.d;
    return (
      <td key={key} style={shade(share)} title={`${c.n} of ${c.d}`}>
        {Math.round(share * 100)}
      </td>
    );
  };
  return (
    <div className="table-wrap">
      <table className="heat">
        <thead>
          <tr>
            <th style={{ textAlign: 'left' }}>Group</th>
            {ELEMENTS.map((id) => (
              <th key={id} title={LABEL[id]} style={{ minWidth: '4.2rem' }}>
                {LABEL[id]}
                {UNSCORED.has(id) ? ' (not scored)' : ''}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {cells.map(({ g, map }) => (
            <tr key={g.id}>
              <td style={{ textAlign: 'left' }}>{g.name}</td>
              {ELEMENTS.map((id) => cell(map[id], id))}
            </tr>
          ))}
          <tr>
            <td style={{ textAlign: 'left' }}>
              <strong>All groups</strong>
            </td>
            {ELEMENTS.map((id) => cell(total[id], id))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function StateTable({ summaries, breakdown }: { summaries: StoredSummary[]; breakdown: Breakdown }) {
  const agg = aggregate(summaries, breakdown);
  const keys = [...agg.keys()].sort();
  if (keys.length === 0) return <p className="muted">No official checks in this selection.</p>;
  return (
    <div className="table-wrap">
      <table className="heat">
        <thead>
          <tr>
            <th style={{ textAlign: 'left' }}>{breakdown === 'type' ? 'Type' : 'Category'}</th>
            <th style={{ textAlign: 'left' }}>Element</th>
            <th>Satisfied</th>
            {FIELD_STATES.map((f) => (
              <th key={f}>
                <StatePill state={f} /> <span className="small">{STATE_INFO[f].label}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {keys.flatMap((k) => {
            const entry = agg.get(k)!;
            return COMPONENT_ELEMENTS.map((el, i) => {
              const counts = entry.elements.get(el);
              const total = counts ? FIELD_STATES.reduce((n, f) => n + counts[f], 0) : 0;
              const pass = counts ? FIELD_STATES.filter((f) => PASSING_STATES.has(f)).reduce((n, f) => n + counts[f], 0) : 0;
              return (
                <tr key={`${k}-${el}`}>
                  {i === 0 && (
                    <td rowSpan={COMPONENT_ELEMENTS.length} style={{ textAlign: 'left', verticalAlign: 'top' }}>
                      <strong>{k}</strong>
                      <div className="small muted">{entry.components} component(s)</div>
                    </td>
                  )}
                  <td style={{ textAlign: 'left' }}>{COMPONENT_LABELS[el]}</td>
                  <td style={shade(total ? pass / total : undefined)}>{total ? `${Math.round((pass / total) * 100)}%` : '–'}</td>
                  {FIELD_STATES.map((f) => {
                    const n = counts?.[f] ?? 0;
                    return (
                      <td key={f} style={shade(total ? n / total : undefined)} title={`${n} of ${total}`}>
                        {n || ''}
                      </td>
                    );
                  })}
                </tr>
              );
            });
          })}
        </tbody>
      </table>
    </div>
  );
}
