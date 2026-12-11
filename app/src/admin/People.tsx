import { useMemo, useState } from 'react';
import {
  adminCreateGroup,
  adminMoveMember,
  adminRenameGroup,
  adminSetLock,
  adminSetRole,
  adminUsers,
  type Group,
  type Profile,
  type Role,
} from '../api';
import { errorText } from '../supabase';
import { Notice, formatTime } from '../ui';
import { byId, currentGroupOf, profileMap, rosterFromCsv, type AdminData, type RosterRow } from './data';

interface ImportResult {
  email: string;
  status: 'created' | 'updated' | 'error';
  message?: string;
}

export function Users({ data, canEdit, reload }: { data: AdminData; canEdit: boolean; reload: () => void }) {
  const [text, setText] = useState('');
  const [rows, setRows] = useState<RosterRow[] | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [results, setResults] = useState<ImportResult[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [filter, setFilter] = useState('');
  const groups = useMemo(() => byId(data.groups), [data]);
  const current = useMemo(() => currentGroupOf(data.memberships), [data]);

  const preview = (t: string) => {
    setText(t);
    setResults(null);
    if (!t.trim()) {
      setRows(null);
      setProblems([]);
      return;
    }
    const r = rosterFromCsv(t);
    setRows(r.rows);
    setProblems(r.problems);
  };

  const runImport = async () => {
    if (!rows) return;
    setBusy(true);
    setError('');
    try {
      const out = await adminUsers<{ results: ImportResult[] }>({ action: 'import', rows });
      setResults(out.results);
      reload();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const act = async (fn: () => Promise<unknown>, done: string) => {
    setError('');
    setInfo('');
    try {
      await fn();
      setInfo(done);
      reload();
    } catch (e) {
      setError(errorText(e));
    }
  };

  const q = filter.trim().toLowerCase();
  const list = data.profiles
    .filter((p) => !q || `${p.full_name} ${p.email} ${p.student_id ?? ''}`.toLowerCase().includes(q))
    .sort((a, b) => a.full_name.localeCompare(b.full_name));

  return (
    <div>
      {canEdit && (
        <div className="card">
          <h2>Import roster</h2>
          <p className="small muted">
            CSV with a header row (full_name or nome + cognome, email, student_id or matricola, optional role) or the columns full_name, email, student_id, role in this
            order. Comma or semicolon separated. New accounts get the student ID as password and must change it at first sign-in; existing accounts keep their password.
          </p>
          <input type="file" accept=".csv,text/csv,text/plain" onChange={(e) => void e.target.files?.[0]?.text().then(preview)} />
          <textarea value={text} onChange={(e) => preview(e.target.value)} placeholder="full_name,email,student_id" style={{ marginTop: '0.5rem' }} />
          {problems.map((p) => (
            <Notice key={p} kind="error">
              {p}
            </Notice>
          ))}
          {rows && (
            <>
              <p className="small">
                {rows.length} row(s). First: {rows.slice(0, 3).map((r) => `${r.full_name} <${r.email}> ${r.student_id}`).join('; ')}
              </p>
              <div className="actions">
                <button className="primary" disabled={busy || rows.length === 0 || problems.length > 0} onClick={() => void runImport()}>
                  {busy ? 'Importing…' : `Import ${rows.length} account(s)`}
                </button>
              </div>
            </>
          )}
          {results && (
            <Notice kind={results.some((r) => r.status === 'error') ? 'error' : 'success'}>
              {results.filter((r) => r.status === 'created').length} created, {results.filter((r) => r.status === 'updated').length} updated,{' '}
              {results.filter((r) => r.status === 'error').length} error(s).
              <ul className="small">
                {results
                  .filter((r) => r.status === 'error')
                  .map((r, i) => (
                    <li key={i}>
                      {r.email || '(no email)'}: {r.message}
                    </li>
                  ))}
              </ul>
            </Notice>
          )}
        </div>
      )}

      <div className="card">
        <h2>Accounts ({data.profiles.length})</h2>
        <div className="filters">
          <input type="search" placeholder="Search name, email, student ID" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Search accounts" />
        </div>
        {error && <Notice kind="error">{error}</Notice>}
        {info && <Notice kind="success">{info}</Notice>}
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Student ID</th>
                <th>Role</th>
                <th>Group</th>
                <th>Password</th>
                <th>Last seen</th>
                {canEdit && <th />}
              </tr>
            </thead>
            <tbody>
              {list.map((p) => (
                <tr key={p.user_id}>
                  <td>{p.full_name}</td>
                  <td className="small">{p.email}</td>
                  <td className="mono">{p.student_id ?? ''}</td>
                  <td>
                    {canEdit ? (
                      <select
                        value={p.role}
                        aria-label={`Role of ${p.full_name}`}
                        onChange={(e) => void act(() => adminSetRole(p.user_id, e.target.value as Role), `Role of ${p.full_name} changed.`)}
                      >
                        <option value="student">student</option>
                        <option value="viewer">viewer (read-only)</option>
                        <option value="admin">admin</option>
                      </select>
                    ) : (
                      p.role
                    )}
                  </td>
                  <td>{groups.get(current.get(p.user_id) ?? '')?.name ?? ''}</td>
                  <td className="small">{p.must_change_password ? 'initial (student ID)' : 'changed'}</td>
                  <td className="small">{formatTime(p.last_seen_at)}</td>
                  {canEdit && (
                    <td>
                      <button
                        className="link"
                        disabled={!p.student_id}
                        onClick={() => {
                          if (window.confirm(`Reset the password of ${p.full_name} to the student ID?`))
                            void act(() => adminUsers({ action: 'reset-password', user_id: p.user_id }), `Password of ${p.full_name} reset to the student ID.`);
                        }}
                      >
                        Reset password
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function Groups({ data, canEdit, reload }: { data: AdminData; canEdit: boolean; reload: () => void }) {
  const [newName, setNewName] = useState('');
  const [moveUser, setMoveUser] = useState('');
  const [moveGroup, setMoveGroup] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const people = useMemo(() => profileMap(data.profiles), [data]);
  const groups = useMemo(() => byId(data.groups), [data]);
  const current = useMemo(() => currentGroupOf(data.memberships), [data]);
  const sorted = [...data.groups].sort((a, b) => a.name.localeCompare(b.name));

  const act = async (fn: () => Promise<unknown>, done: string) => {
    setError('');
    setInfo('');
    try {
      await fn();
      setInfo(done);
      reload();
    } catch (e) {
      setError(errorText(e));
    }
  };

  const members = (g: Group) => data.memberships.filter((m) => m.group_id === g.id && !m.left_at).map((m) => people.get(m.user_id)?.full_name ?? '?');
  const latest = (g: Group) => [...data.uploads].reverse().find((u) => u.group_id === g.id && u.verified_summary);
  const students: Profile[] = data.profiles.filter((p) => p.role === 'student').sort((a, b) => a.full_name.localeCompare(b.full_name));
  const ungrouped = students.filter((p) => !current.has(p.user_id));

  return (
    <div>
      {error && <Notice kind="error">{error}</Notice>}
      {info && <Notice kind="success">{info}</Notice>}
      <div className="card">
        <h2>Groups ({data.groups.length})</h2>
        {ungrouped.length > 0 && <p className="small muted">Students without a group: {ungrouped.map((p) => p.full_name).join(', ')}</p>}
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Code</th>
                <th>Members</th>
                <th className="num">Uploads</th>
                <th className="num">Latest compliance</th>
                <th className="num">Latest completeness</th>
                <th>Membership</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((g) => {
                const l = latest(g)?.verified_summary;
                return (
                  <tr key={g.id}>
                    <td>
                      {g.name}
                      {canEdit && (
                        <>
                          {' '}
                          <button
                            className="link small"
                            onClick={() => {
                              const name = window.prompt('New name', g.name);
                              if (name && name.trim()) void act(() => adminRenameGroup(g.id, name), 'Group renamed.');
                            }}
                          >
                            rename
                          </button>
                        </>
                      )}
                    </td>
                    <td className="mono">{g.join_code}</td>
                    <td className="small">{members(g).join(', ')}</td>
                    <td className="num">{data.uploads.filter((u) => u.group_id === g.id).length}</td>
                    <td className="num">{l ? l.compliance.toFixed(1) : ''}</td>
                    <td className="num">{l ? l.completeness.toFixed(1) : ''}</td>
                    <td>
                      {canEdit ? (
                        <label style={{ fontWeight: 400, margin: 0 }}>
                          <input
                            type="checkbox"
                            checked={g.locked}
                            onChange={(e) => void act(() => adminSetLock(g.id, e.target.checked), e.target.checked ? `${g.name} locked.` : `${g.name} unlocked.`)}
                          />{' '}
                          locked
                        </label>
                      ) : g.locked ? (
                        'locked'
                      ) : (
                        'open'
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {canEdit && (
          <div className="row" style={{ marginTop: '1rem' }}>
            <form
              className="grow"
              onSubmit={(e) => {
                e.preventDefault();
                void act(() => adminCreateGroup(newName), `Group ${newName} created.`).then(() => setNewName(''));
              }}
            >
              <label htmlFor="admin-new-group">Create a group</label>
              <input id="admin-new-group" type="text" value={newName} maxLength={80} onChange={(e) => setNewName(e.target.value)} />
              <div className="actions">
                <button disabled={!newName.trim()}>Create</button>
              </div>
            </form>
            <form
              className="grow"
              onSubmit={(e) => {
                e.preventDefault();
                const who = people.get(moveUser)?.full_name ?? 'The student';
                void act(() => adminMoveMember(moveUser, moveGroup || null), moveGroup ? `${who} moved to ${groups.get(moveGroup)?.name}.` : `${who} removed from the group.`);
              }}
            >
              <label htmlFor="admin-move-user">Move a student (ignores locks)</label>
              <div className="filters" style={{ margin: 0 }}>
                <select id="admin-move-user" value={moveUser} onChange={(e) => setMoveUser(e.target.value)}>
                  <option value="">Student…</option>
                  {students.map((p) => (
                    <option key={p.user_id} value={p.user_id}>
                      {p.full_name}
                      {current.has(p.user_id) ? ` (${groups.get(current.get(p.user_id)!)?.name})` : ''}
                    </option>
                  ))}
                </select>
                <select value={moveGroup} onChange={(e) => setMoveGroup(e.target.value)} aria-label="Target group">
                  <option value="">No group</option>
                  {sorted.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
                <button disabled={!moveUser}>Move</button>
              </div>
            </form>
          </div>
        )}
      </div>

      <div className="card">
        <h2>Membership history</h2>
        <div className="table-wrap" style={{ maxHeight: '24rem' }}>
          <table>
            <thead>
              <tr>
                <th>Student</th>
                <th>Group</th>
                <th>Joined</th>
                <th>Left</th>
                <th>Added by</th>
                <th>Removed by</th>
              </tr>
            </thead>
            <tbody>
              {[...data.memberships].reverse().map((m) => (
                <tr key={m.id}>
                  <td>{people.get(m.user_id)?.full_name ?? '?'}</td>
                  <td>{groups.get(m.group_id)?.name ?? '?'}</td>
                  <td className="small">{formatTime(m.joined_at)}</td>
                  <td className="small">{formatTime(m.left_at)}</td>
                  <td className="small">{m.added_by ? (m.added_by === m.user_id ? 'self' : people.get(m.added_by)?.full_name ?? '?') : ''}</td>
                  <td className="small">{m.removed_by ? (m.removed_by === m.user_id ? 'self' : people.get(m.removed_by)?.full_name ?? '?') : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
