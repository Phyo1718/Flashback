import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendEntry, ledgerEntries } from '../src/engine/ledger.js';

test('ledger append keeps order, sets lastAt, and stays under the 32 KB property limit', () => {
  let doc = null;
  const big = 'x'.repeat(2000);
  for (let i = 0; i < 40; i++) doc = appendEntry(doc, { kind: 'ack', at: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString(), reason: big });
  assert.ok(Buffer.byteLength(JSON.stringify(doc)) < 32768);
  assert.equal(doc.lastAt, doc.entries.at(-1).at);
  assert.equal(doc.lastTs, Date.parse(doc.lastAt));
  assert.equal(doc.dropped + doc.entries.length, 40);
  assert.ok(doc.entries.length < 40);
});

test('ledgerEntries tags the issue and sorts newest first', () => {
  const doc = appendEntry(appendEntry(null, { kind: 'fix', at: '2026-12-01T00:00:00Z' }), { kind: 'ack', at: '2026-12-02T00:00:00Z' });
  const e = ledgerEntries('PAY-4', doc);
  assert.deepEqual(e.map((x) => [x.issueKey, x.kind]), [['PAY-4', 'ack'], ['PAY-4', 'fix']]);
  assert.deepEqual(ledgerEntries('PAY-4', null), []);
});
