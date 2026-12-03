import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkChange, verdictOf, DEFAULT_CONFIG } from '../src/engine/checkChange.js';
import { whatIf, whatIfWindows, evaluate } from '../src/engine/eval.js';
import { pay142 } from './fixtures.js';

const L = DEFAULT_CONFIG.levels;

test('verdictOf: same rule as checkChange, escalation included', () => {
  const r = checkChange(pay142());
  assert.equal(verdictOf(r.findings.map((f) => f.checkId)), r.verdict); // blocked via owner escalated by lessons
  assert.equal(verdictOf(['owner-not-involved', 'lessons-learned']), 'blocked');
  assert.equal(verdictOf(['owner-not-involved', 'lessons-learned'], L, ['lessons-learned']), 'care'); // no escalation left
  assert.equal(verdictOf(['no-rollback-plan'], L, ['no-rollback-plan']), 'ready');
  assert.equal(verdictOf(['active-fire']), 'blocked');
  assert.equal(verdictOf(['stale-runbook'], { ...L, 'stale-runbook': 'off' }), 'ready');
  assert.equal(verdictOf([]), 'ready');
});

// 4 ships; at 90 days TIX-1 and TIX-2 are flagged by area-broke-before, at 30 days only TIX-1
const DATA = {
  defaultWindow: 90,
  levels: L,
  ships: [
    { key: 'TIX-1', summary: 'a', releasedAt: '2026-10-01', fired: { 30: ['area-broke-before'], 90: ['area-broke-before'] } },
    { key: 'TIX-2', summary: 'b', releasedAt: '2026-10-02', fired: { 30: [], 90: ['area-broke-before'] } },
    { key: 'TIX-3', summary: 'c', releasedAt: '2026-10-03', fired: { 30: ['no-rollback-plan'], 90: ['no-rollback-plan'] } },
    { key: 'TIX-4', summary: 'd', releasedAt: '2026-10-04', fired: { 30: [], 90: [] } },
  ],
  causes: [
    { incidentKey: 'INC-1', changeKey: 'TIX-1' },
    { incidentKey: 'INC-2', changeKey: 'TIX-2' },
    { incidentKey: 'INC-4', changeKey: 'TIX-4' },
  ],
};

test('whatIf: default settings reproduce the reconstructed scorecard', () => {
  const e = whatIf(DATA, { windowDays: 90 });
  assert.deepEqual(e.recall, { caught: 2, total: 3, pct: 67 });
  assert.deepEqual(e.precision, { causedIncident: 2, flagged: 3, pct: 67 });
});

test('whatIf: a shorter window misses an incident; switching a noisy check off raises precision', () => {
  assert.deepEqual(whatIf(DATA, { windowDays: 30 }).recall, { caught: 1, total: 3, pct: 33 });
  const quiet = whatIf(DATA, { windowDays: 90, off: ['no-rollback-plan'] });
  assert.deepEqual(quiet.precision, { causedIncident: 2, flagged: 2, pct: 100 });
  assert.equal(quiet.checks.some((c) => c.checkId === 'no-rollback-plan'), false);
  const none = whatIf(DATA, { windowDays: 90, off: ['area-broke-before', 'no-rollback-plan'] });
  assert.deepEqual(none.recall, { caught: 0, total: 3, pct: 0 });
  assert.equal(none.precision.pct, null);
});

test('whatIf: an unknown window falls back to the default; empty data is safe', () => {
  assert.deepEqual(whatIf(DATA, { windowDays: 45 }).recall, whatIf(DATA, { windowDays: 90 }).recall);
  assert.equal(whatIf(null, { windowDays: 90 }).summary.ships, 0);
  assert.deepEqual(evaluate([], []).summary.ships, 0);
});

test('whatIfWindows: standard stops plus the configured one, sorted, no duplicates', () => {
  assert.deepEqual(whatIfWindows(90), [30, 60, 90, 180, 365]);
  assert.deepEqual(whatIfWindows(120), [30, 60, 90, 120, 180, 365]);
  assert.deepEqual(whatIfWindows(undefined), [30, 60, 90, 180, 365]);
});
