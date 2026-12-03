import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

// The engine and the seed scenario also run in the browser (judge sandbox, ui/sandbox). Node-only globals there pass
// every Node test and then break the page: Buffer in the ledger cap once failed every second fix in the sandbox.
const files = [...readdirSync('src/engine').map((f) => `src/engine/${f}`), 'src/seed/scenario.js', ...readdirSync('ui/sandbox').filter((f) => f.endsWith('.js')).map((f) => `ui/sandbox/${f}`)];
const NODE_ONLY = /\b(Buffer|process\.|require\(|__dirname|__filename)\b|from ['"]node:/;

test('browser-safe: engine, scenario and sandbox use no Node-only APIs', () => {
  const hits = files.filter((f) => f.endsWith('.js')).flatMap((f) =>
    readFileSync(f, 'utf8')
      .split('\n')
      .map((line, i) => ({ f, i: i + 1, line }))
      .filter(({ line }) => !line.trim().startsWith('//') && NODE_ONLY.test(line)),
  );
  assert.deepEqual(hits.map(({ f, i, line }) => `${f}:${i} ${line.trim()}`), []);
});
