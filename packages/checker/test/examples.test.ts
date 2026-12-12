import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkBom } from '../src/index.js';
import { EXAMPLES_NOW, compare, frames, materialise } from './examples/frames.js';

// The example files committed in /examples must be exactly what the frames generate
// (regenerate them with: npm -w packages/checker run examples -- ../../examples).
const repoFile = (path: string) => readFileSync(new URL(`../../../examples/${path}`, import.meta.url));

describe('example suite (category partition)', () => {
  for (const fr of frames) {
    it(`${fr.id} ${fr.category}: ${fr.choice}`, async () => {
      const { path, content } = materialise(fr);
      const committed = repoFile(path);
      expect(Buffer.compare(committed, Buffer.isBuffer(content) ? content : Buffer.from(content)), `examples/${path} is out of date`).toBe(0);
      expect(compare(fr, (await checkBom(committed.toString('utf8'), { now: EXAMPLES_NOW })))).toEqual([]);
    });
  }
});
