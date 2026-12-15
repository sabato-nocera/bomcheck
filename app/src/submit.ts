// Sending a submission to the course's storage service (server/Code.gs, a Google Apps Script
// web app). Nothing is kept in the browser: the page holds the submission in memory until the
// service confirms it was saved.
//
// The request is a single POST whose body is plain text, so that the browser sends it without
// a CORS preflight (Apps Script cannot answer one). The body is a small JSON envelope; the
// submission inside it is gzip-compressed and base64-encoded when the browser can compress.
// The BOM file is compressed on its own as well, so that its exact bytes are stored.
import type { CheckResult, StoredSummary } from '@bomcheck/checker/meta';

export const MAX_BOM_BYTES = 10 * 1024 * 1024;
export const MAX_CONVERSATION_BYTES = 10 * 1024 * 1024;
export const MAX_LINK_CHARS = 2000;

/** The submission format; the storage service refuses other versions (an old page in a browser cache). */
export const FORMAT_VERSION = 3;

export interface SubmissionPayload {
  /** Generated once per check; a retry of the same check reuses it, so the service saves it once. */
  clientId: string;
  /** The group name and number as typed, joined with "_"; the service normalizes them. */
  group: string;
  /** The link and the conversation are empty when the LLM was not used. */
  form: { usedLlm: boolean; link: string; conversation: string };
  file: { name: string; bytes: number; sha256: string; encoding: 'gzip+base64' | 'base64'; data: string };
  signed: { sha256: string; text: string } | null;
  notSigned: string[] | null;
  result: CheckResult;
  summary: StoredSummary;
  tool: { name: string; version: string; rules: string; build: { commit: string; builtAt: string } };
  /** The result as the students saw it, in plain text (stored as result-summary.txt). */
  summaryText: string;
  checkedAt: string;
  ms: number;
}

export interface Envelope {
  bomcheck: 'submission';
  v: typeof FORMAT_VERSION;
  encoding: 'gzip+base64' | 'json';
  data: string | SubmissionPayload;
}

export interface Receipt {
  ok: true;
  group: string;
  seq: number;
  receipt: string;
  receivedAt: string;
  receivedAtLocal?: string;
  timeZone?: string;
  repeated?: boolean;
}

/** codes: network, server, invalid, too-large, unknown-group, busy, outdated, server-error */
export class SubmitError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** "blue 4", "Blue-4", "BLUE_04" and "blue4" all become BLUE_4 (the same rule as the service). */
export function normalizeGroup(s: string): string {
  const t = s.trim().toUpperCase().replace(/[\s-]+/g, '_').replace(/_+/g, '_');
  const m = /^([A-ZÀ-Þ]+)_?0*(\d+)$/.exec(t);
  return m ? `${m[1]}_${m[2]}` : t;
}

/** Whether a normalized ID has the COLOR_N shape (it may still not be a group of the course). */
export const groupLooksValid = (id: string) => /^[A-ZÀ-Þ]+_\d+$/.test(id);

/** The group name is a colour: letters only. */
export const groupNameLooksValid = (s: string) => /^[A-Za-z\u00C0-\u00FF]+$/.test(s.trim());

/** The group number: digits only. */
export const groupNumberLooksValid = (s: string) => /^\d{1,5}$/.test(s.trim());

export const isWebLink = (s: string) => s.length <= MAX_LINK_CHARS && /^https?:\/\/\S+$/i.test(s);

/** UTF-8 size of a string without encoding it. */
export function utf8Length(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function gzip(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined') return null;
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function base64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** The file part of a payload: the exact bytes, gzip-compressed when possible. */
export async function encodeFile(name: string, bytes: Uint8Array, sha256: string): Promise<SubmissionPayload['file']> {
  const z = await gzip(bytes);
  return z ? { name, bytes: bytes.length, sha256, encoding: 'gzip+base64', data: base64(z) } : { name, bytes: bytes.length, sha256, encoding: 'base64', data: base64(bytes) };
}

export async function encodeEnvelope(payload: SubmissionPayload): Promise<Envelope> {
  const z = await gzip(new TextEncoder().encode(JSON.stringify(payload)));
  return z ? { bomcheck: 'submission', v: FORMAT_VERSION, encoding: 'gzip+base64', data: base64(z) } : { bomcheck: 'submission', v: FORMAT_VERSION, encoding: 'json', data: payload };
}

/** Sends the envelope and returns the service's receipt, or throws a SubmitError. */
export async function sendSubmission(url: string, envelope: Envelope, opts: { timeoutMs?: number; fetchImpl?: typeof fetch } = {}): Promise<Receipt> {
  const f = opts.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 120000);
  let res: Response;
  try {
    // No headers: the body is sent as text/plain, which needs no CORS preflight.
    res = await f(url, { method: 'POST', body: JSON.stringify(envelope), redirect: 'follow', credentials: 'omit', signal: controller.signal });
  } catch (e) {
    const aborted = e instanceof DOMException && e.name === 'AbortError';
    throw new SubmitError('network', aborted ? 'The course server did not answer in time.' : 'The course server could not be reached. Check your internet connection.');
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) throw new SubmitError('server', `The course server answered with an error (HTTP ${res.status}).`);
  const text = await res.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new SubmitError('server', 'The course server answered with an unexpected page instead of a receipt.');
  }
  const b = body as Partial<Receipt> & { ok?: boolean; code?: string; message?: string };
  if (b && b.ok === true && typeof b.seq === 'number' && typeof b.group === 'string' && typeof b.receivedAt === 'string') {
    return { ok: true, group: b.group, seq: b.seq, receipt: b.receipt ?? `${b.group} #${b.seq}`, receivedAt: b.receivedAt, receivedAtLocal: b.receivedAtLocal, timeZone: b.timeZone, repeated: b.repeated };
  }
  throw new SubmitError(typeof b?.code === 'string' ? b.code : 'server', typeof b?.message === 'string' && b.message ? b.message : 'The submission was not saved.');
}

/** The service's address, from config.json next to the page. Null when it is not set. */
export async function loadSubmitUrl(): Promise<string | null> {
  try {
    const res = await fetch('./config.json', { cache: 'no-store' });
    if (!res.ok) return null;
    const cfg = (await res.json()) as { submitUrl?: unknown };
    const url = typeof cfg.submitUrl === 'string' ? cfg.submitUrl.trim() : '';
    return /^https:\/\/\S+$/.test(url) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(url) ? url : null;
  } catch {
    return null;
  }
}
