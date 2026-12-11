import { useEffect, useMemo, useState } from 'react';
import type { EventRow } from '../api';
import { supabase, errorText } from '../supabase';
import { Notice, Spinner, formatTime } from '../ui';
import { byId, profileMap, type AdminData } from './data';

const PAGE = 500;

export function Events({ data }: { data: AdminData }) {
  const [rows, setRows] = useState<EventRow[]>([]);
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [kind, setKind] = useState('all');
  const [who, setWho] = useState('');
  const people = useMemo(() => profileMap(data.profiles), [data]);
  const groups = useMemo(() => byId(data.groups), [data]);

  const more = async (offset: number) => {
    setLoading(true);
    const { data: page, error } = await supabase.from('events').select('*').order('id', { ascending: false }).range(offset, offset + PAGE - 1);
    setLoading(false);
    if (error) return setError(errorText(error));
    const got = (page ?? []) as EventRow[];
    setRows((r) => (offset === 0 ? got : [...r, ...got]));
    setDone(got.length < PAGE);
  };
  useEffect(() => {
    void more(0);
  }, []);

  const kinds = [...new Set(rows.map((r) => r.kind))].sort();
  const q = who.trim().toLowerCase();
  const shown = rows.filter((r) => (kind === 'all' || r.kind === kind) && (!q || (people.get(r.user_id ?? '')?.full_name ?? '').toLowerCase().includes(q)));

  return (
    <div className="card">
      <h2>Events</h2>
      <p className="small muted">Most recent first. {rows.length} loaded. The export includes all events.</p>
      <div className="filters">
        <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Event kind">
          <option value="all">All kinds</option>
          {kinds.map((k) => (
            <option key={k} value={k}>
              {k}
            </option>
          ))}
        </select>
        <input type="search" placeholder="User name" value={who} onChange={(e) => setWho(e.target.value)} aria-label="User" />
        <button onClick={() => void more(0)} disabled={loading}>
          Refresh
        </button>
      </div>
      {error && <Notice kind="error">{error}</Notice>}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Time</th>
              <th>User</th>
              <th>Group</th>
              <th>Kind</th>
              <th>Detail</th>
              <th>IP</th>
              <th>Session</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id}>
                <td className="small">{formatTime(r.client_at ?? r.created_at)}</td>
                <td>{people.get(r.user_id ?? '')?.full_name ?? ''}</td>
                <td className="small">{groups.get(r.group_id ?? '')?.name ?? ''}</td>
                <td className="mono">{r.kind}</td>
                <td className="mono small" style={{ maxWidth: '28rem', wordBreak: 'break-word' }}>
                  {r.detail ? JSON.stringify(r.detail) : ''}
                </td>
                <td className="mono small">{r.ip ?? ''}</td>
                <td className="mono small" title={r.user_agent ?? ''}>
                  {(r.session_id ?? '').slice(0, 8)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="actions">
        {loading ? (
          <Spinner label="Loading…" />
        ) : (
          !done && (
            <button onClick={() => void more(rows.length)} disabled={loading}>
              Load older events
            </button>
          )
        )}
      </div>
    </div>
  );
}
