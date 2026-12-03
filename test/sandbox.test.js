import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, createResolvers } from '../ui/sandbox/world.js';

// The judge sandbox runs the real engine on the seed scenario in memory. These pin it to what the live demo site shows.
const fresh = () => createResolvers(createWorld(Date.parse('2026-12-03T10:00:00Z')));
const ids = (r) => r.findings.map((f) => `${f.id}/${f.level}`);

test('sandbox: hero TIX-61 is blocked with 1 must-fix + 4 to review, signed acks verify', () => {
  const r = fresh();
  const c = r.getCheck({ issueKey: 'TIX-61' });
  assert.equal(c.verdict, 'blocked');
  assert.deepEqual(ids(c), ['owner-not-involved/must', 'lessons-learned:INC-19/should', 'lessons-learned:INC-17/should', 'area-broke-before/should', 'stale-runbook/should']);
  assert.equal(c.integrity.status, 'ok');
  assert.equal(c._ctx, undefined); // internal context never reaches the UI
});

test('sandbox: replay and scorecard match the live demo (4 of 5 warned, 4 of 10 flags)', () => {
  const rp = fresh().radarReplay();
  assert.deepEqual([rp.caught, rp.total], [4, 5]);
  assert.deepEqual(rp.evaluation.recall, { caught: 4, total: 5, pct: 80 });
  assert.deepEqual(rp.evaluation.precision, { causedIncident: 4, flagged: 10, pct: 40 });
  assert.ok(rp.timeline.events.length > 10);
  assert.ok(rp.evaluation.whatIf.ships.length > 0);
});

test('sandbox: ledger has both demo acceptances, each with its outcome', () => {
  const lg = fresh().radarLedger();
  assert.deepEqual(lg.map((e) => [e.issueKey, e.kind, e.integrity, e.outcome?.followedBy.map((i) => i.key)]), [
    ['TIX-47', 'ack', 'ok', ['INC-20']],
    ['TIX-59', 'ack', 'ok', ['INC-21']],
  ]);
});

test('sandbox: one-click fix and accepting a risk change the verdict; blocked changes cannot be released', () => {
  const r = fresh();
  assert.equal(r.markReleased({ issueKey: 'TIX-61' }).released, false);
  const fixed = r.fixFinding({ issueKey: 'TIX-61', findingId: 'owner-not-involved' });
  assert.match(fixed.fixed, /reviewer/);
  assert.equal(fixed.verdict, 'care');
  const acked = r.acknowledgeFinding({ issueKey: 'TIX-61', findingId: 'stale-runbook', reason: 'Runbook reviewed in standup today' });
  assert.equal(acked.acceptedRisks.length, 1);
  assert.throws(() => r.acknowledgeFinding({ issueKey: 'TIX-61', findingId: 'stale-runbook', reason: 'no' }), /at least 5/);
  assert.equal(r.radarLedger().filter((e) => e.issueKey === 'TIX-61').length, 2); // fix + ack, both recorded
});

test('sandbox: lessons written on INC-21 are quoted on TIX-61 straight away (learning loop)', () => {
  const r = fresh();
  assert.equal(r.getCheck({ issueKey: 'TIX-61' }).findings.some((f) => f.id === 'lessons-learned:INC-21'), false);
  const saved = r.saveLessons({ issueKey: 'INC-21', items: 'Confirmation emails must be queued separately from booking during on-sales.' });
  assert.equal(saved.saved, true);
  const f = r.getCheck({ issueKey: 'TIX-61' }).findings.find((x) => x.id === 'lessons-learned:INC-21');
  assert.ok(f);
  assert.equal(f.approvedBy?.byName, 'You (sandbox)');
});

test('sandbox: open changes by risk, riskiest first', () => {
  assert.deepEqual(fresh().radarChanges().changes.map((c) => `${c.key}:${c.verdict}`), ['TIX-61:blocked', 'TIX-63:blocked', 'TIX-60:care', 'TIX-62:ready']);
});

test('sandbox: the 2 incidents with no causing release are listed, not scored (7 on the timeline, 4 of 5 scored)', async () => {
  const { stateAt } = await import('../src/engine/flashback.js');
  const { timeline } = fresh().radarReplay();
  const st = stateAt(timeline, timeline.end);
  assert.equal(st.incidents, 7);
  assert.deepEqual([st.caught, st.causedTotal], [4, 5]);
  assert.deepEqual(st.uncaused, ['INC-15', 'INC-21']);
});

test('sandbox: several fixes in a row all succeed (each one appends to the same ledger)', () => {
  const r = fresh();
  for (const id of ['area-broke-before', 'owner-not-involved', 'stale-runbook', 'lessons-learned:INC-19']) assert.ok(r.fixFinding({ issueKey: 'TIX-61', findingId: id }).fixed);
  assert.equal(r.getCheck({ issueKey: 'TIX-61' }).verdict, 'care'); // INC-17's lesson is still to review
});
