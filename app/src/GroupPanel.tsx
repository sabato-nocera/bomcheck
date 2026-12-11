import { useState } from 'react';
import { createGroup, joinGroup, leaveGroup, type Me } from './api';
import { errorText } from './supabase';
import { Notice, formatTime } from './ui';

export function GroupPanel({ me, onChange }: { me: Me; onChange: (m: Me) => void }) {
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = async (fn: () => Promise<Me>) => {
    setBusy(true);
    setError('');
    try {
      onChange(await fn());
      setName('');
      setCode('');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (me.group) {
    const g = me.group;
    return (
      <div className="card">
        <h2>Group: {g.name}</h2>
        <p>
          Join code: <strong className="mono">{g.join_code}</strong>
          {g.locked && <span className="muted"> · membership locked by the instructor</span>}
        </p>
        <p className="small muted">Members: {me.members.map((m) => `${m.full_name} (since ${formatTime(m.joined_at)})`).join(', ')}</p>
        {error && <Notice kind="error">{error}</Notice>}
        {!g.locked && (
          <div className="actions">
            <button
              disabled={busy}
              onClick={() => {
                if (window.confirm(`Leave the group ${g.name}?`)) void run(leaveGroup);
              }}
            >
              Leave group
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="card">
      <h2>Group</h2>
      <p className="muted">You are not in a group. Create one, or join one with its code.</p>
      <div className="row">
        <form
          className="grow"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => createGroup(name));
          }}
        >
          <label htmlFor="group-name">New group name</label>
          <input id="group-name" type="text" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} required />
          <div className="actions">
            <button className="primary" disabled={busy || !name.trim()}>
              Create group
            </button>
          </div>
        </form>
        <form
          className="grow"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => joinGroup(code));
          }}
        >
          <label htmlFor="join-code">Join code</label>
          <input id="join-code" type="text" maxLength={12} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} required />
          <div className="actions">
            <button className="primary" disabled={busy || !code.trim()}>
              Join group
            </button>
          </div>
        </form>
      </div>
      {error && <Notice kind="error">{error}</Notice>}
    </div>
  );
}
