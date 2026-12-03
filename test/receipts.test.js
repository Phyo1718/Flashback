import { test } from 'node:test';
import assert from 'node:assert/strict';
import { receiptStamp, receipts, initials } from '../ui/src/receipts.js';

const NOW = '2026-12-03T00:00:00.000Z';
const ack = (outcome) => ({ kind: 'ack', issueKey: 'TIX-5', title: 'e-tickets broke', byName: 'Maya', at: '2026-11-10T00:00:00Z', outcome });

test('stamp: caused incident beats a same-area one', () => {
  const s = receiptStamp(ack({ releasedAt: '2026-11-14T00:00:00Z', followedBy: [{ key: 'INC-1', daysAfter: 1, causedByThisChange: false }, { key: 'INC-2', daysAfter: 4, causedByThisChange: true }] }), NOW);
  assert.equal(s.kind, 'bit');
  assert.equal(s.incident.key, 'INC-2');
  assert.match(s.detail, /4 days after release/);
});

test('stamp: same-area incident only → nearby, never "caused"', () => {
  const s = receiptStamp(ack({ releasedAt: '2026-10-01T00:00:00Z', followedBy: [{ key: 'INC-7', daysAfter: 24, causedByThisChange: false }] }), NOW);
  assert.equal(s.kind, 'nearby');
  assert.doesNotMatch(s.detail, /caused by this/);
});

test('stamp: quiet for 30 days → held; less → watching with progress; unreleased → pending', () => {
  assert.equal(receiptStamp(ack({ releasedAt: '2026-10-01T00:00:00Z', followedBy: [] }), NOW).kind, 'held');
  const w = receiptStamp(ack({ releasedAt: '2026-11-23T00:00:00Z', followedBy: [] }), NOW);
  assert.equal(w.kind, 'watching');
  assert.equal(w.progress, 10 / 30);
  assert.equal(receiptStamp(ack(undefined), NOW).kind, 'pending');
});

test('receipts: only acks, with a tally', () => {
  const r = receipts([ack({ releasedAt: '2026-10-01T00:00:00Z', followedBy: [] }), { kind: 'fix', title: 'x' }, ack(undefined)], NOW);
  assert.equal(r.list.length, 2);
  assert.equal(r.tally, '2 risks accepted · 1 held up');
});

test('initials', () => {
  assert.equal(initials('Phyo Wai Lin'), 'PL');
  assert.equal(initials('Maya'), 'MA');
  assert.equal(initials(''), '?');
});

test('receipts: worst outcome first, then newest', () => {
  const held = { ...ack({ releasedAt: '2026-10-01T00:00:00Z', followedBy: [] }), at: '2026-11-20T00:00:00Z' };
  const bit = ack({ releasedAt: '2026-11-14T00:00:00Z', followedBy: [{ key: 'INC-2', daysAfter: 4, causedByThisChange: true }] });
  assert.deepEqual(receipts([held, bit], NOW).list.map((r) => r.stamp.kind), ['bit', 'held']);
});
