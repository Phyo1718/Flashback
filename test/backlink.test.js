import { test } from 'node:test';
import assert from 'node:assert/strict';
import { causingChangeKeys, summariseLedger, isIncident } from '../src/engine/backlink.js';
import { staleRunbook } from '../src/engine/checks.js';

test('backlink: picks cause links in either direction, ignores others, dedupes', () => {
  const links = [
    { key: 'PAY-40', relation: 'is caused by', type: 'Problem/Incident' },
    { key: 'PAY-40', relation: 'is caused by', type: 'Problem/Incident' },
    { key: 'PAY-7', relation: 'causes', type: 'Causes' },
    { key: 'PAY-9', relation: 'relates to', type: 'Relates' },
    { key: null, relation: 'is caused by' },
  ];
  assert.deepEqual(causingChangeKeys(links), ['PAY-40', 'PAY-7']);
});

test('backlink: summarises acks, fixes and the last release, oldest first', () => {
  const entries = [
    { kind: 'release', at: '2026-12-02T12:00:00Z', byName: 'Maya', verdict: 'ready' },
    { kind: 'ack', at: '2026-12-02T11:00:00Z', title: 'Runbook is out of date', level: 'should', reason: 'walked through it', byName: 'Maya' },
    { kind: 'fix', at: '2026-12-02T10:00:00Z', title: 'Owner not on change', detail: 'Added watcher', byName: 'Maya' },
  ];
  const s = summariseLedger('PAY-40', entries, 'Retry webhooks');
  assert.equal(s.firstCheckedAt, '2026-12-02T10:00:00Z');
  assert.equal(s.accepted.length, 1);
  assert.equal(s.accepted[0].reason, 'walked through it');
  assert.equal(s.fixed[0].detail, 'Added watcher');
  assert.deepEqual(s.release, { at: '2026-12-02T12:00:00Z', byName: 'Maya', verdict: 'ready' });
  assert.equal(summariseLedger('PAY-1', []), null);
});

test('stale runbook title does not repeat the word "Runbook"', () => {
  const ctx = {
    now: '2026-12-02T00:00:00Z',
    area: { name: 'checkout-api' },
    issue: { subtasks: [], description: '' },
    incidents: [{ occurredAt: '2026-11-01T00:00:00Z' }],
    pages: [{ id: '1', kind: 'runbook', title: 'Runbook: checkout-api', lastReviewedAt: '2026-01-01' }],
    config: { staleDays: 90 },
  };
  const f = [staleRunbook(ctx)].flat().filter(Boolean)[0];
  assert.ok(f, 'expected a stale runbook finding');
  assert.equal(f.title, 'Runbook "checkout-api" is out of date');
});

test('incident detection: label or issue type', () => {
  assert.equal(isIncident({ labels: ['incident'] }), true);
  assert.equal(isIncident({ labels: [], issueType: '[System] Incident' }), true);
  assert.equal(isIncident({ labels: ['area:x'], issueType: 'Task' }), false);
});
