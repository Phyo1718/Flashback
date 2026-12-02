import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkChange, VERDICT } from '../src/engine/checkChange.js';
import { asOf } from '../src/engine/context.js';
import { extractLessons } from '../src/engine/lessons.js';
import { pay142, maya, NOW } from './fixtures.js';

const ids = (r) => r.findings.map((f) => `${f.id}/${f.level}`).sort();

test('PAY-142 demo: blocked with 1 must + 2 should', () => {
  const r = checkChange(pay142());
  assert.equal(r.verdict, VERDICT.BLOCKED);
  assert.deepEqual(ids(r), ['lessons-learned:OPS-11/should', 'owner-not-involved/must', 'stale-runbook/should']);
  const owner = r.findings.find((f) => f.checkId === 'owner-not-involved');
  assert.equal(owner.escalatedBy, 'lessons-learned');
  assert.equal(owner.canAcknowledge, false);
});

test('PAY-142 demo: fix, fix, acknowledge → ready with one accepted risk', () => {
  const ctx = pay142({
    issue: { watcherIds: ['acc-dev', maya.accountId], subtasks: [{ key: 'PAY-143', summary: 'Update runbook: Checkout API runbook' }] },
  });
  const acks = { 'lessons-learned:OPS-11': { by: 'acc-dev', at: NOW, reason: 'Idempotency key already enforced in PAY-120' } };
  const r = checkChange(ctx, acks);
  assert.equal(r.verdict, VERDICT.READY);
  assert.equal(r.acceptedRisks.length, 1);
  assert.equal(r.score, 0);
});

test('must findings cannot be acknowledged by default', () => {
  const r = checkChange(pay142(), { 'owner-not-involved': { by: 'x', reason: 'nah' } });
  assert.equal(r.verdict, VERDICT.BLOCKED);
});

test('quiet when fine: no findings → ready', () => {
  const ctx = pay142({ issue: { watcherIds: [maya.accountId] } });
  ctx.incidents = [];
  ctx.lessons = [];
  ctx.pages = [];
  const r = checkChange(ctx);
  assert.equal(r.verdict, VERDICT.READY);
  assert.equal(r.findings.length, 0);
});

test('active fire blocks; unfinished dependency blocks', () => {
  const ctx = pay142({
    incidents: [{ key: 'OPS-20', summary: 'Checkout 500s', serious: true, resolved: false, occurredAt: NOW }],
    issue: { links: [{ key: 'PAY-140', summary: 'Idempotency keys', type: 'Blocks', relation: 'is blocked by', status: 'In Progress', statusCategory: 'indeterminate' }] },
  });
  const r = checkChange(ctx);
  assert.ok(r.findings.some((f) => f.checkId === 'active-fire' && f.level === 'must'));
  assert.ok(r.findings.some((f) => f.checkId === 'unfinished-dependency' && f.level === 'must'));
});

test('active fire on a shipped change: post-release wording, names the incident it caused', () => {
  const fire = [{ key: 'OPS-20', summary: 'Checkout 500s', serious: true, resolved: false, occurredAt: NOW }];
  const pre = checkChange(pay142({ incidents: fire })).findings.find((f) => f.checkId === 'active-fire');
  assert.match(pre.detail, /Hold until resolved/);
  const done = pay142({ incidents: fire, issue: { statusCategory: 'done', links: [{ key: 'OPS-20', relation: 'causes', statusCategory: 'new' }] } });
  const post = checkChange(done).findings.find((f) => f.checkId === 'active-fire');
  assert.match(post.title, /after release/);
  assert.match(post.detail, /caused by this release/);
  assert.doesNotMatch(post.detail, /Hold until resolved/);
});

test('area-broke-before only for incidents without lessons, in window, not already linked', () => {
  const ctx = pay142({ incidents: [{ key: 'OPS-15', summary: 'Refund timeout', serious: true, resolved: true, occurredAt: '2026-11-20T00:00:00.000Z' }] });
  let r = checkChange(ctx);
  const f = r.findings.find((x) => x.checkId === 'area-broke-before');
  assert.deepEqual(f.evidence.map((e) => e.key), ['OPS-15']); // OPS-9 out of window, OPS-11 has lessons
  ctx.issue.links = [{ key: 'OPS-15', type: 'Relates', direction: 'outward', statusCategory: 'done' }];
  r = checkChange(ctx);
  assert.ok(!r.findings.some((x) => x.checkId === 'area-broke-before'));
});

test('no rollback plan fires when description lacks it; subtask fixes it', () => {
  const ctx = pay142({ issue: { description: 'Retry 3x.' } });
  assert.ok(checkChange(ctx).findings.some((f) => f.checkId === 'no-rollback-plan'));
  ctx.issue.subtasks = [{ key: 'PAY-150', summary: 'Verify rollback plan' }];
  assert.ok(!checkChange(ctx).findings.some((f) => f.checkId === 'no-rollback-plan'));
});

test('levels: off disables a check; config can allow must acknowledgement', () => {
  const r = checkChange(pay142({ config: { levels: { 'stale-runbook': 'off' }, allowMustAcknowledge: true } }), {
    'owner-not-involved': { by: 'x', reason: 'on leave, deputy reviewed' },
    'lessons-learned:OPS-11': { by: 'x', reason: 'covered' },
  });
  assert.equal(r.verdict, VERDICT.READY);
});

test('Hindsight: as of before OPS-11, PAY-97 would have been flagged by OPS-9 context? (window) and lessons absent', () => {
  const ctx = pay142({ issue: { key: 'PAY-97', description: 'Replay webhooks on failure' } });
  const past = asOf(ctx, '2026-10-20T00:00:00.000Z'); // after OPS-9 (~May), before OPS-11 (~Oct 24)
  assert.ok(!past.incidents.some((i) => i.key === 'OPS-11'));
  assert.equal(past.lessons.length, 0);
  const r = checkChange(past);
  assert.ok(r.findings.some((f) => f.checkId === 'no-rollback-plan'));
  assert.ok(r.findings.some((f) => f.checkId === 'owner-not-involved'));
});

test('asOf: page edited after the date is left out and flagged as approximation', () => {
  const ctx = pay142();
  ctx.pages[0].lastReviewedAt = NOW;
  const past = asOf(ctx, '2026-10-01T00:00:00.000Z');
  assert.ok(past.approximations.some((a) => a.includes('Checkout API runbook')));
  assert.equal(past.pages.length, 0);
});

test('lessons parser: picks list items under lesson headings only', () => {
  const html = `<h1>Postmortem OPS-11</h1><h2>Timeline</h2><ul><li>10:02 alerts fired for checkout</li></ul>
    <h2>Lessons learned</h2><ul><li>Every webhook retry must be <strong>idempotent</strong>.</li><li>Load-test retries &amp; replays first.</li></ul>
    <h2>Action items</h2><ol><li><ac:task-list>[ ] Add idempotency key check</ac:task-list></li></ol><h2>Appendix</h2><ul><li>Graphs and dashboards</li></ul>`;
  assert.deepEqual(extractLessons(html), [
    'Every webhook retry must be idempotent.',
    'Load-test retries & replays first.',
    'Add idempotency key check',
  ]);
});

test('lessons relevance: old incident only surfaces when keywords overlap', () => {
  const ctx = pay142();
  ctx.incidents.push({ key: 'OPS-5', summary: 'Card SDK upgrade broke tokenization', serious: true, resolved: true, occurredAt: '2026-08-01T00:00:00.000Z' });
  ctx.lessons.push({ incidentKey: 'OPS-5', text: 'Canary SDK upgrades to 5% of traffic first.' });
  let r = checkChange(ctx);
  assert.ok(!r.findings.some((f) => f.id === 'lessons-learned:OPS-5')); // 124 days, no overlap with "webhook retry"
  ctx.issue.summary = 'Upgrade card SDK to v3';
  r = checkChange(ctx);
  const f = r.findings.find((x) => x.id === 'lessons-learned:OPS-5');
  assert.ok(f && f.matchedOn.includes('upgra'));
});

import { replayIncident } from '../src/engine/replay.js';

test('replay: first incident in an area is an honest miss; later one is caught via lessons', () => {
  const first = pay142({ issue: { key: 'PAY-61', summary: 'Lower DB pool', description: 'Rollback: revert', watcherIds: [maya.accountId] } });
  const miss = replayIncident(first, first.incidents[1], '2026-05-15T00:00:00.000Z'); // before OPS-9 (~May 17)
  assert.equal(miss.caught, false);
  assert.match(miss.missReason, /no precedent/);

  const later = pay142({ issue: { key: 'PAY-97', summary: 'Replay failed webhooks', description: 'Rollback: flag' } });
  later.incidents.push({ key: 'OPS-10', summary: 'Webhook storm', serious: true, resolved: true, occurredAt: '2026-09-01T00:00:00.000Z' });
  later.lessons.push({ incidentKey: 'OPS-10', text: 'Throttle webhook replays.' });
  const hit = replayIncident(later, later.incidents[0], '2026-10-20T00:00:00.000Z');
  assert.equal(hit.caught, true);
  assert.ok(hit.precedentFindings.some((f) => f.id === 'lessons-learned:OPS-10'));
});
