// Official re-check of uploaded BOMs, run by GitHub Actions (.github/workflows/verify.yml).
// For every upload waiting for verification: download the stored file, run the same
// checker the browser ran, store the detailed result, the summary, and the comparison
// with the group's previous upload.
import { createClient } from '@supabase/supabase-js';
import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { checkBom, diffResults, summarizeForStorage, type CheckResult } from '../packages/checker/src/index.ts';

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY;
if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_SECRET_KEY are required.');
const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

const MAX_STORED_CHANGES = 2000;

async function download(bucket: string, path: string): Promise<Buffer> {
  const { data, error } = await db.storage.from(bucket).download(path);
  if (error || !data) throw new Error(`Cannot download ${bucket}/${path}: ${error?.message ?? 'no data'}`);
  return Buffer.from(await data.arrayBuffer());
}

async function previousResult(groupId: string | null, before: string): Promise<{ id: string; result: CheckResult } | undefined> {
  if (!groupId) return undefined;
  const { data } = await db
    .from('uploads')
    .select('id, result_path')
    .eq('group_id', groupId)
    .eq('status', 'verified')
    .lt('created_at', before)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!data?.result_path) return undefined;
  const raw = await download('results', data.result_path);
  return { id: data.id, result: JSON.parse(gunzipSync(raw).toString('utf8')) as CheckResult };
}

// Uploads whose browser never confirmed completion: verify them if the file arrived.
const staleBefore = new Date(Date.now() - 30 * 60 * 1000).toISOString();
const { data: stale } = await db.from('uploads').select('id, storage_path').eq('status', 'uploading').lt('created_at', staleBefore);
for (const s of stale ?? []) {
  const folder = s.storage_path.split('/')[0];
  const file = s.storage_path.split('/')[1];
  const { data: found } = await db.storage.from('boms').list(folder, { search: file });
  const arrived = (found ?? []).some((o) => o.name === file);
  await db
    .from('uploads')
    .update(arrived ? { status: 'uploaded' } : { status: 'failed', verify_error: 'The file never arrived in storage.' })
    .eq('id', s.id);
}

const { data: pending, error } = await db
  .from('uploads')
  .select('id, group_id, created_at, storage_path, sha256, bytes')
  .eq('status', 'uploaded')
  .order('created_at', { ascending: true })
  .limit(500);
if (error) throw error;
console.log(`${pending?.length ?? 0} upload(s) to verify`);

for (const u of pending ?? []) {
  try {
    const gz = await download('boms', u.storage_path);
    const raw = gunzipSync(gz);
    const sha256 = createHash('sha256').update(raw).digest('hex');
    const started = Date.now();
    const result = checkBom(raw.toString('utf8'), { bytes: raw.length, sha256 });
    const ms = Date.now() - started;
    const prev = await previousResult(u.group_id, u.created_at);
    let diff: unknown = null;
    if (prev) {
      const d = diffResults(prev.result, result);
      diff = {
        ...d,
        changes: d.changes.slice(0, MAX_STORED_CHANGES),
        changesTruncated: Math.max(0, d.changes.length - MAX_STORED_CHANGES),
      };
    }
    const resultPath = u.storage_path.replace(/\.json\.gz$/, '.result.json.gz');
    const { error: upErr } = await db.storage
      .from('results')
      .upload(resultPath, gzipSync(Buffer.from(JSON.stringify(result))), { contentType: 'application/gzip', upsert: true });
    if (upErr) throw new Error(`Cannot store the result: ${upErr.message}`);
    const { error: updErr } = await db
      .from('uploads')
      .update({
        status: 'verified',
        verified_summary: { ...summarizeForStorage(result), verifyMs: ms, sha256Matches: sha256 === u.sha256 },
        verified_at: new Date().toISOString(),
        result_path: resultPath,
        previous_upload: prev?.id ?? null,
        diff,
        verify_error: sha256 === u.sha256 ? null : 'The stored file differs from the file the browser checked.',
      })
      .eq('id', u.id);
    if (updErr) throw new Error(updErr.message);
    console.log(`verified ${u.id}: compliance ${result.scores.compliance}, completeness ${result.scores.completeness} (${ms} ms)`);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error(`failed ${u.id}: ${message}`);
    await db.from('uploads').update({ status: 'failed', verify_error: message }).eq('id', u.id);
  }
}
