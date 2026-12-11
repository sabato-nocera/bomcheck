import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { configured, supabase, errorText } from './supabase';
import { getMe, type Me } from './api';
import { ChangePassword, Login } from './Login';
import { GroupPanel } from './GroupPanel';
import { History, UploadPanel } from './Uploads';
import { Notice, Spinner } from './ui';
import { enableTracking, flush, track } from './track';

// Staff pages (and the ZIP library) load only for staff.
const Admin = lazy(() => import('./admin/Admin').then((m) => ({ default: m.Admin })));

export function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState('');
  const [changing, setChanging] = useState(false);

  useEffect(() => {
    if (!configured) return;
    void supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s);
      if (event === 'SIGNED_IN') track('signed_in');
    });
    return () => data.subscription.unsubscribe();
  }, []);

  const loadMe = useCallback(() => {
    getMe()
      .then((m) => {
        setMe(m);
        setError('');
      })
      .catch((e) => setError(errorText(e)));
  }, []);

  const userId = session?.user.id;
  useEffect(() => {
    if (!userId) {
      setMe(null);
      enableTracking(false);
      return;
    }
    enableTracking(true);
    track('app_opened', {
      screen: `${window.screen.width}x${window.screen.height}`,
      viewport: `${window.innerWidth}x${window.innerHeight}`,
      language: navigator.language,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    loadMe();
  }, [userId, loadMe]);

  const signOut = async () => {
    track('signed_out');
    await flush();
    await supabase.auth.signOut();
  };

  if (!configured) {
    return (
      <main>
        <Notice kind="error">This build has no Supabase configuration (VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY).</Notice>
      </main>
    );
  }
  if (session === undefined) return <main><Spinner label="Loading…" /></main>;
  if (!session) return <Login />;
  if (error && !me) {
    return (
      <main>
        <Notice kind="error">{error}</Notice>
        <button onClick={() => void signOut()}>Sign out</button>
      </main>
    );
  }
  if (!me) return <main><Spinner label="Loading…" /></main>;
  if (!me.profile) {
    return (
      <main>
        <Notice kind="error">This account has no bomcheck profile. Ask the instructor to add you to the roster.</Notice>
        <button onClick={() => void signOut()}>Sign out</button>
      </main>
    );
  }
  if (me.profile.must_change_password || changing) {
    return (
      <ChangePassword
        forced={me.profile.must_change_password}
        onDone={() => {
          setChanging(false);
          loadMe();
        }}
      />
    );
  }

  const staff = me.profile.role === 'admin' || me.profile.role === 'viewer';
  return (
    <>
      <header className="topbar">
        <span className="brand">bomcheck</span>
        <span className="muted small">CycloneDX 1.7 · CISA 2026</span>
        <span className="spacer" />
        <span className="who">
          {me.profile.full_name}
          {staff ? ` (${me.profile.role})` : ''}
        </span>
        <button className="link" onClick={() => setChanging(true)}>
          Change password
        </button>
        <button className="link" onClick={() => void signOut()}>
          Sign out
        </button>
      </header>
      <main>
        {staff ? (
          <Suspense fallback={<Spinner label="Loading…" />}>
            <Admin canEdit={me.profile.role === 'admin'} />
          </Suspense>
        ) : (
          <Student me={me} setMe={setMe} />
        )}
      </main>
    </>
  );
}

function Student({ me, setMe }: { me: Me; setMe: (m: Me) => void }) {
  const [tab, setTab] = useState<'check' | 'history'>('check');
  const [refresh, setRefresh] = useState(0);
  const bump = useCallback(() => setRefresh((n) => n + 1), []);
  const open = (t: 'check' | 'history') => {
    setTab(t);
    track('tab_opened', { tab: t });
  };
  return (
    <>
      <GroupPanel me={me} onChange={setMe} />
      {me.group && (
        <>
          <div className="tabs" role="tablist">
            <button role="tab" aria-selected={tab === 'check'} onClick={() => open('check')}>
              Check
            </button>
            <button role="tab" aria-selected={tab === 'history'} onClick={() => open('history')}>
              Group history
            </button>
          </div>
          <div hidden={tab !== 'check'}>
            <UploadPanel onSubmitted={bump} />
          </div>
          {tab === 'history' && <History groupId={me.group.id} refresh={refresh} />}
        </>
      )}
    </>
  );
}
