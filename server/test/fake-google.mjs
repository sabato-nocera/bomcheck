// A small stand-in for the Google Apps Script services that server/Code.gs uses, so the script
// can be run and tested in Node: DriveApp, SpreadsheetApp, Utilities, PropertiesService,
// LockService, CacheService, ContentService, Session and Logger. Only the methods Code.gs calls
// are implemented, with the same names and the same behaviour where it matters (signed byte
// arrays, charsets, formula strings, thrown errors).
import { createHash, randomUUID } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';

const toSigned = (buf) => Array.from(buf, (b) => (b > 127 ? b - 256 : b));
const fromSigned = (arr) => Buffer.from(Array.from(arr, (b) => (b + 256) % 256));

class FakeBlob {
  constructor(bytes, contentType = 'application/octet-stream', name = null) {
    this.bytes = bytes;
    this.contentType = contentType;
    this.name = name;
  }
  getBytes() {
    return toSigned(this.bytes);
  }
  getDataAsString(charset = 'UTF-8') {
    if (!/^utf-?8$/i.test(charset)) throw new Error(`fake: unsupported charset ${charset}`);
    return this.bytes.toString('utf8');
  }
  setDataFromString(s, charset = 'UTF-8') {
    if (typeof charset !== 'string' || !/^utf-?8$/i.test(charset)) throw new Error(`fake: setDataFromString needs a charset string, got ${charset}`);
    this.bytes = Buffer.from(s, 'utf8');
    return this;
  }
  setName(n) {
    this.name = n;
    return this;
  }
  getName() {
    return this.name;
  }
  getContentType() {
    return this.contentType;
  }
}

class Iter {
  constructor(items) {
    this.items = items;
    this.i = 0;
  }
  hasNext() {
    return this.i < this.items.length;
  }
  next() {
    if (!this.hasNext()) throw new Error('fake: no more items');
    return this.items[this.i++];
  }
}

export class FakeGoogle {
  constructor({ timeZone = 'Europe/Rome' } = {}) {
    this.timeZone = timeZone;
    this.nextId = 1;
    this.items = new Map(); // id -> folder | file
    this.sheets = new Map(); // spreadsheet id -> FakeSpreadsheet
    this.properties = new Map();
    this.cache = new Map();
    this.logs = [];
    this.lockAvailable = true;
    this.failures = []; // functions (op, detail) => Error | undefined, consumed when they return an error
    this.root = this._folder('My Drive', null);
  }

  /** Make the next operation that matches `op` throw. */
  failNext(op, message = `fake: ${op} failed`) {
    this.failures.push((o) => (o === op ? new Error(message) : undefined));
  }
  _maybeFail(op) {
    for (let i = 0; i < this.failures.length; i++) {
      const err = this.failures[i](op);
      if (err) {
        this.failures.splice(i, 1);
        throw err;
      }
    }
  }

  _id() {
    return `id${String(this.nextId++).padStart(5, '0')}`;
  }

  _folder(name, parentId) {
    const g = this;
    const folder = {
      kind: 'folder',
      id: this._id(),
      name,
      parentId,
      trashed: false,
      getId: () => folder.id,
      getName: () => folder.name,
      setName: (n) => {
        g._maybeFail('folder.setName');
        folder.name = n;
        return folder;
      },
      getUrl: () => `https://drive.google.com/drive/folders/${folder.id}`,
      isTrashed: () => folder.trashed,
      createFolder: (n) => {
        g._maybeFail('folder.createFolder');
        return g._folder(n, folder.id);
      },
      getFoldersByName: (n) => new Iter(g._children(folder.id).filter((x) => x.kind === 'folder' && x.name === n && !x.trashed)),
      getFolders: () => new Iter(g._children(folder.id).filter((x) => x.kind === 'folder' && !x.trashed)),
      getFiles: () => new Iter(g._children(folder.id).filter((x) => x.kind === 'file' && !x.trashed)),
      createFile: (blob) => {
        if (!(blob instanceof FakeBlob)) throw new Error('fake: createFile expects a Blob');
        g._maybeFail('folder.createFile');
        return g._file(blob.name || 'Untitled', blob.contentType, blob.bytes, folder.id);
      },
    };
    this.items.set(folder.id, folder);
    return folder;
  }

  _file(name, mimeType, bytes, parentId) {
    const g = this;
    const file = {
      kind: 'file',
      id: this._id(),
      name,
      mimeType,
      bytes,
      parentId,
      trashed: false,
      getId: () => file.id,
      getName: () => file.name,
      getUrl: () => `https://drive.google.com/file/d/${file.id}/view`,
      getBlob: () => new FakeBlob(file.bytes, file.mimeType, file.name),
      moveTo: (dest) => {
        file.parentId = dest.getId();
        return file;
      },
    };
    this.items.set(file.id, file);
    return file;
  }

  _children(id) {
    return [...this.items.values()].filter((x) => x.parentId === id);
  }

  /** Path-like view of the Drive, for assertions: { 'bomcheck submissions/BLUE_4/... #001/result.json': Buffer }. */
  tree() {
    const out = {};
    const walk = (folder, prefix) => {
      for (const c of this._children(folder.id)) {
        const p = prefix ? `${prefix}/${c.name}` : c.name;
        if (c.kind === 'folder') {
          out[`${p}/`] = null;
          walk(c, p);
        } else out[p] = c.bytes;
      }
    };
    walk(this.root, '');
    return out;
  }

  /** Writes the fake Drive to a directory, and each sheet as a JSON array of rows. */
  dump(dir) {
    for (const [p, bytes] of Object.entries(this.tree())) {
      const full = join(dir, p);
      if (bytes === null) mkdirSync(full, { recursive: true });
      else {
        mkdirSync(join(full, '..'), { recursive: true });
        writeFileSync(full, bytes);
      }
    }
    for (const ss of this.sheets.values()) {
      for (const sh of ss._sheets) {
        mkdirSync(join(dir, '_sheets'), { recursive: true });
        writeFileSync(join(dir, '_sheets', `${ss.name} - ${sh.name}.json`), JSON.stringify(sh.rows, null, 1));
      }
    }
  }

  _spreadsheet(name) {
    const g = this;
    const file = this._file(name, 'application/vnd.google-apps.spreadsheet', Buffer.alloc(0), this.root.id);
    const mkSheet = (n) => {
      const sheet = {
        name: n,
        rows: [],
        frozen: 0,
        getName: () => sheet.name,
        setName: (x) => {
          sheet.name = x;
          return sheet;
        },
        appendRow: (row) => {
          g._maybeFail('sheet.appendRow');
          if (!Array.isArray(row)) throw new Error('fake: appendRow expects an array');
          for (const v of row) if (typeof v === 'string' && v.length > 50000) throw new Error('fake: cell longer than 50000 characters');
          sheet.rows.push([...row]);
          return sheet;
        },
        getLastRow: () => sheet.rows.length,
        getLastColumn: () => sheet.rows.reduce((m, r) => Math.max(m, r.reduce((k, v, j) => (v !== undefined && v !== null && v !== '' ? j + 1 : k), 0)), 0),
        setFrozenRows: (k) => {
          sheet.frozen = k;
          return sheet;
        },
        getRange: (r, c, nr = 1, nc = 1) => {
          const range = {
            setValues: (vals) => {
              if (vals.length !== nr || vals.some((v) => v.length !== nc)) throw new Error('fake: setValues size does not match the range');
              for (let i = 0; i < nr; i++) {
                while (sheet.rows.length < r + i) sheet.rows.push([]);
                for (let j = 0; j < nc; j++) sheet.rows[r - 1 + i][c - 1 + j] = vals[i][j];
              }
              return range;
            },
            getValues: () => {
              const out = [];
              for (let i = 0; i < nr; i++) {
                const row = [];
                for (let j = 0; j < nc; j++) {
                  const v = (sheet.rows[r - 1 + i] || [])[c - 1 + j];
                  row.push(v === undefined || v === null ? '' : v);
                }
                out.push(row);
              }
              return out;
            },
            setFontWeight: () => range,
            clearContent: () => {
              for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) if (sheet.rows[r - 1 + i]) sheet.rows[r - 1 + i][c - 1 + j] = '';
              return range;
            },
          };
          return range;
        },
      };
      return sheet;
    };
    const ss = {
      id: file.id,
      name,
      _sheets: [mkSheet('Sheet1')],
      getId: () => ss.id,
      getName: () => ss.name,
      getUrl: () => `https://docs.google.com/spreadsheets/d/${ss.id}/edit`,
      getSheets: () => [...ss._sheets],
      getSheetByName: (n) => ss._sheets.find((s) => s.name === n) || null,
      insertSheet: (n) => {
        if (ss._sheets.some((s) => s.name === n)) throw new Error(`fake: a sheet named ${n} already exists`);
        const s = mkSheet(n);
        ss._sheets.push(s);
        return s;
      },
    };
    this.sheets.set(ss.id, ss);
    return ss;
  }

  /** The globals Code.gs runs with. */
  globals() {
    const g = this;
    const byId = (id) => {
      const it = g.items.get(id);
      if (!it) throw new Error(`fake: no item with id ${id}`);
      return it;
    };
    return {
      DriveApp: {
        createFolder: (n) => g._folder(n, g.root.id),
        getFolderById: (id) => {
          const f = byId(id);
          if (f.kind !== 'folder') throw new Error('fake: not a folder');
          return f;
        },
        getFileById: (id) => byId(id),
        getRootFolder: () => g.root,
      },
      SpreadsheetApp: {
        create: (n) => g._spreadsheet(n),
        openById: (id) => {
          const ss = g.sheets.get(id);
          if (!ss || g.items.get(id)?.trashed) throw new Error(`fake: spreadsheet ${id} not found`);
          return ss;
        },
      },
      Utilities: {
        base64Decode: (s) => {
          const t = String(s);
          if (!/^[A-Za-z0-9+/]*={0,2}$/.test(t) || t.length % 4 === 1) throw new Error('Exception: Could not decode string.');
          return toSigned(Buffer.from(t, 'base64'));
        },
        newBlob: (data, contentType, name) => {
          const bytes = typeof data === 'string' ? Buffer.from(data, 'utf8') : fromSigned(data);
          return new FakeBlob(bytes, contentType, name ?? null);
        },
        ungzip: (blob) => new FakeBlob(gunzipSync(blob.bytes), 'application/octet-stream', null),
        computeDigest: (alg, value, charset) => {
          if (alg !== 'SHA_256') throw new Error(`fake: unsupported digest ${alg}`);
          let bytes;
          if (typeof value === 'string') {
            if (charset !== 'UTF_8') throw new Error('fake: computeDigest on a string needs Utilities.Charset.UTF_8');
            bytes = Buffer.from(value, 'utf8');
          } else bytes = fromSigned(value);
          return toSigned(createHash('sha256').update(bytes).digest());
        },
        DigestAlgorithm: { SHA_256: 'SHA_256' },
        Charset: { UTF_8: 'UTF_8', US_ASCII: 'US_ASCII' },
        formatDate: (date, tz, pattern) => formatDate(date, tz, pattern),
        getUuid: () => randomUUID(),
      },
      Session: { getScriptTimeZone: () => g.timeZone },
      PropertiesService: {
        getScriptProperties: () => ({
          getProperty: (k) => (g.properties.has(k) ? g.properties.get(k) : null),
          setProperty: (k, v) => {
            g.properties.set(k, String(v));
          },
          getProperties: () => Object.fromEntries(g.properties),
        }),
      },
      LockService: {
        getScriptLock: () => {
          let held = false;
          return {
            tryLock: () => {
              if (!g.lockAvailable) return false;
              held = true;
              return true;
            },
            waitLock: () => {
              if (!g.lockAvailable) throw new Error('Lock timeout');
              held = true;
            },
            releaseLock: () => {
              held = false;
            },
            hasLock: () => held,
          };
        },
      },
      CacheService: {
        getScriptCache: () => ({
          get: (k) => {
            const e = g.cache.get(k);
            if (!e || e.expires < Date.now()) return null;
            return e.value;
          },
          put: (k, v, seconds = 600) => {
            if (String(v).length > 100 * 1024) throw new Error('fake: cache value larger than 100 KB');
            if (seconds > 21600) throw new Error('fake: cache expiration above 21600 s');
            g.cache.set(k, { value: String(v), expires: Date.now() + seconds * 1000 });
          },
          remove: (k) => {
            g.cache.delete(k);
          },
        }),
      },
      ContentService: {
        createTextOutput: (content) => {
          const out = {
            content: String(content),
            mime: 'text/plain',
            setMimeType: (m) => {
              out.mime = m;
              return out;
            },
            getContent: () => out.content,
          };
          return out;
        },
        MimeType: { JSON: 'application/json', TEXT: 'text/plain' },
      },
      Logger: { log: (...a) => g.logs.push(a.join(' ')) },
    };
  }

  /** Loads Code.gs (or the given source) and returns its global functions. */
  load(source = readFileSync(new URL('../Code.gs', import.meta.url), 'utf8')) {
    const ctx = vm.createContext({ ...this.globals(), console });
    vm.runInContext(source, ctx, { filename: 'Code.gs' });
    return ctx;
  }
}

/** The subset of java.text.SimpleDateFormat that Code.gs uses: yyyy MM dd HH mm ss. */
export function formatDate(date, tz, pattern) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
      .formatToParts(date)
      .map((p) => [p.type, p.value]),
  );
  return pattern.replace(/yyyy|MM|dd|HH|mm|ss/g, (t) => ({ yyyy: parts.year, MM: parts.month, dd: parts.day, HH: parts.hour, mm: parts.minute, ss: parts.second })[t]);
}
