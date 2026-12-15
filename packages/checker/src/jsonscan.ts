// A small JSON scanner, used when JSON.parse fails or before a file is rewritten:
//  - locate the first syntax error, with a cause a student can act on (browsers word their
//    JSON.parse errors differently, and some give no position at all);
//  - find what parsing would silently change: keys written twice in one object (only the last
//    survives) and numbers that cannot be stored exactly (they get rounded).

export interface JsonProblem {
  /** Offset in the text (UTF-16 code units). */
  pos: number;
  line: number;
  column: number;
  message: string;
}

export interface ScanResult {
  error?: JsonProblem;
  duplicateKeys: (JsonProblem & { key: string; firstLine: number })[];
  inexactNumbers: (JsonProblem & { lexeme: string })[];
}

/** 1-based line and column of an offset. */
export function lineColumn(text: string, pos: number): { line: number; column: number } {
  let line = 1;
  let start = 0;
  for (let i = 0; i < pos && i < text.length; i++) {
    const c = text.charCodeAt(i);
    // LF, CRLF and a lone CR each end one line.
    if (c === 10 || (c === 13 && text.charCodeAt(i + 1) !== 10)) {
      line++;
      start = i + 1;
    }
  }
  return { line, column: pos - start + 1 };
}

/**
 * lineColumn for many offsets in the same text: the line starts are found once (on the first
 * call), then each offset is located by binary search. Same rules as lineColumn.
 */
export function lineIndex(text: string): (pos: number) => { line: number; column: number } {
  let starts: number[] | undefined;
  return (pos: number) => {
    if (!starts) {
      starts = [0];
      for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        if (c === 10 || (c === 13 && text.charCodeAt(i + 1) !== 10)) starts.push(i + 1);
      }
    }
    // the last line start at or before pos (a break at index i counts when i < pos)
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid]! <= pos) lo = mid;
      else hi = mid - 1;
    }
    return { line: lo + 1, column: pos - starts[lo]! + 1 };
  };
}

/** The line containing an offset, shortened around the column when very long. */
export function excerptAt(text: string, pos: number, width = 100): { excerpt: string; caret: number } {
  const start = Math.max(text.lastIndexOf('\n', pos - 1), text.lastIndexOf('\r', pos - 1)) + 1;
  const ends = [text.indexOf('\n', pos), text.indexOf('\r', pos)].filter((x) => x >= 0);
  let end = ends.length ? Math.min(...ends) : text.length;
  let line = text.slice(start, end).replace(/\r$/, '');
  let caret = pos - start;
  if (line.length > width) {
    const from = Math.max(0, Math.min(caret - Math.floor(width / 2), line.length - width));
    const cut = line.slice(from, from + width);
    line = `${from > 0 ? '…' : ''}${cut}${from + width < line.length ? '…' : ''}`;
    caret = caret - from + (from > 0 ? 1 : 0);
  }
  return { excerpt: line.replace(/\t/g, ' '), caret: Math.max(0, Math.min(caret, line.length)) };
}

/** Significant digits of a decimal number written in JSON. */
function digits(lexeme: string): string {
  const mantissa = lexeme.replace(/^-/, '').split(/[eE]/)[0]!.replace('.', '');
  return mantissa.replace(/^0+/, '').replace(/0+$/, '') || '0';
}

/** Whether a JSON number survives a parse and re-serialization unchanged in value. */
export function exactNumber(lexeme: string): boolean {
  const n = Number(lexeme);
  if (!Number.isFinite(n)) return false;
  if (Object.is(n, -0)) return true;
  return digits(lexeme) === digits(String(n).replace(/e\+?/, 'e'));
}

const WS = new Set([0x20, 0x09, 0x0a, 0x0d]);

/**
 * Scan JSON text. Stops at the first syntax error. Uses an explicit stack, so deep nesting
 * cannot overflow.
 */
export function scanJson(text: string): ScanResult {
  const out: ScanResult = { duplicateKeys: [], inexactNumbers: [] };
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const n = text.length;
  // Positions become line numbers only when a problem is reported (one index for the whole text).
  const lc = lineIndex(text);
  const problem = (pos: number, message: string): JsonProblem => ({ pos, ...lc(pos), message });
  const fail = (pos: number, message: string): ScanResult => {
    out.error = problem(atEnd(pos), message);
    return out;
  };
  // At the end of the file, point just after the last character written, not at trailing blanks.
  const atEnd = (pos: number) => {
    if (pos < n) return pos;
    let p = n;
    while (p > 0 && WS.has(text.charCodeAt(p - 1))) p--;
    return p;
  };
  const skip = () => {
    while (i < n && WS.has(text.charCodeAt(i))) i++;
  };
  const describe = (pos: number, expected: string): string => {
    if (pos >= n) return 'The file ends before the JSON is complete: a closing } or ] is missing, or the file was cut off.';
    const rest = text.slice(pos, pos + 12);
    if (rest.startsWith('//') || rest.startsWith('/*')) return 'JSON does not allow comments: remove the comment.';
    if (rest[0] === "'") return 'JSON strings and property names need double quotes ("), not single quotes.';
    const word = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest)?.[0];
    if (word === 'NaN' || word === 'Infinity' || word === 'undefined') return `${word} is not a JSON value: write a number, a string or null.`;
    if (word === 'True' || word === 'False' || word === 'None' || word === 'Null') return `${word} is not a JSON value: write ${word.toLowerCase().replace('none', 'null')} in lower case.`;
    if (word && expected.startsWith('a property name')) return `The property name ${word} needs double quotes: "${word}".`;
    const ch = text[pos]!;
    return `Unexpected ${JSON.stringify(ch)}: expected ${expected}.`;
  };

  // keys: property name -> offset of its first occurrence
  type Frame = { kind: 'object'; keys: Map<string, number>; state: 'key-or-end' | 'key' | 'colon' | 'value' | 'comma-or-end' } | { kind: 'array'; state: 'value-or-end' | 'value' | 'comma-or-end' };
  const stack: Frame[] = [];

  const readString = (): string | null => {
    const start = i;
    i++; // opening quote
    let s = '';
    while (i < n) {
      const c = text.charCodeAt(i);
      if (c === 0x22) {
        i++;
        return s;
      }
      if (c === 0x5c) {
        const e = text[i + 1];
        if (e === undefined) break;
        if ('"\\/bfnrt'.includes(e)) {
          s += e;
          i += 2;
          continue;
        }
        if (e === 'u' && /^[0-9a-fA-F]{4}$/.test(text.slice(i + 2, i + 6))) {
          s += String.fromCharCode(parseInt(text.slice(i + 2, i + 6), 16));
          i += 6;
          continue;
        }
        out.error = problem(i, `Invalid escape \\${e} in a string: use \\\\ for a backslash.`);
        return null;
      }
      if (c < 0x20) {
        out.error = problem(i, c === 10 || c === 13 ? 'A line break inside a string: a string must end on the line where it starts (write \\n for a line break).' : 'A control character inside a string.');
        return null;
      }
      s += text[i];
      i++;
    }
    out.error = problem(start, 'This string is never closed: a " is missing.');
    return null;
  };

  const readNumber = (): boolean => {
    const m = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/.exec(text.slice(i, i + 400));
    if (!m || m[0] === '-' || m[0] === '') {
      out.error = problem(i, describe(i, 'a value'));
      return false;
    }
    const next = text[i + m[0].length];
    if (next !== undefined && /[0-9.eE+\-xX]/.test(next)) {
      const token = /^[-+0-9.eExXa-fA-F]+/.exec(text.slice(i, i + 60))![0];
      out.error = problem(i, `Invalid number ${token}: JSON numbers have no leading zeros, no hexadecimal and no + sign.`);
      return false;
    }
    if (!exactNumber(m[0])) out.inexactNumbers.push({ ...problem(i, `The number ${m[0]} cannot be stored exactly and would be rounded.`), lexeme: m[0] });
    i += m[0].length;
    return true;
  };

  // A value starts at i. Returns false on error; containers push a frame.
  const readValue = (): boolean => {
    skip();
    if (i >= n) {
      out.error = problem(atEnd(i), describe(i, 'a value'));
      return false;
    }
    const c = text[i]!;
    if (c === '{') {
      stack.push({ kind: 'object', keys: new Map(), state: 'key-or-end' });
      i++;
      return true;
    }
    if (c === '[') {
      stack.push({ kind: 'array', state: 'value-or-end' });
      i++;
      return true;
    }
    if (c === '"') return readString() !== null;
    if (c === '-' || (c >= '0' && c <= '9')) return readNumber();
    for (const lit of ['true', 'false', 'null']) {
      if (text.startsWith(lit, i)) {
        i += lit.length;
        return true;
      }
    }
    out.error = problem(i, describe(i, 'a value (a string, number, object, array, true, false or null)'));
    return false;
  };

  if (!readValue()) return out;
  while (stack.length) {
    const top = stack[stack.length - 1]!;
    skip();
    if (top.kind === 'object') {
      if (top.state === 'key-or-end' || top.state === 'key') {
        if (text[i] === '}' && top.state === 'key-or-end') {
          i++;
          stack.pop();
          continue;
        }
        if (text[i] === '}' || text[i] === ']') return fail(i, 'A comma before a closing } or ]: remove the last comma.');
        if (text[i] !== '"') return fail(i, describe(i, 'a property name in double quotes'));
        const at = i;
        const key = readString();
        if (key === null) return out;
        const firstAt = top.keys.get(key);
        if (firstAt !== undefined) {
          const first = lc(firstAt).line;
          const line = lc(at).line;
          out.duplicateKeys.push({ ...problem(at, `"${key}" appears twice in the same object (lines ${first} and ${line}); only the last one is kept.`), key, firstLine: first });
        } else top.keys.set(key, at);
        top.state = 'colon';
      } else if (top.state === 'colon') {
        if (text[i] !== ':') return fail(i, i >= n ? describe(i, ':') : 'A colon : is missing after the property name.');
        i++;
        top.state = 'value';
      } else if (top.state === 'value') {
        top.state = 'comma-or-end';
        if (!readValue()) return out;
      } else {
        if (text[i] === ',') {
          i++;
          top.state = 'key';
        } else if (text[i] === '}') {
          i++;
          stack.pop();
        } else if (text[i] === '"') {
          return fail(i, 'A comma is missing before this property (probably at the end of the previous line).');
        } else return fail(i, describe(i, 'a comma or }'));
      }
    } else {
      if (top.state === 'value-or-end' && text[i] === ']') {
        i++;
        stack.pop();
        continue;
      }
      if (top.state === 'value-or-end' || top.state === 'value') {
        if (top.state === 'value' && (text[i] === ']' || text[i] === '}')) return fail(i, 'A comma before a closing } or ]: remove the last comma.');
        top.state = 'comma-or-end';
        if (!readValue()) return out;
      } else {
        if (text[i] === ',') {
          i++;
          top.state = 'value';
        } else if (text[i] === ']') {
          i++;
          stack.pop();
        } else if (i < n && /["{[\-0-9tfn]/.test(text[i]!)) {
          return fail(i, 'A comma is missing before this value (probably at the end of the previous line).');
        } else return fail(i, describe(i, 'a comma or ]'));
      }
    }
  }
  skip();
  if (i < n) return fail(i, 'There is more text after the end of the JSON document.');
  return out;
}
