// Account management for administrators: roster import (password = student ID, changed at
// first login), password reset to the student ID, and role changes.
// Deployed with --no-verify-jwt: the caller's session is checked here with auth.getUser.
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
}

function secretKey(): string {
  try {
    const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}') as Record<string, string>;
    if (keys.default) return keys.default;
    const first = Object.values(keys)[0];
    if (first) return first;
  } catch {
    /* fall through */
  }
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (legacy) return legacy;
  throw new Error('No secret key available to the function.');
}

type Role = 'student' | 'admin' | 'viewer';
interface Row {
  full_name?: string;
  email?: string;
  student_id?: string;
  role?: string;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, secretKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: userData } = await admin.auth.getUser(jwt);
  const caller = userData?.user;
  if (!caller) return json({ error: 'Not signed in.' }, 401);
  const { data: callerProfile } = await admin.from('profiles').select('role').eq('user_id', caller.id).maybeSingle();
  if (callerProfile?.role !== 'admin') return json({ error: 'Administrators only.' }, 403);

  let body: { action?: string; rows?: Row[]; user_id?: string; role?: Role };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }

  const log = (kind: string, detail: unknown) =>
    admin.from('events').insert({
      user_id: caller.id,
      kind,
      detail,
      ip: (req.headers.get('x-forwarded-for') ?? '').split(',')[0]?.trim() || null,
      user_agent: req.headers.get('user-agent'),
    });

  if (body.action === 'import') {
    const rows = Array.isArray(body.rows) ? body.rows.slice(0, 2000) : [];
    const results: { email: string; status: 'created' | 'updated' | 'error'; message?: string }[] = [];
    for (const r of rows) {
      const email = (r.email ?? '').trim().toLowerCase();
      const fullName = (r.full_name ?? '').trim();
      const studentId = (r.student_id ?? '').trim();
      const role: Role = r.role === 'admin' || r.role === 'viewer' ? r.role : 'student';
      if (!email || !email.includes('@')) {
        results.push({ email, status: 'error', message: 'missing or invalid email' });
        continue;
      }
      if (!fullName) {
        results.push({ email, status: 'error', message: 'missing name' });
        continue;
      }
      const { data: existing } = await admin.from('profiles').select('user_id').eq('email', email).maybeSingle();
      if (existing) {
        const { error } = await admin
          .from('profiles')
          .update({ full_name: fullName, student_id: studentId || null, role })
          .eq('user_id', existing.user_id);
        results.push(error ? { email, status: 'error', message: error.message } : { email, status: 'updated' });
        continue;
      }
      if (studentId.length < 6) {
        results.push({ email, status: 'error', message: 'the student ID is shorter than 6 characters, the minimum password length' });
        continue;
      }
      const { data: created, error: createError } = await admin.auth.admin.createUser({
        email,
        password: studentId,
        email_confirm: true,
        user_metadata: { full_name: fullName },
      });
      if (createError || !created.user) {
        results.push({ email, status: 'error', message: createError?.message ?? 'could not create the account' });
        continue;
      }
      const { error: profileError } = await admin.from('profiles').insert({
        user_id: created.user.id,
        full_name: fullName,
        email,
        student_id: studentId,
        role,
        must_change_password: true,
      });
      results.push(profileError ? { email, status: 'error', message: profileError.message } : { email, status: 'created' });
    }
    await log('admin_roster_imported', {
      rows: rows.length,
      created: results.filter((x) => x.status === 'created').length,
      updated: results.filter((x) => x.status === 'updated').length,
      errors: results.filter((x) => x.status === 'error').length,
    });
    return json({ results });
  }

  if (body.action === 'reset-password') {
    const { data: p } = await admin.from('profiles').select('user_id, student_id, email').eq('user_id', body.user_id ?? '').maybeSingle();
    if (!p) return json({ error: 'Unknown user.' }, 404);
    if (!p.student_id || p.student_id.length < 6) return json({ error: 'No usable student ID for this user.' }, 400);
    const { error } = await admin.auth.admin.updateUserById(p.user_id, { password: p.student_id });
    if (error) return json({ error: error.message }, 400);
    await admin.from('profiles').update({ must_change_password: true }).eq('user_id', p.user_id);
    await log('admin_password_reset', { user_id: p.user_id });
    return json({ ok: true });
  }

  return json({ error: 'Unknown action.' }, 400);
});
