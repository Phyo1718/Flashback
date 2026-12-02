import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkOut, explainOut, findFinding, headline } from '../src/engine/toolResult.js';

const r = {
  issueKey: 'PAY-62',
  issue: { summary: 'Retry webhooks', status: 'In Progress' },
  map: { area: { name: 'checkout-api' } },
  verdict: 'blocked',
  searched: { issues: 1, incidents: 3, pages: 3, people: 1 },
  findings: [
    { id: 'owner-not-involved', checkId: 'owner-not-involved', level: 'must', title: "checkout-api owner isn't on this change", detail: 'd', evidence: [{ type: 'person', key: 'acc', label: 'Phyo' }], canAcknowledge: false, fix: { label: 'Add Phyo as reviewer' } },
    { id: 'lessons-learned:OPS-12', checkId: 'lessons-learned', level: 'should', title: 'OPS-12 already taught us something', detail: 'd', quotes: ['Be idempotent.'], evidence: [{ type: 'incident', key: 'OPS-12', label: 'Double charge', url: 'u' }], canAcknowledge: true, fix: null },
    { id: 'stale-runbook', checkId: 'stale-runbook', level: 'should', title: 'Runbook out of date', detail: 'd', evidence: [], canAcknowledge: true, acknowledged: { byName: 'A', reason: 'walked it', at: 't' } },
  ],
};

test('tool output: same verdict and headline as the panel, accepted risks carried with who and why', () => {
  const out = checkOut(r);
  assert.equal(out.verdict, 'Blocked');
  assert.equal(out.headline, headline(r));
  assert.equal(out.headline, '1 must-fix and 1 to review before this can ship');
  assert.deepEqual(out.findings[2].accepted, { by: 'A', reason: 'walked it', at: 't' });
  assert.equal(out.findings[0].canAcceptRisk, false);
  assert.deepEqual(out.findings[1].evidence, ['incident OPS-12 "Double charge"']);
});

test('tool output: findings resolve by id, number, check id or title words', () => {
  assert.equal(findFinding(r.findings, 'lessons-learned:OPS-12').id, 'lessons-learned:OPS-12');
  assert.equal(findFinding(r.findings, '1').id, 'owner-not-involved');
  assert.equal(findFinding(r.findings, 'stale-runbook').id, 'stale-runbook');
  assert.equal(findFinding(r.findings, 'RUNBOOK').id, 'stale-runbook');
  assert.equal(findFinding(r.findings, 'nope'), null);
  assert.equal(findFinding(r.findings, '9'), null);
});

test('tool output: explaining a must-fix says it cannot be accepted', () => {
  const out = explainOut(r, '1');
  assert.match(out.howToClear, /cannot be accepted/);
  assert.equal(explainOut(r, 'zzz').available.length, 3);
});
