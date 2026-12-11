// One-off setup run by the deploy workflow: creates (or promotes) the first administrator
// and stores the GitHub token that lets the database trigger the verification job.
import { createClient } from '@supabase/supabase-js';

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY;
if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_SECRET_KEY are required.');
const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
const password = process.env.ADMIN_PASSWORD ?? '';
const name = process.env.ADMIN_NAME?.trim() || 'Administrator';

async function findUserId(address: string): Promise<string | undefined> {
  for (let page = 1; page < 50; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    const hit = data.users.find((u) => u.email?.toLowerCase() === address);
    if (hit) return hit.id;
    if (data.users.length < 200) return undefined;
  }
  return undefined;
}

if (email) {
  let userId = await findUserId(email);
  if (!userId) {
    if (password.length < 8) throw new Error('ADMIN_PASSWORD must have at least 8 characters to create the administrator.');
    const { data, error } = await db.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: name } });
    if (error || !data.user) throw new Error(`Cannot create the administrator: ${error?.message}`);
    userId = data.user.id;
    console.log('administrator account created');
  }
  const { error } = await db
    .from('profiles')
    .upsert({ user_id: userId, email, full_name: name, role: 'admin', must_change_password: false }, { onConflict: 'user_id' });
  if (error) throw new Error(`Cannot store the administrator profile: ${error.message}`);
  console.log('administrator profile ready');
}

const token = process.env.DISPATCH_TOKEN?.trim();
const repo = process.env.GITHUB_REPOSITORY?.trim();
if (token && repo) {
  for (const [secretName, value] of [
    ['bomcheck_dispatch_token', token],
    ['bomcheck_github_repo', repo],
  ]) {
    const { error } = await db.rpc('set_vault_secret', { p_name: secretName, p_value: value });
    if (error) throw new Error(`Cannot store ${secretName}: ${error.message}`);
  }
  console.log('verification trigger configured');
} else {
  console.log('DISPATCH_TOKEN not set: uploads are verified by the hourly schedule only');
}
