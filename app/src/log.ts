// The browser's log of checks and interaction events, kept in IndexedDB on this computer.
// The page never clears it; clearing the browser's site data starts a new log.
//
// Each entry carries the SHA-256 of the previous entry, so editing or removing an entry by
// hand breaks the chain:
//   hash = SHA-256( JSON.stringify([seq, at, kind, detail, prev]) ), hex-encoded
// The first entry (kind "log_started") has prev = "".
import { BOMCHECK_VERSION, RULES_VERSION } from '@bomcheck/checker/meta';

export interface LogEntry {
  seq: number;
  at: string;
  kind: string;
  detail: unknown;
  prev: string;
  hash: string;
}

interface Meta {
  id: 'meta';
  logId: string;
  startedAt: string;
}

export interface LogExport {
  format: 'bomcheck-log';
  formatVersion: 1;
  tool: { name: 'bomcheck'; version: string; rules: string };
  logId: string;
  startedAt: string;
  exportedAt: string;
  /** False when the browser refused storage and the log covers this page visit only. */
  persistent: boolean;
  hash: string;
  entries: LogEntry[];
}

const DB_NAME = 'bomcheck-log';

export async function sha256Hex(data: BufferSource | string): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const done = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('entries', { keyPath: 'seq' });
        req.result.createObjectStore('meta', { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

let dbPromise: Promise<IDBDatabase | null> | undefined;
const db = () => (dbPromise ??= openDb());

// Fallback when IndexedDB is unavailable (some private windows): this page visit only.
const memory: { meta?: Meta; entries: LogEntry[] } = { entries: [] };

export async function isPersistent(): Promise<boolean> {
  return (await db()) !== null;
}

async function getMeta(d: IDBDatabase | null): Promise<Meta | undefined> {
  if (!d) return memory.meta;
  return (await done(d.transaction('meta').objectStore('meta').get('meta'))) as Meta | undefined;
}

async function lastEntry(d: IDBDatabase | null): Promise<LogEntry | undefined> {
  if (!d) return memory.entries[memory.entries.length - 1];
  const cursor = await done(d.transaction('entries').objectStore('entries').openCursor(null, 'prev'));
  return (cursor?.value as LogEntry | undefined) ?? undefined;
}

async function write(d: IDBDatabase | null, kind: string, detail: unknown, meta?: Meta): Promise<LogEntry> {
  const last = await lastEntry(d);
  const seq = (last?.seq ?? 0) + 1;
  const prev = last?.hash ?? '';
  const at = new Date().toISOString();
  // Round-trip through JSON so the stored detail is exactly what was hashed.
  const clean: unknown = detail === undefined ? null : JSON.parse(JSON.stringify(detail));
  const hash = await sha256Hex(JSON.stringify([seq, at, kind, clean, prev]));
  const entry: LogEntry = { seq, at, kind, detail: clean, prev, hash };
  if (!d) {
    if (meta) memory.meta = meta;
    memory.entries.push(entry);
    return entry;
  }
  const tx = d.transaction(meta ? ['entries', 'meta'] : ['entries'], 'readwrite');
  tx.objectStore('entries').add(entry);
  if (meta) tx.objectStore('meta').put(meta);
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
  return entry;
}

// One writer at a time, also across tabs of the same browser.
let queue: Promise<unknown> = Promise.resolve();
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const locks = (navigator as Navigator & { locks?: LockManager }).locks;
  const run = locks ? () => locks.request('bomcheck-log', fn) as Promise<T> : fn;
  const next = queue.then(run, run);
  queue = next.catch(() => undefined);
  return next;
}

async function ensureStarted(d: IDBDatabase | null): Promise<Meta> {
  const existing = await getMeta(d);
  if (existing) return existing;
  const meta: Meta = { id: 'meta', logId: crypto.randomUUID(), startedAt: new Date().toISOString() };
  await write(d, 'log_started', { userAgent: navigator.userAgent, persistent: d !== null, version: BOMCHECK_VERSION, rules: RULES_VERSION }, meta);
  return meta;
}

/** Append an entry to the log and return it. */
export function append(kind: string, detail?: unknown): Promise<LogEntry> {
  return exclusive(async () => {
    const d = await db();
    await ensureStarted(d);
    return write(d, kind, detail);
  });
}

export async function allEntries(): Promise<LogEntry[]> {
  const d = await db();
  if (!d) return [...memory.entries];
  return (await done(d.transaction('entries').objectStore('entries').getAll())) as LogEntry[];
}

/** The most recent "check" entry, if any. */
export async function lastCheck(): Promise<LogEntry | undefined> {
  const entries = await allEntries();
  for (let i = entries.length - 1; i >= 0; i--) if (entries[i]!.kind === 'check') return entries[i];
  return undefined;
}

export async function exportLog(): Promise<LogExport> {
  return exclusive(async () => {
    const d = await db();
    const meta = await ensureStarted(d);
    const entries = d ? ((await done(d.transaction('entries').objectStore('entries').getAll())) as LogEntry[]) : [...memory.entries];
    return {
      format: 'bomcheck-log',
      formatVersion: 1,
      tool: { name: 'bomcheck', version: BOMCHECK_VERSION, rules: RULES_VERSION },
      logId: meta.logId,
      startedAt: meta.startedAt,
      exportedAt: new Date().toISOString(),
      persistent: d !== null,
      hash: 'SHA-256 of JSON.stringify([seq, at, kind, detail, prev]); prev is the previous entry hash, "" for the first entry',
      entries,
    };
  });
}

export async function logStatus(): Promise<{ startedAt?: string; checks: number; persistent: boolean }> {
  const d = await db();
  const meta = await getMeta(d);
  const entries = await allEntries();
  return { startedAt: meta?.startedAt, checks: entries.filter((e) => e.kind === 'check').length, persistent: d !== null };
}
