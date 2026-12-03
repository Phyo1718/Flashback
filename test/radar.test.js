import { test } from 'node:test';
import assert from 'node:assert/strict';
import { byRisk, changeRow, ledgerForProject } from '../src/engine/radar.js';

test('radar: changes sort blocked → care → ready, then by open must-fix', () => {
  const rows = [
    { key: 'PAY-3', verdict: 'ready', mustCount: 0, openCount: 0 },
    { key: 'PAY-10', verdict: 'care', mustCount: 0, openCount: 1 },
    { key: 'PAY-2', verdict: 'blocked', mustCount: 1, openCount: 3 },
    { key: 'PAY-9', verdict: 'blocked', mustCount: 2, openCount: 2 },
    { key: 'PAY-4', verdict: 'care', mustCount: 0, openCount: 1 },
  ];
  assert.deepEqual(byRisk(rows).map((r) => r.key), ['PAY-9', 'PAY-2', 'PAY-4', 'PAY-10', 'PAY-3']);
});

test('radar: change row picks the top open finding, must first; accepted ones are counted, not shown', () => {
  const row = changeRow({
    issueKey: 'PAY-1',
    issue: { summary: 'x', status: 'In Progress' },
    verdict: 'blocked',
    findings: [
      { title: 'review me', level: 'should' },
      { title: 'fix me', level: 'must' },
      { title: 'accepted', level: 'should', acknowledged: { byName: 'A' } },
    ],
  });
  assert.equal(row.top.title, 'fix me');
  assert.deepEqual([row.mustCount, row.openCount, row.acceptedCount], [1, 2, 1]);
});

test('radar: ledger is scoped to the project (PAY never matches PAYX)', () => {
  const entries = [{ issueKey: 'PAY-1' }, { issueKey: 'PAYX-1' }, { issueKey: 'OPS-1' }, {}];
  assert.deepEqual(ledgerForProject(entries, 'PAY'), [{ issueKey: 'PAY-1' }]);
});

test('radar: change row says which past incidents flagged it (family tree)', () => {
  const row = changeRow({
    issueKey: 'TIX-40',
    verdict: 'blocked',
    findings: [{ checkId: 'lessons-learned', instance: 'INC-12', level: 'should', quotes: ['Lock by order id.'], evidence: [{ type: 'incident', key: 'INC-12' }] }],
  });
  assert.deepEqual(row.learnedFrom, [{ incidentKey: 'INC-12', via: 'lesson', quote: 'Lock by order id.' }]);
  assert.deepEqual(changeRow({ issueKey: 'TIX-1', verdict: 'ready' }).learnedFrom, []);
});
