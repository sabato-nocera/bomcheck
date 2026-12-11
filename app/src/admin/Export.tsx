import { useEffect, useState } from 'react';
import JSZip from 'jszip';
import { COMPONENT_ELEMENTS, FIELD_STATES } from '@bomcheck/checker/meta';
import { fetchAll, type EventRow, type Upload } from '../api';
import { supabase, errorText } from '../supabase';
import { Notice, Spinner, downloadBlob, formatTime } from '../ui';
import { track, flush } from '../track';
import { byId, csv, currentGroupOf, profileMap, type AdminData } from './data';

const safe = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 60) || 'group';
const stamp = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');

/** Long-format tables for analysis (one CSV each). */
function tables(data: AdminData, events: EventRow[]): Record<string, Record<string, unknown>[]> {
  const people = profileMap(data.profiles);
  const groups = byId(data.groups);
  const gname = (id: string | null) => (id ? groups.get(id)?.name ?? '' : '');
  const pname = (id: string | null) => (id ? people.get(id)?.full_name ?? '' : '');
  const current = currentGroupOf(data.memberships);

  const uploads = data.uploads.map((u) => ({
    upload_id: u.id,
    created_at: u.created_at,
    group_id: u.group_id,
    group_name: gname(u.group_id),
    user_id: u.user_id,
    user_name: pname(u.user_id),
    student_id: people.get(u.user_id)?.student_id ?? '',
    note: u.note,
    file_name: u.file_name,
    bytes: u.bytes,
    gz_bytes: u.gz_bytes,
    sha256: u.sha256,
    spec_version: u.spec_version,
    status: u.status,
    client_rules: u.client_rules,
    client_ms: u.client_ms,
    client_compliance: u.client_summary?.compliance,
    client_completeness: u.client_summary?.completeness,
    client_compliant: u.client_summary?.compliant,
    verified_at: u.verified_at,
    verified_rules: u.verified_summary?.rules,
    verify_ms: u.verified_summary?.verifyMs,
    sha256_matches: u.verified_summary?.sha256Matches,
    compliance: u.verified_summary?.compliance,
    completeness: u.verified_summary?.completeness,
    compliant: u.verified_summary?.compliant,
    parsed: u.verified_summary?.parsed,
    schema_valid: u.verified_summary?.schemaValid,
    schema_errors: u.verified_summary?.schemaErrors,
    components: u.verified_summary?.components,
    target_present: u.verified_summary?.targetPresent,
    diagnostics_error: u.verified_summary?.diagnostics.error,
    diagnostics_warning: u.verified_summary?.diagnostics.warning,
    diagnostics_info: u.verified_summary?.diagnostics.info,
    verify_error: u.verify_error,
    previous_upload: u.previous_upload,
    diff_improved: u.diff?.improved,
    diff_worsened: u.diff?.worsened,
    diff_changes: u.diff ? u.diff.changes.length + (u.diff.changesTruncated ?? 0) : undefined,
    diff_components_added: u.diff?.componentsAdded.length,
    diff_components_removed: u.diff?.componentsRemoved.length,
    ip: u.ip,
    user_agent: u.user_agent,
    session_id: u.session_id,
  }));

  const official = data.uploads.filter((u): u is Upload & { verified_summary: NonNullable<Upload['verified_summary']> } => !!u.verified_summary);
  const elements = official.flatMap((u) =>
    u.verified_summary.elements.map((e) => ({
      upload_id: u.id,
      created_at: u.created_at,
      group_name: gname(u.group_id),
      element: e.id,
      total: e.total,
      satisfied: e.pass,
      asserted: e.asserted,
      ...Object.fromEntries(FIELD_STATES.map((f) => [f, e.states[f] ?? 0])),
    })),
  );
  const documentFields = official.flatMap((u) =>
    Object.entries(u.verified_summary.documentStates).map(([element, v]) => ({ upload_id: u.id, created_at: u.created_at, group_name: gname(u.group_id), element, state: v.state, form: v.form })),
  );
  const fieldStates = official.flatMap((u) =>
    (['category', 'type'] as const).flatMap((breakdown) =>
      Object.entries((breakdown === 'category' ? u.verified_summary.byCategory : u.verified_summary.byType) ?? {}).flatMap(([key, v]) =>
        COMPONENT_ELEMENTS.map((el) => ({
          upload_id: u.id,
          created_at: u.created_at,
          group_name: gname(u.group_id),
          breakdown,
          key,
          components: v.components,
          element: el,
          ...Object.fromEntries(FIELD_STATES.map((f) => [f, v.elements[el]?.[f] ?? 0])),
        })),
      ),
    ),
  );
  const changes = data.uploads.flatMap((u) =>
    (u.diff?.changes ?? []).map((c) => ({ upload_id: u.id, previous_upload: u.previous_upload, group_name: gname(u.group_id), component: c.component ?? '', element: c.element, from: c.from, to: c.to, from_form: c.fromForm, to_form: c.toForm })),
  );

  return {
    profiles: data.profiles.map((p) => ({ ...p, current_group_name: gname(current.get(p.user_id) ?? null) })),
    groups: data.groups.map((g) => ({ ...g, created_by_name: pname(g.created_by ?? null) })),
    memberships: data.memberships.map((m) => ({ ...m, group_name: gname(m.group_id), user_name: pname(m.user_id), added_by_name: pname(m.added_by), removed_by_name: pname(m.removed_by) })),
    uploads,
    upload_elements: elements,
    upload_document_fields: documentFields,
    upload_field_states: fieldStates,
    upload_changes: changes,
    events: events.map((e) => ({ ...e, user_name: pname(e.user_id), group_name: gname(e.group_id) })),
  };
}

export function Export({ data }: { data: AdminData }) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [files, setFiles] = useState(true);
  const [results, setResults] = useState(true);
  const [lastExport, setLastExport] = useState<string | null>(null);

  useEffect(() => {
    void supabase
      .from('events')
      .select('created_at')
      .eq('kind', 'admin_export')
      .order('id', { ascending: false })
      .limit(1)
      .then(({ data: rows }) => setLastExport((rows?.[0] as { created_at: string } | undefined)?.created_at ?? null));
  }, []);

  const run = async () => {
    setError('');
    try {
      setBusy('Reading the tables…');
      const events = await fetchAll<EventRow>('events', '*', 'id');
      const t = tables(data, events);
      const root = `bomcheck-export-${stamp()}`;
      const zip = new JSZip();
      for (const [name, rows] of Object.entries(t)) zip.file(`${root}/tables/${name}.csv`, csv(rows));
      zip.file(
        `${root}/tables/raw.json`,
        JSON.stringify({ exportedAt: new Date().toISOString(), profiles: data.profiles, groups: data.groups, memberships: data.memberships, uploads: data.uploads, events }, null, 1),
      );
      const groups = byId(data.groups);
      const missing: string[] = [];
      const jobs: { path: string; bucket: 'boms' | 'results'; object: string }[] = [];
      for (const u of data.uploads) {
        const folder = `${safe(u.group_id ? groups.get(u.group_id)?.name ?? 'group' : 'no-group')}`;
        const base = `${u.created_at.slice(0, 19).replace(/[:T]/g, '-')}_${u.id}`;
        if (files && u.status !== 'uploading') jobs.push({ path: `${root}/files/${folder}/${base}.json.gz`, bucket: 'boms', object: u.storage_path });
        if (results && u.result_path) jobs.push({ path: `${root}/results/${folder}/${base}.result.json.gz`, bucket: 'results', object: u.result_path });
      }
      let doneCount = 0;
      const worker = async () => {
        for (let job = jobs.shift(); job; job = jobs.shift()) {
          const { data: blob, error } = await supabase.storage.from(job.bucket).download(job.object);
          if (error || !blob) missing.push(`${job.bucket}/${job.object}`);
          else zip.file(job.path, blob, { compression: 'STORE' });
          doneCount++;
          setBusy(`Downloading stored files… ${doneCount}`);
        }
      };
      await Promise.all([worker(), worker(), worker(), worker()]);
      if (missing.length) zip.file(`${root}/MISSING.txt`, missing.join('\n'));
      setBusy('Building the ZIP…');
      const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
      downloadBlob(`${root}.zip`, blob);
      track('admin_export', { files, results, uploads: data.uploads.length, events: events.length, bytes: blob.size, missing: missing.length });
      await flush();
      setLastExport(new Date().toISOString());
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy('');
    }
  };

  const downloadTablesOnly = async () => {
    setError('');
    try {
      setBusy('Reading the tables…');
      const events = await fetchAll<EventRow>('events', '*', 'id');
      const t = tables(data, events);
      const zip = new JSZip();
      const root = `bomcheck-tables-${stamp()}`;
      for (const [name, rows] of Object.entries(t)) zip.file(`${root}/${name}.csv`, csv(rows));
      downloadBlob(`${root}.zip`, await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' }));
      track('admin_export', { tablesOnly: true, events: events.length });
      await flush();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="card">
      <h2>Export</h2>
      <p>
        The free Supabase plan keeps no backups: this export is the backup. {lastExport ? `Last export: ${formatTime(lastExport)}.` : 'No export yet.'}
      </p>
      <p className="small muted">
        The ZIP holds every table as CSV (long format, ready for R or Python), the same rows as JSON, and optionally every submitted file and official result, by group.
      </p>
      <label style={{ fontWeight: 400 }}>
        <input type="checkbox" checked={files} onChange={(e) => setFiles(e.target.checked)} /> Include the submitted files (.json.gz)
      </label>
      <label style={{ fontWeight: 400 }}>
        <input type="checkbox" checked={results} onChange={(e) => setResults(e.target.checked)} /> Include the official results (.result.json.gz)
      </label>
      <div className="actions">
        <button className="primary" disabled={!!busy} onClick={() => void run()}>
          Download full export (ZIP)
        </button>
        <button disabled={!!busy} onClick={() => void downloadTablesOnly()}>
          Tables only (CSV ZIP)
        </button>
        {busy && <Spinner label={busy} />}
      </div>
      {error && <Notice kind="error">{error}</Notice>}
    </div>
  );
}
