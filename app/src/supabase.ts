import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

export const configured = !!url && !!key;
export const supabase = createClient(url ?? 'http://localhost', key ?? 'missing', {
  auth: { persistSession: true, autoRefreshToken: true },
});

/** Turn a Supabase/PostgREST error into a sentence. */
export function errorText(e: unknown): string {
  if (!e) return 'Unknown error.';
  if (typeof e === 'string') return e;
  const m = (e as { message?: string }).message;
  return m ?? JSON.stringify(e);
}
