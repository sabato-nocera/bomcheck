// Map JSON Pointers to line numbers in the original text with a single streaming scan.
// Only subtrees that lead to a wanted pointer are tracked, so large files stay fast.

const esc = (s: string) => s.replace(/~/g, '~0').replace(/\//g, '~1');

interface Frame {
  array: boolean;
  /** Pointer of this container, or null when no wanted pointer lies below it. */
  pointer: string | null;
  index: number;
  key: string | null;
  expectKey: boolean;
}

export function lineIndex(text: string, wanted: Iterable<string>): Map<string, number> {
  const targets = new Set(wanted);
  const found = new Map<string, number>();
  if (targets.size === 0) return found;
  const prefixes = new Set<string>(['']);
  for (const t of targets) {
    const parts = t.split('/');
    for (let k = 1; k <= parts.length; k++) prefixes.add(parts.slice(0, k).join('/'));
  }

  let line = 1;
  const stack: Frame[] = [];
  const n = text.length;
  let i = 0;

  /** Pointer of the value that starts now, recording its line if wanted; null if untracked. */
  const valuePointer = (): string | null => {
    const top = stack[stack.length - 1];
    let p: string | null;
    if (!top) p = '';
    else if (top.pointer === null) return null;
    else if (top.array) p = `${top.pointer}/${top.index}`;
    else p = top.key === null ? null : `${top.pointer}/${esc(top.key)}`;
    if (p === null) return null;
    if (top?.array || !top) {
      if (targets.has(p) && !found.has(p)) found.set(p, line);
    }
    return prefixes.has(p) ? p : null;
  };

  while (i < n) {
    const ch = text.charCodeAt(i);
    if (ch === 10 || ch === 13) {
      // LF, CRLF and a lone CR each end one line.
      line++;
      i += ch === 13 && text.charCodeAt(i + 1) === 10 ? 2 : 1;
      continue;
    }
    if (ch === 32 || ch === 9 || ch === 58 /* : */) {
      i++;
      continue;
    }
    const top = stack[stack.length - 1];
    if (ch === 34 /* " */) {
      let j = i + 1;
      let escaped = false;
      while (j < n) {
        const c = text.charCodeAt(j);
        if (c === 92) {
          escaped = true;
          j += 2;
          continue;
        }
        if (c === 34) break;
        j++;
      }
      if (top && !top.array && top.expectKey) {
        top.expectKey = false;
        if (top.pointer !== null) {
          let key = text.slice(i + 1, j);
          if (escaped) {
            try {
              key = JSON.parse(text.slice(i, j + 1)) as string;
            } catch {
              /* keep raw */
            }
          }
          top.key = key;
          const p = `${top.pointer}/${esc(key)}`;
          if (targets.has(p) && !found.has(p)) found.set(p, line);
        } else top.key = null;
      } else {
        valuePointer();
      }
      i = j + 1;
      continue;
    }
    if (ch === 123 /* { */ || ch === 91 /* [ */) {
      const p = valuePointer();
      stack.push({ array: ch === 91, pointer: p, index: 0, key: null, expectKey: ch === 123 });
      i++;
      continue;
    }
    if (ch === 125 /* } */ || ch === 93 /* ] */) {
      stack.pop();
      i++;
      continue;
    }
    if (ch === 44 /* , */) {
      if (top) {
        if (top.array) top.index++;
        else {
          top.key = null;
          top.expectKey = true;
        }
      }
      i++;
      continue;
    }
    // Number, true, false, null.
    valuePointer();
    i++;
    while (i < n) {
      const c = text.charCodeAt(i);
      if (c === 44 || c === 125 || c === 93 || c === 32 || c === 10 || c === 13 || c === 9) break;
      i++;
    }
  }
  return found;
}
