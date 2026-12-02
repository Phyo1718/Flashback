import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLessonItems, lessonsPageBody, lessonsPageTitle, lessonsLabels, approvalsFrom, annotateLessons, draftMaterial, LESSONS_LABEL } from '../src/engine/learn.js';
import { extractLessons } from '../src/engine/lessons.js';
import { checkChange } from '../src/engine/checkChange.js';
import { asOf } from '../src/engine/context.js';
import { checkOut } from '../src/engine/toolResult.js';
import { pay142, NOW } from './fixtures.js';

const incident = { key: 'OPS-21', summary: 'Payment confirmations delayed by webhook queue backlog' };

test('parseLessonItems: one per line, bullets and numbering stripped, duplicates dropped', () => {
  const items = parseLessonItems('- Alert when the webhook queue is older than 5 minutes\n\n2) Scale consumers before marketing sends\n* Alert when the webhook queue is older than 5 minutes\n[x] Add a backlog panel to the dashboard');
  assert.deepEqual(items, ['Alert when the webhook queue is older than 5 minutes', 'Scale consumers before marketing sends', 'Add a backlog panel to the dashboard']);
});

test('parseLessonItems refuses empty, too many, too short and too long', () => {
  assert.throws(() => parseLessonItems('  \n '), /at least one/);
  assert.throws(() => parseLessonItems(Array.from({ length: 7 }, (_, i) => `Lesson number ${i} is long enough`)), /6 lessons or fewer/);
  assert.throws(() => parseLessonItems('Fix it'), /too short/);
  assert.throws(() => parseLessonItems('x'.repeat(301)), /over 300/);
});

test('page body escapes user text and round-trips through the lessons parser', () => {
  const items = ['Never trust <script>alert(1)</script> in "webhook" payloads & retries', 'Alert when the webhook queue is older than 5 minutes'];
  const body = lessonsPageBody({ incident, area: 'checkout-api', items, byName: 'Dana <b>', at: NOW });
  assert.ok(!body.includes('<script>'));
  assert.ok(body.includes('Dana &lt;b&gt;'));
  assert.deepEqual(extractLessons(body), items);
  assert.doesNotMatch(body, /last\s+reviewed/i);
});

test('title and labels match what the engine reads', () => {
  assert.equal(lessonsPageTitle(incident), 'Lessons: OPS-21 Payment confirmations delayed by webhook queue backlog');
  assert.deepEqual(lessonsLabels('OPS-21', 'area-checkout-api'), ['postmortem', 'incident-ops-21', 'area-checkout-api', LESSONS_LABEL]);
});

test('approvalsFrom: latest signed approval per text; tampered entries do not count', () => {
  const m = approvalsFrom([
    { kind: 'lessons', items: ['A lesson text'], byName: 'Dana', at: '2026-12-01T00:00:00Z', integrity: 'ok' },
    { kind: 'lessons', items: ['A lesson text', 'Second lesson'], byName: 'Maya', at: '2026-12-02T00:00:00Z', integrity: 'ok' },
    { kind: 'lessons', items: ['Forged lesson'], byName: 'Mallory', at: '2026-12-03T00:00:00Z', integrity: 'tampered' },
    { kind: 'ack', title: 'x', at: '2026-12-03T00:00:00Z' },
  ]);
  assert.equal(m.get('A lesson text').byName, 'Maya');
  assert.equal(m.has('Forged lesson'), false);
});

// A lesson approved today for OPS-11 (an incident 40 days ago), on a Precedent companion page created today.
const approvedLesson = { incidentKey: 'OPS-11', text: 'Replay jobs must dedupe by payment_intent id before charging', pageId: '900', pageTitle: 'Lessons: OPS-11' };
const pages = new Map([['900', { id: '900', labels: ['postmortem', 'incident-ops-11', LESSONS_LABEL], createdAt: NOW }]]);
const approvals = new Map([['OPS-11', approvalsFrom([{ kind: 'lessons', items: [approvedLesson.text], byName: 'Dana', at: NOW, integrity: 'ok' }])]]);

test('annotateLessons: companion-page lessons get writtenAt and approvedBy; others untouched', () => {
  const plain = pay142().lessons[0];
  const [a, b] = annotateLessons([plain, approvedLesson], new Map([...pages, ['200', { id: '200', labels: ['postmortem'] }]]), approvals);
  assert.deepEqual(a, plain);
  assert.equal(b.writtenAt, NOW);
  assert.equal(b.approvedBy.byName, 'Dana');
  // text edited on the page outside Precedent: still a lesson, but not "approved by"
  const [edited] = annotateLessons([{ ...approvedLesson, text: 'Edited on the page' }], pages, approvals);
  assert.equal(edited.approvedBy, undefined);
});

test('the next change quotes the approved lesson, says who approved it, and AI output carries it', () => {
  const ctx = pay142();
  ctx.lessons = annotateLessons([approvedLesson], pages, approvals);
  const r = checkChange(ctx, {});
  const f = r.findings.find((x) => x.id === 'lessons-learned:OPS-11');
  assert.deepEqual(f.quotes, [approvedLesson.text]);
  assert.equal(f.approvedBy.byName, 'Dana');
  assert.match(f.detail, /approved after it/);
  const out = checkOut({ issueKey: 'PAY-142', issue: {}, map: {}, searched: {}, ...r }).findings.find((x) => x.id === f.id);
  assert.equal(out.lessonsApprovedBy.name, 'Dana');
});

test('Hindsight unchanged: as of an earlier release, lessons approved later are left out', () => {
  const ctx = pay142();
  ctx.lessons = [...ctx.lessons, ...annotateLessons([approvedLesson], pages, approvals)];
  const past = asOf(ctx, '2026-11-20T00:00:00.000Z'); // after OPS-11, before the approval
  assert.deepEqual(past.lessons.map((l) => l.text), pay142().lessons.map((l) => l.text));
});

test('draftMaterial: trimmed facts, no comment authors, accepted risks keep who accepted them', () => {
  const m = draftMaterial({
    incident: { ...incident, status: 'Done', resolved: true },
    description: 'x'.repeat(3000),
    comments: ['Queue grew after the campaign email', ''],
    area: 'checkout-api',
    causes: [{ key: 'PAY-90', summary: 'Batch webhook consumers', release: { verdict: 'care' }, accepted: [{ title: 'No rollback plan', reason: 'Flag exists', byName: 'Maya' }], fixed: [{ title: 'Owner not involved' }] }],
    existingLessons: ['Old lesson'],
  });
  assert.equal(m.description.length, 2000);
  assert.deepEqual(m.comments, ['Queue grew after the campaign email']);
  assert.deepEqual(m.causedBy[0].acceptedRisks, [{ risk: 'No rollback plan', reason: 'Flag exists', acceptedBy: 'Maya' }]);
  assert.match(m.howToDraft, /only after they explicitly approve/);
});

import { incidentLessons } from '../src/engine/learn.js';
test('incidentLessons: existing lessons, companion page and whether it is resolved', () => {
  const ctx = {
    issue: { key: 'OPS-21', statusCategory: 'done' },
    area: { name: 'checkout-api' },
    incidents: [{ key: 'OPS-21', resolved: true }],
    pages: [{ id: '900', title: 'Lessons: OPS-21', incidentKey: 'OPS-21', labels: ['postmortem', LESSONS_LABEL], spaceKey: 'PAYOPS' }],
    lessons: [{ incidentKey: 'OPS-21', text: 'Alert on queue age', pageTitle: 'Lessons: OPS-21', approvedBy: { byName: 'Dana', at: NOW } }, { incidentKey: 'OPS-11', text: 'Other' }],
  };
  const l = incidentLessons(ctx);
  assert.equal(l.resolved, true);
  assert.deepEqual(l.existing.map((x) => x.text), ['Alert on queue age']);
  assert.equal(l.page.spaceKey, 'PAYOPS');
  assert.equal(incidentLessons({ ...ctx, issue: { key: 'OPS-21', statusCategory: 'indeterminate' }, incidents: [] }).resolved, false);
});
