// Interaction tracking: events are queued and sent in batches to log_events().
import { supabase } from './supabase';

export const sessionId: string = crypto.randomUUID();
type Detail = Record<string, unknown> | undefined;
interface Ev {
  kind: string;
  detail?: Detail;
  at: string;
  session: string;
}

let queue: Ev[] = [];
let timer: number | undefined;
let enabled = false;

export function enableTracking(on: boolean): void {
  enabled = on;
  if (on) void flush();
}

export function track(kind: string, detail?: Detail): void {
  queue.push({ kind, detail, at: new Date().toISOString(), session: sessionId });
  if (queue.length >= 25) void flush();
  else if (timer === undefined) timer = window.setTimeout(() => void flush(), 8000);
}

export async function flush(): Promise<void> {
  if (timer !== undefined) {
    window.clearTimeout(timer);
    timer = undefined;
  }
  if (!enabled || queue.length === 0) return;
  const batch = queue.slice(0, 200);
  queue = queue.slice(200);
  const { error } = await supabase.rpc('log_events', { p_events: batch });
  if (error) queue = [...batch, ...queue].slice(-1000); // retry later, keep memory bounded
}

// Time on page: visibility changes and a heartbeat while visible.
document.addEventListener('visibilitychange', () => {
  track(document.visibilityState === 'visible' ? 'page_visible' : 'page_hidden');
  if (document.visibilityState === 'hidden') void flush();
});
window.setInterval(() => {
  if (document.visibilityState === 'visible') track('heartbeat');
}, 60000);
window.addEventListener('error', (e) => track('client_error', { message: String(e.message).slice(0, 300) }));
