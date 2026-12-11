import { FIELD_STATES, type FieldState, type StoredSummary } from '@bomcheck/checker/meta';
import { fetchAll, type Group, type Membership, type Profile, type Upload } from '../api';

export interface AdminData {
  profiles: Profile[];
  groups: Group[];
  memberships: Membership[];
  uploads: Upload[];
  loadedAt: number;
}

export async function loadAdminData(): Promise<AdminData> {
  const [profiles, groups, memberships, uploads] = await Promise.all([
    fetchAll<Profile>('profiles', '*', 'created_at'),
    fetchAll<Group>('groups', '*', 'created_at'),
    fetchAll<Membership>('memberships', '*', 'joined_at'),
    fetchAll<Upload>('uploads', '*', 'created_at'),
  ]);
  return { profiles, groups, memberships, uploads, loadedAt: Date.now() };
}

export const byId = <T extends { id: string }>(rows: T[]) => new Map(rows.map((r) => [r.id, r]));
export const profileMap = (rows: Profile[]) => new Map(rows.map((r) => [r.user_id, r]));

export function currentGroupOf(memberships: Membership[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const r of memberships) if (!r.left_at) m.set(r.user_id, r.group_id);
  return m;
}

// ---------------------------------------------------------------- CSV

export function csv(rows: Record<string, unknown>[], columns?: string[]): string {
  const cols = columns ?? [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const cell = (v: unknown) => {
    if (v === null || v === undefined) return '';
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\r\n') + '\r\n';
}

/** Parse CSV text (comma or semicolon separated, quotes allowed). */
export function parseCsv(text: string): string[][] {
  const clean = text.replace(/^﻿/, '');
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? '';
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : firstLine.includes('\t') && !firstLine.includes(',') ? '\t' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]!;
    if (quoted) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && clean[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows.map((r) => r.map((c) => c.trim()));
}

export interface RosterRow {
  full_name: string;
  email: string;
  student_id: string;
  role?: string;
}

const HEADER_ALIASES: Record<keyof RosterRow, string[]> = {
  full_name: ['full_name', 'name', 'full name', 'nome', 'student', 'studente'],
  email: ['email', 'e-mail', 'mail'],
  student_id: ['student_id', 'student id', 'id', 'matricola', 'student number', 'studentid'],
  role: ['role', 'ruolo'],
};

/** Roster rows from CSV: a header row (any order) or columns full_name, email, student_id[, role]. */
export function rosterFromCsv(text: string): { rows: RosterRow[]; problems: string[] } {
  const table = parseCsv(text);
  const problems: string[] = [];
  if (table.length === 0) return { rows: [], problems: ['No rows.'] };
  const header = table[0]!.map((h) => h.toLowerCase());
  const hasHeader = header.some((h) => HEADER_ALIASES.email.includes(h));
  const index: Partial<Record<keyof RosterRow, number>> = {};
  if (hasHeader) {
    for (const key of Object.keys(HEADER_ALIASES) as (keyof RosterRow)[]) {
      const i = header.findIndex((h) => HEADER_ALIASES[key].includes(h));
      if (i >= 0) index[key] = i;
    }
    // "nome" + "cognome" columns
    const surname = header.findIndex((h) => ['cognome', 'surname', 'last name', 'last_name'].includes(h));
    const first = header.findIndex((h) => ['nome', 'first name', 'first_name', 'given name'].includes(h));
    if (surname >= 0 && first >= 0) index.full_name = -1;
    const body = table.slice(1);
    const rows = body.map((r) => ({
      full_name: index.full_name === -1 ? `${r[first] ?? ''} ${r[surname] ?? ''}`.trim() : r[index.full_name ?? -2] ?? '',
      email: r[index.email ?? -2] ?? '',
      student_id: r[index.student_id ?? -2] ?? '',
      role: index.role !== undefined ? r[index.role] : undefined,
    }));
    if (index.email === undefined) problems.push('No email column.');
    if (index.student_id === undefined) problems.push('No student ID column.');
    return { rows, problems };
  }
  const rows = table.map((r) => ({ full_name: r[0] ?? '', email: r[1] ?? '', student_id: r[2] ?? '', role: r[3] }));
  return { rows, problems };
}

// ---------------------------------------------------------------- field-state aggregation

export type Counts = Record<FieldState, number>;
export function aggregate(summaries: StoredSummary[], breakdown: 'category' | 'type'): Map<string, { components: number; elements: Map<string, Counts> }> {
  const out = new Map<string, { components: number; elements: Map<string, Counts> }>();
  for (const s of summaries) {
    const src = breakdown === 'category' ? s.byCategory : s.byType ?? {};
    for (const [key, v] of Object.entries(src)) {
      if (!v.components) continue;
      const entry = out.get(key) ?? { components: 0, elements: new Map<string, Counts>() };
      entry.components += v.components;
      for (const [el, counts] of Object.entries(v.elements)) {
        const acc = entry.elements.get(el) ?? (Object.fromEntries(FIELD_STATES.map((f) => [f, 0])) as Counts);
        for (const f of FIELD_STATES) acc[f] += (counts as Counts)[f] ?? 0;
        entry.elements.set(el, acc);
      }
      out.set(key, entry);
    }
  }
  return out;
}

