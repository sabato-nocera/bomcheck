import type { CheckResult, ResultDiff, StoredSummary } from '@bomcheck/checker';
import { supabase } from './supabase';
import { sessionId } from './track';
import { gunzipJson } from './check';

export type Role = 'student' | 'admin' | 'viewer';

export interface Profile {
  user_id: string;
  full_name: string;
  email: string;
  student_id: string | null;
  role: Role;
  must_change_password: boolean;
  created_at?: string;
  last_seen_at?: string | null;
}

export interface Group {
  id: string;
  name: string;
  join_code: string;
  locked: boolean;
  created_at: string;
  created_by?: string | null;
}

export interface Me {
  profile: Profile | null;
  group: Group | null;
  members: { user_id: string; full_name: string; joined_at: string }[];
}

export interface Membership {
  id: number;
  group_id: string;
  user_id: string;
  joined_at: string;
  left_at: string | null;
  added_by: string | null;
  removed_by: string | null;
}

export interface Upload {
  id: string;
  group_id: string | null;
  user_id: string;
  created_at: string;
  note: string;
  file_name: string | null;
  bytes: number;
  gz_bytes: number | null;
  sha256: string;
  spec_version: string | null;
  storage_path: string;
  status: 'uploading' | 'uploaded' | 'verified' | 'failed';
  client_summary: StoredSummary | null;
  client_rules: string | null;
  client_ms: number | null;
  verified_summary: (StoredSummary & { verifyMs?: number; sha256Matches?: boolean }) | null;
  verified_at: string | null;
  verify_error: string | null;
  result_path: string | null;
  previous_upload: string | null;
  diff: (ResultDiff & { changesTruncated?: number }) | null;
  ip?: string | null;
  user_agent?: string | null;
  session_id?: string | null;
}

export interface EventRow {
  id: number;
  created_at: string;
  client_at: string | null;
  user_id: string | null;
  group_id: string | null;
  session_id: string | null;
  kind: string;
  detail: unknown;
  ip: string | null;
  user_agent: string | null;
}

async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const getMe = () => rpc<Me>('me');
export const createGroup = (name: string) => rpc<Me>('create_group', { p_name: name, p_session: sessionId });
export const joinGroup = (code: string) => rpc<Me>('join_group', { p_code: code, p_session: sessionId });
export const leaveGroup = () => rpc<Me>('leave_group', { p_session: sessionId });
export const markPasswordChanged = () => rpc<void>('mark_password_changed', { p_session: sessionId });

/** Fetch every row of a query, page by page (PostgREST returns at most 1000 rows per request). */
export async function fetchAll<T>(table: string, select = '*', order = 'created_at'): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from(table).select(select).order(order, { ascending: true }).range(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as T[]));
    if (!data || data.length < 1000) return out;
  }
}

export async function groupUploads(groupId: string): Promise<Upload[]> {
  const { data, error } = await supabase.from('uploads').select('*').eq('group_id', groupId).order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as Upload[];
}

export async function profilesById(ids: string[]): Promise<Map<string, Profile>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const { data } = await supabase.from('profiles').select('*').in('user_id', unique);
  return new Map(((data ?? []) as Profile[]).map((p) => [p.user_id, p]));
}

export interface SubmitInput {
  file: File;
  gz: Blob;
  sha256: string;
  note: string;
  summary: StoredSummary;
  rules: string;
  ms: number;
  specVersion?: string;
}

export async function submitUpload(input: SubmitInput): Promise<{ id: string; storage_path: string }> {
  const started = await rpc<{ id: string; storage_path: string }>('begin_upload', {
    p_note: input.note,
    p_file_name: input.file.name,
    p_bytes: input.file.size,
    p_gz_bytes: input.gz.size,
    p_sha256: input.sha256,
    p_spec_version: input.specVersion ?? null,
    p_client_summary: input.summary,
    p_client_rules: input.rules,
    p_client_ms: input.ms,
    p_session: sessionId,
  });
  const { error } = await supabase.storage.from('boms').upload(started.storage_path, input.gz, {
    contentType: 'application/gzip',
    upsert: false,
  });
  if (error) throw new Error(`The file could not be stored: ${error.message}`);
  await rpc('finish_upload', { p_id: started.id });
  return started;
}

export async function downloadResult(u: Upload): Promise<CheckResult | undefined> {
  if (!u.result_path) return undefined;
  const { data, error } = await supabase.storage.from('results').download(u.result_path);
  if (error || !data) throw new Error(error?.message ?? 'The result could not be downloaded.');
  return gunzipJson<CheckResult>(data);
}

export async function downloadBom(u: Upload): Promise<Blob> {
  const { data, error } = await supabase.storage.from('boms').download(u.storage_path);
  if (error || !data) throw new Error(error?.message ?? 'The file could not be downloaded.');
  return data;
}

// ---------------------------------------------------------------- admin

export async function adminUsers<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('admin-users', { body });
  if (error) {
    let message = error.message;
    try {
      const ctx = (error as { context?: Response }).context;
      if (ctx) message = ((await ctx.json()) as { error?: string }).error ?? message;
    } catch {
      /* keep message */
    }
    throw new Error(message);
  }
  return data as T;
}

export const adminSetLock = (groupId: string, locked: boolean) => rpc('admin_set_group_lock', { p_group: groupId, p_locked: locked });
export const adminRenameGroup = (groupId: string, name: string) => rpc('admin_rename_group', { p_group: groupId, p_name: name });
export const adminCreateGroup = (name: string) => rpc<string>('admin_create_group', { p_name: name });
export const adminMoveMember = (userId: string, groupId: string | null) => rpc('admin_move_member', { p_user: userId, p_group: groupId });
export const adminSetRole = (userId: string, role: Role) => rpc('admin_set_role', { p_user: userId, p_role: role });
