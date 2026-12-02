import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weekStart, lastRelease, buildTrend } from '../src/engine/trend.js';

const NOW = '2026-12-02T12:00:00.000Z'; // a Wednesday; its week starts Mon 2026-11-30

test('weekStart: Monday 00:00 UTC, Sunday belongs to the week before', () => {
  assert.equal(weekStart('2026-11-30T00:00:00.000Z'), '2026-11-30'); // Monday
  assert.equal(weekStart('2026-12-06T23:59:59.000Z'), '2026-11-30'); // Sunday
  assert.equal(weekStart('2026-11-29T23:59:59.000Z'), '2026-11-23'); // previous Sunday
  assert.equal(weekStart('2027-01-01T10:00:00.000Z'), '2026-12-28'); // across a year boundary
});

test('lastRelease: latest trustworthy release entry; tampered ones are ignored', () => {
  const entries = [
    { kind: 'release', verdict: 'ready', at: '2026-11-01T00:00:00Z', integrity: 'ok' },
    { kind: 'ack', at: '2026-11-03T00:00:00Z' },
    { kind: 'release', verdict: 'care', at: '2026-11-05T00:00:00Z', integrity: 'ok' },
    { kind: 'release', verdict: 'ready', at: '2026-11-06T00:00:00Z', integrity: 'tampered' },
  ];
  assert.equal(lastRelease(entries).verdict, 'care');
  assert.equal(lastRelease([]), null);
});

test('buildTrend counts verdicts per week and keeps empty weeks', () => {
  const t = buildTrend(
    [
      { key: 'PAY-1', releasedAt: '2026-11-10T09:00:00Z', verdict: 'care', source: 'reconstructed' },
      { key: 'PAY-2', releasedAt: '2026-11-12T09:00:00Z', verdict: 'ready', source: 'reconstructed' },
      { key: 'PAY-3', releasedAt: '2026-12-01T09:00:00Z', verdict: 'blocked', source: 'recorded' },
    ],
    [],
    { now: NOW },
  );
  assert.deepEqual(t.weeks.map((w) => w.week), ['2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30']);
  assert.deepEqual(t.weeks.map((w) => [w.ready, w.care, w.blocked]), [[1, 1, 0], [0, 0, 0], [0, 0, 0], [0, 0, 1]]);
  assert.deepEqual(t.weeks[0].ships.map((s) => s.key), ['PAY-1', 'PAY-2']); // in ship order
});

test('a recorded verdict beats a reconstruction of the same change', () => {
  const t = buildTrend(
    [
      { key: 'PAY-9', releasedAt: '2026-11-30T09:00:00Z', verdict: 'care', source: 'recorded' },
      { key: 'PAY-9', releasedAt: '2026-11-30T08:00:00Z', verdict: 'ready', source: 'reconstructed' },
    ],
    [],
    { now: NOW },
  );
  assert.equal(t.summary.ships, 1);
  assert.deepEqual(t.weeks.at(-1).ships, [{ key: 'PAY-9', summary: null, verdict: 'care', source: 'recorded' }]);
});

test('incident dots land in their week and know whether the causing change shipped flagged', () => {
  const t = buildTrend(
    [
      { key: 'PAY-1', releasedAt: '2026-11-02T09:00:00Z', verdict: 'care', source: 'reconstructed' },
      { key: 'PAY-2', releasedAt: '2026-11-03T09:00:00Z', verdict: 'ready', source: 'reconstructed' },
    ],
    [
      { key: 'OPS-1', occurredAt: '2026-11-04T09:00:00Z', changeKey: 'PAY-1' },
      { key: 'OPS-2', occurredAt: '2026-11-18T09:00:00Z', changeKey: 'PAY-2' },
      { key: 'OPS-3', occurredAt: '2026-11-19T09:00:00Z', changeKey: 'PAY-77' }, // cause not among the ships shown
    ],
    { now: NOW },
  );
  const dots = Object.fromEntries(t.weeks.flatMap((w) => w.incidents.map((i) => [i.key, { week: w.week, after: i.afterFlagged }])));
  assert.deepEqual(dots, { 'OPS-1': { week: '2026-11-02', after: true }, 'OPS-2': { week: '2026-11-16', after: false }, 'OPS-3': { week: '2026-11-16', after: null } });
  assert.equal(t.summary.afterFlagged, 1);
  assert.equal(t.summary.incidentsKnownCause, 2);
  assert.match(t.text, /1 of 2 shipped changes was flagged/);
  assert.match(t.text, /1 of 2 incidents followed a flagged ship/);
  assert.match(t.text, /2 of the verdicts are reconstructed/);
});

test('the window is capped at maxWeeks; older points are left out of counts', () => {
  const t = buildTrend(
    [
      { key: 'OLD', releasedAt: '2025-01-06T09:00:00Z', verdict: 'care', source: 'reconstructed' },
      { key: 'NEW', releasedAt: '2026-11-30T09:00:00Z', verdict: 'ready', source: 'recorded' },
    ],
    [],
    { now: NOW, maxWeeks: 8 },
  );
  assert.equal(t.weeks.length, 8);
  assert.equal(t.weeks[0].week, '2026-10-12');
  assert.equal(t.summary.ships, 1);
  assert.doesNotMatch(t.text, /reconstructed/);
});

test('nothing shipped: empty trend with an honest sentence; bad rows are skipped', () => {
  const t = buildTrend([{ key: 'PAY-1', verdict: 'ready' }, null], [], { now: NOW });
  assert.deepEqual(t.weeks, []);
  assert.match(t.text, /Nothing has shipped yet/);
});
