import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTimeline, stateAt, stepFrom, daysWarned, snapshotOf, fitResult } from '../src/engine/flashback.js';

const d = (n) => new Date(Date.UTC(2026, 0, 1) + n * 864e5).toISOString();
const inc = (key, day, extra = {}) => ({ key, summary: `inc ${key}`, occurredAt: d(day), causedBy: [], serious: true, ...extra });
const ships = [
  { key: 'TIX-1', summary: 'first', releasedAt: d(10), verdict: 'ready', source: 'reconstructed', area: 'booking', areaIncidents: [inc('INC-2', 12, { causedBy: ['TIX-1'] }), inc('INC-5', 52)] },
  { key: 'TIX-4', summary: 'holds', releasedAt: d(50), verdict: 'blocked', source: 'reconstructed', area: 'booking', areaIncidents: [inc('INC-2', 12), inc('INC-5', 52, { causedBy: ['TIX-4'] })], snapshot: { verdict: 'blocked', findings: [], map: {} } },
  { key: 'TIX-9', summary: 'copy', releasedAt: d(60), verdict: 'ready', source: 'recorded', area: 'event-pages', areaIncidents: [] },
];
const replays = [
  { incident: { key: 'INC-2' }, change: { key: 'TIX-1' }, caught: false },
  { incident: { key: 'INC-5' }, change: { key: 'TIX-4' }, caught: true },
];

test('buildTimeline: ships and incidents in time order, causes linked both ways, incidents deduped', () => {
  const t = buildTimeline(ships, replays, { now: d(80) });
  assert.deepEqual(t.events.map((e) => e.key), ['TIX-1', 'INC-2', 'TIX-4', 'INC-5', 'TIX-9']);
  const inc5 = t.events.find((e) => e.key === 'INC-5');
  assert.equal(inc5.causedBy, 'TIX-4');
  assert.equal(inc5.caught, true);
  assert.equal(inc5.warnedAt, d(50));
  assert.equal(t.events.find((e) => e.key === 'INC-2').caught, false);
  assert.deepEqual(t.events.find((e) => e.key === 'TIX-4').caused, ['INC-5']);
  assert.ok(t.start < d(10));
  assert.equal(t.end, d(80));
});

test('buildTimeline: an incident with no shipped cause is context only (caught = null)', () => {
  const t = buildTimeline([{ ...ships[0], areaIncidents: [inc('INC-1', 5)] }], [], { now: d(20) });
  const e = t.events.find((x) => x.key === 'INC-1');
  assert.equal(e.caught, null);
  assert.equal(e.causedBy, null);
});

test('stateAt: last ship before t and a running catch count over caused incidents only', () => {
  const t = buildTimeline(ships, replays, { now: d(80) });
  assert.deepEqual(stateAt(t, d(0)), { ship: null, lastIncident: null, incidents: 0, caught: 0, causedTotal: 0, uncaused: [] });
  const mid = stateAt(t, d(51));
  assert.equal(mid.ship.key, 'TIX-4');
  assert.equal(mid.caught, 0);
  assert.equal(mid.causedTotal, 1);
  const end = stateAt(t, d(80));
  assert.equal(end.caught, 1);
  assert.equal(end.causedTotal, 2);
  assert.equal(end.lastIncident.key, 'INC-5');
});

test('stepFrom: next/previous event index, -1 at the ends', () => {
  const t = buildTimeline(ships, replays, { now: d(80) });
  assert.equal(stepFrom(t, d(0), 1), 0);
  assert.equal(stepFrom(t, d(10), 1), 1);
  assert.equal(stepFrom(t, d(50), -1), 1);
  assert.equal(stepFrom(t, d(80), 1), -1);
  assert.equal(stepFrom(t, d(0), -1), -1);
});

test('daysWarned: days from the flagged release to the incident', () => {
  const t = buildTimeline(ships, replays, { now: d(80) });
  assert.equal(daysWarned(t.events.find((e) => e.key === 'INC-5')), 2);
  assert.equal(daysWarned(t.events.find((e) => e.key === 'INC-2')), null);
});

test('snapshotOf: keeps only what the map and findings need, quotes as text', () => {
  const ctxAt = {
    area: { name: 'booking', lead: { accountId: 'a1', displayName: 'Maya', email: 'x' } },
    incidents: [{ key: 'INC-5', summary: 's', serious: true, occurredAt: d(1), description: 'long body' }],
    pages: [{ id: '9', title: 'Postmortem INC-5', url: '/p', kind: 'postmortem', body: '<p>…</p>' }],
  };
  const result = { verdict: 'care', findings: [{ id: 'f1', checkId: 'lessons-learned', level: 'should', title: 't', detail: 'd', quotes: ['Lock by order id.'], evidence: [{ type: 'incident', key: 'INC-5', label: 'x' }], fix: {} }] };
  const s = snapshotOf(ctxAt, result);
  assert.deepEqual(s.map.area, { name: 'booking', lead: { accountId: 'a1', displayName: 'Maya' } });
  assert.equal(s.map.incidents[0].description, undefined);
  assert.equal(s.map.pages[0].body, undefined);
  assert.deepEqual(s.findings[0].quotes, ['Lock by order id.']);
  assert.deepEqual(s.findings[0].evidence, [{ type: 'incident', key: 'INC-5' }]);
  assert.equal(s.findings[0].fix, undefined);
});

test('fitResult: drops the oldest snapshots first until the result fits', () => {
  const big = 'x'.repeat(4000);
  const events = [1, 2, 3].map((n) => ({ type: 'ship', key: `TIX-${n}`, snapshot: { pad: big } }));
  const r = fitResult({ timeline: { events } }, 9000);
  assert.deepEqual(r.timeline.events.map((e) => !!e.snapshot), [false, true, true]);
});

import { learnedFromFindings, familyTree } from '../src/engine/flashback.js';

test('learnedFromFindings: lessons win over "area broke", one entry per incident', () => {
  const l = learnedFromFindings([
    { checkId: 'area-broke-before', evidence: [{ type: 'incident', key: 'INC-2' }, { type: 'incident', key: 'INC-3' }] },
    { checkId: 'lessons-learned', instance: 'INC-2', quotes: ['Lock by order id.'], evidence: [{ type: 'incident', key: 'INC-2' }] },
    { checkId: 'no-rollback-plan', evidence: [] },
  ]);
  assert.deepEqual(l, [
    { incidentKey: 'INC-2', via: 'lesson', quote: 'Lock by order id.' },
    { incidentKey: 'INC-3', via: 'area', quote: null },
  ]);
  assert.deepEqual(learnedFromFindings(), []);
});

test('familyTree: cause → incident → lesson → later changes, chained, with open changes', () => {
  // TIX-1 caused INC-2; its lesson flagged TIX-4, which then caused INC-5; INC-5's lesson flags open TIX-40
  const s = ships.map((x) => (x.key === 'TIX-4' ? { ...x, learnedFrom: [{ incidentKey: 'INC-2', via: 'lesson', quote: 'Load-test holds.' }] } : x));
  const t = buildTimeline(s, replays, { now: d(80) });
  const tree = familyTree(t, [
    { key: 'TIX-40', summary: 'hero', verdict: 'blocked', learnedFrom: [{ incidentKey: 'INC-5', via: 'lesson', quote: 'Lock by order id.' }] },
    { key: 'TIX-41', summary: 'other', verdict: 'ready', learnedFrom: [] },
  ]);
  assert.deepEqual(tree.families.map((f) => f.incident.key), ['INC-2', 'INC-5']);
  const [first, second] = tree.families;
  assert.equal(first.cause.key, 'TIX-1');
  assert.equal(first.lesson.text, 'Load-test holds.');
  assert.deepEqual(first.learners.map((l) => [l.key, l.open, l.continuesTo]), [['TIX-4', false, 'INC-5']]);
  assert.deepEqual(second.learners.map((l) => [l.key, l.open, l.verdict]), [['TIX-40', true, 'blocked']]);
  assert.equal(tree.loops, 2);
  assert.equal(tree.openFlagged, 1);
});

test('familyTree: a change released before the incident never counts as learning from it; lone incidents drop out', () => {
  const s = ships.map((x) => (x.key === 'TIX-1' ? { ...x, learnedFrom: [{ incidentKey: 'INC-5', via: 'area', quote: null }] } : x));
  const tree = familyTree(buildTimeline(s, [], { now: d(80) }), []);
  assert.equal(tree.families.find((f) => f.incident.key === 'INC-5')?.learners.length ?? 0, 0);
  assert.equal(familyTree({ events: [] }).families.length, 0);
  assert.equal(familyTree(null).loops, 0);
});
