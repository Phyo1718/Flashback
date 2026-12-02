import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AREAS, COMPONENTS, CAUSING_CHANGES, INCIDENTS, HISTORY, DEMO_CHANGES, BLOCKER, ACCEPTED_RISKS, runbooks } from '../src/seed/scenario.js';
import { NOT_STALE_JQL, DEMO_LABELS, LESSONS_LABELS } from '../src/engine/labels.js';

test('scenario: every reference points at something that exists', () => {
  const changeIds = new Set([...CAUSING_CHANGES.map((c) => c.id), ...HISTORY.map((_, i) => `h${i}`)]);
  for (const i of INCIDENTS) if (i.causedBy) assert.ok(changeIds.has(i.causedBy), `${i.id} → ${i.causedBy}`);
  for (const r of ACCEPTED_RISKS) assert.ok(changeIds.has(r.change), r.change);
  const areas = [...CAUSING_CHANGES, ...INCIDENTS, ...DEMO_CHANGES, BLOCKER, ...runbooks()].map((x) => x.area).concat(HISTORY.map(([a]) => a));
  for (const a of areas) assert.ok(COMPONENTS.includes(a), a);
  assert.deepEqual(COMPONENTS, Object.values(AREAS));
});

test('scenario: replay story holds (5 caused incidents, the first in booking has no precedent)', () => {
  const caused = INCIDENTS.filter((i) => i.causedBy);
  assert.equal(caused.length, 5);
  const firstCore = INCIDENTS.filter((i) => i.area === AREAS.core).sort((a, b) => b.daysAgo - a.daysAgo)[0];
  assert.equal(firstCore.id, 'i-latency');
  assert.equal(DEMO_CHANGES.filter((c) => c.hero).length, 1);
  assert.equal(DEMO_CHANGES.find((c) => c.hero).area, AREAS.core);
});

test('labels: filters and reset match both the current and the legacy (pre-rename) labels', () => {
  assert.match(NOT_STALE_JQL, /"flashback-stale"/);
  assert.match(NOT_STALE_JQL, /"precedent-stale"/);
  assert.deepEqual(DEMO_LABELS, ['flashback-demo', 'precedent-demo']);
  assert.deepEqual(LESSONS_LABELS, ['flashback-lessons', 'precedent-lessons']);
});
