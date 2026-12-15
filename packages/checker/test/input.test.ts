// Stage 1 and 2 explanations, the JSON scanner, unknown hashes and line numbers.
import { describe, expect, it } from 'vitest';
import { checkBom, exactNumber, scanJson } from '../src/index.js';
import { BASE } from './examples/frames.js';

const NOW = new Date('2026-12-11T12:00:00Z');
const first = async (text: string) => (await checkBom(text, { now: NOW })).diagnostics[0]!;

describe('JSON syntax errors', () => {
  const cases: [string, string, number, number, RegExp][] = [
    ['trailing comma', '{\n  "a": [1, 2,]\n}', 2, 14, /comma before a closing/],
    ['missing comma between properties', '{\n  "a": 1\n  "b": 2\n}', 3, 3, /comma is missing before this property/],
    ['missing comma in a list', '{ "a": [1 2] }', 1, 11, /comma is missing before this value/],
    ['comment', '{ "a": 1 // note\n}', 1, 10, /comments/],
    ['single quotes', "{ 'a': 1 }", 1, 3, /double quotes/],
    ['unquoted name', '{ a: 1 }', 1, 3, /needs double quotes: "a"/],
    ['NaN', '{ "a": NaN }', 1, 8, /NaN is not a JSON value/],
    ['Python True', '{ "a": True }', 1, 8, /write true in lower case/],
    ['leading zero', '{ "a": 012 }', 1, 8, /Invalid number 012/],
    ['missing colon', '{ "a" 1 }', 1, 7, /colon/],
    ['unclosed string', '{ "a": "abc }', 1, 8, /never closed/],
    ['line break in a string', '{ "a": "x\ny" }', 1, 10, /line break inside a string/],
    ['text after the end', '{ "a": 1 } x', 1, 12, /more text after the end/],
    ['cut off', '{\n  "a": [1,\n', 2, 11, /ends before the JSON is complete/],
  ];
  for (const [name, text, line, column, msg] of cases) {
    it(name, async () => {
      expect(() => JSON.parse(text)).toThrow();
      const d = await first(text);
      expect(d.code).toBe('json-parse');
      expect(d.message).toMatch(msg);
      expect([d.line, d.column]).toEqual([line, column]);
      expect(d.excerpt).toBeDefined();
    });
  }

  it('agrees with JSON.parse on valid documents', () => {
    for (const t of ['{}', '[]', '{"a":[1,-2.5e3,true,false,null,"x\\u00e9\\n"]}', JSON.stringify(BASE, null, 2), ' 1 ', '"s"']) {
      expect(scanJson(t).error).toBeUndefined();
    }
  });

  it('handles deep nesting without overflowing', () => {
    const deep = '['.repeat(100000) + ']'.repeat(100000);
    expect(scanJson(deep).error).toBeUndefined();
  });
});

describe('files that are not JSON', () => {
  it('recognises empty files, XML, UTF-16 and binary files', async () => {
    expect((await first('')).code).toBe('empty-file');
    expect((await first('  \n')).code).toBe('empty-file');
    expect((await first('<?xml version="1.0"?><bom xmlns="http://cyclonedx.org/schema/bom/1.7"/>')).message).toMatch(/CycloneDX XML/);
    expect((await first('<!doctype html><html></html>')).message).toMatch(/XML or HTML/);
    const utf16 = new TextDecoder('utf-8').decode(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('{"bomFormat":"CycloneDX"}', 'utf16le')]));
    expect((await first(utf16)).code).toBe('utf-16');
    expect((await first(new TextDecoder().decode(Buffer.from('%PDF-1.7\n%âãÏÓ')))).message).toMatch(/PDF/);
    expect((await first(new TextDecoder().decode(Buffer.from('504b0304140000000800', 'hex')))).message).toMatch(/ZIP/);
  });

  it('explains SPDX and wrong specVersion values', async () => {
    expect((await first('{"spdxVersion":"SPDX-2.3","SPDXID":"SPDXRef-DOCUMENT"}')).code).toBe('spdx');
    const b = (sv: unknown) => JSON.stringify({ ...BASE, specVersion: sv });
    expect((await checkBom(b(1.7))).diagnostics.find((d) => d.code === 'spec-version')!.hint).toMatch(/in quotes/);
    expect((await checkBom(b('1.6'))).diagnostics.find((d) => d.code === 'spec-version')!.hint).toMatch(/Regenerate/);
  });
});

describe('rewriting before signing', () => {
  it('finds keys written twice and numbers that would be rounded', () => {
    const s = scanJson('{\n  "version": 7,\n  "version": 1,\n  "big": 12345678901234567890,\n  "ok": 1.50,\n  "e": 1e3\n}');
    expect(s.duplicateKeys.map((d) => [d.key, d.firstLine, d.line])).toEqual([['version', 2, 3]]);
    expect(s.inexactNumbers.map((d) => d.lexeme)).toEqual(['12345678901234567890']);
  });

  it('only flags numbers whose value would change', () => {
    for (const ok of ['0', '-0', '1.0', '0.1', '1e21', '1E-7', '123456789012345', '9007199254740991']) expect(exactNumber(ok)).toBe(true);
    for (const bad of ['12345678901234567890', '0.12345678901234567891', '1e400']) expect(exactNumber(bad)).toBe(false);
  });
});

describe('unknown hashes and line numbers', () => {
  it('counts an empty hashes list as declared unknown (compliance, not completeness)', async () => {
    const b = JSON.parse(JSON.stringify(BASE));
    b.components[0].hashes = [];
    const r = await checkBom(JSON.stringify(b), { now: NOW });
    const c = r.components.find((x) => x.name === 'FreeRTOS-Kernel')!;
    expect(c.fields.hashValue.state).toBe('declared-unknown');
    expect(c.fields.hashAlgorithm.state).toBe('declared-unknown');
    const hv = r.elements.find((e) => e.id === 'hashValue')!;
    expect(hv.pass).toBe(hv.total);
    expect(hv.asserted).toBe(hv.total - 1);
  });

  it('takes line numbers from the original text when asked', async () => {
    const compact = JSON.stringify(BASE);
    const pretty = JSON.stringify(BASE, null, 2);
    const r = await checkBom(compact, { now: NOW, linesFrom: pretty });
    const lib = r.components.find((x) => x.name === 'mbedtls')!;
    const own = await checkBom(pretty, { now: NOW });
    expect(lib.line).toBe(own.components.find((x) => x.name === 'mbedtls')!.line);
    expect(lib.line).toBeGreaterThan(1);
  });
});

describe('declared withheld', () => {
  it('reads WITHHELD as an explicit statement, separate from unknown', async () => {
    const b = JSON.parse(JSON.stringify(BASE));
    const lib = b.components.find((c: any) => c.name === 'mbedtls');
    lib.version = 'withheld';
    lib.licenses = [{ license: { name: 'WITHHELD' } }];
    lib.purl = 'WITHHELD';
    const r = await checkBom(JSON.stringify(b), { now: NOW });
    const c = r.components.find((x) => x.name === 'mbedtls')!;
    expect(c.fields.version.state).toBe('declared-withheld');
    expect(c.fields.version.form).toBe('sentinel:WITHHELD');
    expect(c.fields.version.messages![0]).toMatch(/declared withheld/);
    expect(c.fields.license.state).toBe('declared-withheld');
    expect(c.fields.identifiers.state).toBe('declared-withheld');
    const v = r.elements.find((e) => e.id === 'version')!;
    expect(v.pass).toBe(v.total); // counts for compliance
    expect(v.asserted).toBe(v.total - 1); // but not for completeness
    expect(v.states['declared-withheld']).toBe(1);
  });

  it('prefers a given value over a withheld one, and a withheld one over nothing', async () => {
    const b = JSON.parse(JSON.stringify(BASE));
    const lib = b.components.find((c: any) => c.name === 'mbedtls');
    lib.licenses = [{ license: { name: 'WITHHELD' } }, { license: { id: 'Apache-2.0' } }];
    const r = await checkBom(JSON.stringify(b), { now: NOW });
    expect(r.components.find((x) => x.name === 'mbedtls')!.fields.license.state).toBe('asserted');
  });
});

describe('generation context written in the wrong form', () => {
  const withLifecycles = (lifecycles: unknown) => {
    const b = structuredClone(BASE) as Record<string, any>;
    b.metadata.lifecycles = lifecycles;
    return JSON.stringify(b, null, 2);
  };
  it('explains that NOASSERTION goes in "name", not in "phase"', async () => {
    const r = await checkBom(withLifecycles([{ phase: 'NOASSERTION' }]), { now: NOW });
    expect(r.stoppedAt).toBe('standard');
    const d = r.diagnostics.find((x) => x.code === 'lifecycle')!;
    expect(d.message).toMatch(/phase is "NOASSERTION", which is not a CycloneDX phase/);
    expect(d.hint).toMatch(/write "name" instead of "phase": \{ "name": "NOASSERTION" \}/);
    expect(d.line).toBeGreaterThan(0);
  });
  it('explains that an entry has either "phase" or "name"', async () => {
    const r = await checkBom(withLifecycles([{ phase: 'build', name: 'NOASSERTION' }]), { now: NOW });
    expect(r.diagnostics.find((x) => x.code === 'lifecycle')!.message).toMatch(/has both "phase" and "name"/);
  });
  it('accepts { "name": "NOASSERTION" } as declared unknown', async () => {
    const r = await checkBom(withLifecycles([{ name: 'NOASSERTION' }]), { now: NOW });
    expect(r.stoppedAt).toBeUndefined();
    expect(r.document!.generationContext.state).toBe('declared-unknown');
  });
});

describe('lifecycle explanations keep the author\'s meaning (r8)', () => {
  const hintFor = async (lifecycles: unknown) => {
    const b = structuredClone(BASE) as Record<string, any>;
    b.metadata.lifecycles = lifecycles;
    const r = await checkBom(JSON.stringify(b, null, 2), { now: NOW });
    expect(r.stoppedAt).toBe('standard');
    return r.diagnostics.find((x) => x.code === 'lifecycle')!;
  };
  it('suggests WITHHELD for "phase": "WITHHELD", not NOASSERTION', async () => {
    const d = await hintFor([{ phase: 'WITHHELD' }]);
    expect(d.hint).toContain('{ "name": "WITHHELD" }');
    expect(d.hint).not.toContain('NOASSERTION');
  });
  it('suggests NOASSERTION for UNKNOWN', async () => {
    expect((await hintFor([{ phase: 'unknown' }])).hint).toContain('{ "name": "NOASSERTION" }');
  });
  it('keeps a custom phase name', async () => {
    const d = await hintFor([{ phase: 'before build' }]);
    expect(d.hint).toContain('{ "name": "before build" }');
    expect(d.hint).not.toContain('NOASSERTION');
  });
  it('points to the exact spelling of a CycloneDX phase', async () => {
    expect((await hintFor([{ phase: 'Post Build' }])).hint).toContain('{ "phase": "post-build" }');
  });
  it('offers both values when an entry has phase and name', async () => {
    const d = await hintFor([{ phase: 'build', name: 'before release' }]);
    expect(d.hint).toContain('{ "phase": "build" }');
    expect(d.hint).toContain('{ "name": "before release" }');
  });
  it('explains a description next to a phase', async () => {
    const d = await hintFor([{ phase: 'build', description: 'compiled on the Pi' }]);
    expect(d.message).toMatch(/"description" next to "phase"/);
    expect(d.hint).toMatch(/allowed only in an entry with "name"/);
  });
  it('accepts a custom phase with a description', async () => {
    const b = structuredClone(BASE) as Record<string, any>;
    b.metadata.lifecycles = [{ name: 'before build', description: 'from the requirements' }];
    const r = await checkBom(JSON.stringify(b, null, 2), { now: NOW });
    expect(r.stoppedAt).toBeUndefined();
    expect(r.document!.generationContext.state).toBe('asserted');
  });
});

describe('line numbers with LF, CRLF and CR line endings (r8)', () => {
  const text = () => {
    const b = structuredClone(BASE) as Record<string, any>;
    b.metadata.lifecycles = [{ phase: 'build' }, { phase: 'NOASSERTION' }];
    return JSON.stringify(b, null, 2);
  };
  const lf = text();
  const expected = lf.split('\n').findIndex((l) => l.includes('"NOASSERTION"')) + 1;
  for (const [name, eol] of [['LF', '\n'], ['CRLF', '\r\n'], ['CR', '\r']] as const) {
    it(`gives the same line with ${name}`, async () => {
      const r = await checkBom(lf.replace(/\n/g, eol), { now: NOW });
      expect(r.diagnostics.find((x) => x.code === 'lifecycle')!.line).toBe(expected);
      expect(r.schema.errors.find((e) => e.path.endsWith('.phase'))!.line).toBe(expected);
    });
  }
  it('gives the right line and column for a JSON error with CR line endings', async () => {
    const r = await checkBom('{\r  "a": [1, 2,]\r}', { now: NOW });
    expect(r.diagnostics[0]!.line).toBe(2);
    expect(r.diagnostics[0]!.column).toBe(14);
    expect(r.diagnostics[0]!.excerpt).toBe('  "a": [1, 2,]');
  });
});

describe('r8 rule changes', () => {
  it('stops at stage 2 on two dependencies entries for the same bom-ref, whatever their order', async () => {
    for (const first of [true, false]) {
      const b = structuredClone(BASE) as Record<string, any>;
      const extra = { ref: b.dependencies[0].ref, dependsOn: [] };
      if (first) b.dependencies.unshift(extra); else b.dependencies.push(extra);
      const r = await checkBom(JSON.stringify(b, null, 2), { now: NOW });
      expect(r.stoppedAt).toBe('standard');
      const d = r.diagnostics.find((x) => x.code === 'dependency-duplicate-entry')!;
      expect(d.severity).toBe('error');
      expect(d.hint).toMatch(/Merge the two/);
      expect(d.line).toBeGreaterThan(0);
    }
  });
  it('reads NOASSERTION and WITHHELD in a SWID tagId like in a purl', async () => {
    for (const [word, state] of [['NOASSERTION', 'declared-unknown'], ['withheld', 'declared-withheld']] as const) {
      const b = structuredClone(BASE) as Record<string, any>;
      const lib = b.components.find((c: any) => c.name === 'mbedtls');
      delete lib.purl;
      lib.swid = { tagId: word, name: 'mbedtls' };
      const r = await checkBom(JSON.stringify(b), { now: NOW });
      expect(r.components.find((x) => x.name === 'mbedtls')!.fields.identifiers.state).toBe(state);
    }
  });
  it('a real SWID tagId still counts as an identifier', async () => {
    const b = structuredClone(BASE) as Record<string, any>;
    const lib = b.components.find((c: any) => c.name === 'mbedtls');
    delete lib.purl;
    lib.swid = { tagId: 'arm.com-mbedtls-3.6.2', name: 'mbedtls' };
    const r = await checkBom(JSON.stringify(b), { now: NOW });
    expect(r.components.find((x) => x.name === 'mbedtls')!.fields.identifiers.state).toBe('asserted');
  });
  it('the licence advice no longer proposes "id": "NOASSERTION", which the schema rejects', async () => {
    const { GUIDE } = await import('../src/guide.js');
    expect(GUIDE.license.unknown).not.toMatch(/licence id, name/);
    const b = structuredClone(BASE) as Record<string, any>;
    b.components.find((c: any) => c.name === 'mbedtls').licenses = [{ license: { id: 'NOASSERTION' } }];
    expect((await checkBom(JSON.stringify(b), { now: NOW })).stoppedAt).toBe('standard');
    b.components.find((c: any) => c.name === 'mbedtls').licenses = [{ license: { name: 'NOASSERTION' } }];
    expect((await checkBom(JSON.stringify(b), { now: NOW })).components.find((x) => x.name === 'mbedtls')!.fields.license.state).toBe('declared-unknown');
  });
});

describe('the pre-signing scan scales to large files', () => {
  // A 10 MB BOM with 12,000 components took minutes in r8 (line numbers were recomputed from the
  // start of the file for every property name); it must take well under a second or two.
  const component = (i: number) => `    { "type": "library", "bom-ref": "lib-${i}", "name": "lib-${i}", "version": "1.${i % 50}.${i % 7}", "purl": "pkg:pypi/lib-${i}@1.0" }`;
  const big = `{\n  "bomFormat": "CycloneDX",\n  "components": [\n${Array.from({ length: 60000 }, (_, i) => component(i)).join(',\n')}\n  ]\n}\n`;
  it('scans a ~7 MB file quickly and still finds duplicates with the right lines', () => {
    const withDup = big.replace('"name": "lib-59990",', '"name": "lib-59990", "name": "again",');
    const t0 = performance.now();
    const r = scanJson(withDup);
    const ms = performance.now() - t0;
    expect(big.length).toBeGreaterThan(6_000_000);
    expect(ms).toBeLessThan(3000);
    expect(r.error).toBeUndefined();
    expect(r.duplicateKeys).toHaveLength(1);
    const line = withDup.slice(0, withDup.indexOf('"name": "again"')).split('\n').length;
    expect(r.duplicateKeys[0]!.line).toBe(line);
    expect(r.duplicateKeys[0]!.firstLine).toBe(line);
    expect(r.duplicateKeys[0]!.message).toBe(`"name" appears twice in the same object (lines ${line} and ${line}); only the last one is kept.`);
  });
  it('gives the same lines with CRLF and CR line endings', () => {
    const small = '{\n  "a": 1,\n  "b": 2,\n  "a": 3\n}\n';
    for (const eol of ['\r\n', '\r']) {
      const r = scanJson(small.replace(/\n/g, eol));
      expect(r.duplicateKeys.map((d) => [d.line, d.column, d.firstLine])).toEqual([[4, 3, 2]]);
    }
  });
});
