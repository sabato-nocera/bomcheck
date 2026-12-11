import { useCallback, useEffect, useMemo, useState } from 'react';
import { errorText } from '../supabase';
import { Notice, Spinner, formatTime } from '../ui';
import { track } from '../track';
import { UploadDetail, UploadTable } from '../Uploads';
import { Dashboard } from './Dashboard';
import { Users, Groups } from './People';
import { Events } from './Events';
import { Export } from './Export';
import { byId, loadAdminData, profileMap, type AdminData } from './data';

const TABS = ['Dashboard', 'Uploads', 'Groups', 'Accounts', 'Events', 'Export'] as const;
type Tab = (typeof TABS)[number];

export function Admin({ canEdit }: { canEdit: boolean }) {
  const [tab, setTab] = useState<Tab>('Dashboard');
  const [data, setData] = useState<AdminData | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const reload = useCallback(() => {
    setLoading(true);
    loadAdminData()
      .then((d) => {
        setData(d);
        setError('');
      })
      .catch((e) => setError(errorText(e)))
      .finally(() => setLoading(false));
  }, []);
  useEffect(reload, [reload]);

  const select = (t: Tab) => {
    setTab(t);
    track('tab_opened', { tab: t });
  };

  return (
    <div>
      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => select(t)}>
            {t}
          </button>
        ))}
        <span style={{ flex: 1 }} />
        <span className="small muted" style={{ alignSelf: 'center' }}>
          {data && `Data of ${formatTime(new Date(data.loadedAt).toISOString())}`}{' '}
          <button className="link" onClick={reload} disabled={loading}>
            refresh
          </button>
        </span>
      </div>
      {error && <Notice kind="error">{error}</Notice>}
      {!data ? (
        <Spinner label="Loading…" />
      ) : (
        <div style={{ opacity: loading ? 0.6 : 1 }}>
          {tab === 'Dashboard' && <Dashboard data={data} />}
          {tab === 'Uploads' && <AllUploads data={data} />}
          {tab === 'Groups' && <Groups data={data} canEdit={canEdit} reload={reload} />}
          {tab === 'Accounts' && <Users data={data} canEdit={canEdit} reload={reload} />}
          {tab === 'Events' && <Events data={data} />}
          {tab === 'Export' && <Export data={data} />}
        </div>
      )}
    </div>
  );
}

function AllUploads({ data }: { data: AdminData }) {
  const [group, setGroup] = useState('all');
  const [openId, setOpenId] = useState<string | null>(null);
  const people = useMemo(() => profileMap(data.profiles), [data]);
  const groups = useMemo(() => byId(data.groups), [data]);
  const names = useMemo(() => new Map([...groups].map(([id, g]) => [id, g.name])), [groups]);
  const list = [...data.uploads].reverse().filter((u) => group === 'all' || u.group_id === group);
  const open = data.uploads.find((u) => u.id === openId);

  if (open) {
    return (
      <div>
        <button className="link" onClick={() => setOpenId(null)}>
          ← Back to the uploads
        </button>
        <UploadDetail upload={open} uploader={people.get(open.user_id)?.full_name} groupName={open.group_id ? names.get(open.group_id) : undefined} staff />
      </div>
    );
  }
  return (
    <div className="card">
      <h2>Uploads ({list.length})</h2>
      <div className="filters">
        <select value={group} onChange={(e) => setGroup(e.target.value)} aria-label="Group">
          <option value="all">All groups</option>
          {[...data.groups]
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
        </select>
      </div>
      <UploadTable uploads={list} names={people} groups={names} onOpen={setOpenId} />
    </div>
  );
}
