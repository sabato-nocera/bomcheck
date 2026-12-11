// Interaction events, written to the browser's log (see log.ts). Nothing is sent anywhere.
import { append } from './log';

export function track(kind: string, detail?: Record<string, unknown>): void {
  void append(kind, detail).catch(() => undefined);
}

export function startTracking(): void {
  track('page_opened', {
    screen: `${window.screen.width}x${window.screen.height}`,
    viewport: `${window.innerWidth}x${window.innerHeight}`,
    language: navigator.language,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    userAgent: navigator.userAgent,
  });
  document.addEventListener('visibilitychange', () => track(document.visibilityState === 'visible' ? 'page_visible' : 'page_hidden'));
  window.setInterval(() => {
    if (document.visibilityState === 'visible') track('heartbeat');
  }, 60000);
  window.addEventListener('error', (e) => track('page_error', { message: String(e.message).slice(0, 300) }));
}
