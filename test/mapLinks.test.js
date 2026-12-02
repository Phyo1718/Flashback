import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CENTER, nodesForFinding, findingsForNode, nodeStatus, matchesFilter, filterCounts, findingStatus } from '../ui/src/mapLinks.js';

const fire = { id: 'f1', level: 'must', evidence: [{ type: 'incident', key: 'OPS-1' }] };
const lesson = { id: 'f2', level: 'should', evidence: [{ type: 'incident', key: 'OPS-1' }, { type: 'page', key: '123' }] };
const rollback = { id: 'f3', level: 'should', evidence: [] };
const owner = { id: 'f4', level: 'must', acknowledged: { byName: 'A' }, evidence: [{ type: 'person', key: 'acc-1' }] };
const all = [fire, lesson, rollback, owner];

test('finding → nodes, evidence-less findings point at the change itself', () => {
  assert.deepEqual(nodesForFinding(lesson), ['OPS-1', '123']);
  assert.deepEqual(nodesForFinding(rollback), [CENTER]);
});

test('node → findings is the inverse', () => {
  assert.deepEqual(findingsForNode('OPS-1', all).map((f) => f.id), ['f1', 'f2']);
  assert.deepEqual(findingsForNode(CENTER, all).map((f) => f.id), ['f3']);
  assert.deepEqual(findingsForNode('nobody', all), []);
});

test('node status takes the worst open finding; acknowledged reads as accepted', () => {
  assert.equal(nodeStatus('OPS-1', all), 'must');
  assert.equal(nodeStatus('123', all), 'should');
  assert.equal(nodeStatus('acc-1', all), 'accepted');
  assert.equal(nodeStatus('nobody', all), 'fine');
  assert.equal(findingStatus(owner), 'accepted');
});

test('filter chips match and count by status', () => {
  assert.ok(matchesFilter('must', 'all'));
  assert.ok(!matchesFilter('should', 'must'));
  assert.deepEqual(filterCounts(all), { all: 4, must: 1, should: 2, accepted: 1 });
});

import { tourSteps, askPrompt } from '../ui/src/mapLinks.js';

test('tour: flagged nodes only, must-fix first, then inside-out in map order', () => {
  const nodes = [
    { id: CENTER, ring: 1, status: 'should' },
    { id: 'OPS-1', ring: 2, status: 'should' },
    { id: 'page', ring: 2, status: 'fine' },
    { id: 'OPS-2', ring: 2, status: 'must' },
    { id: 'acc-1', ring: 3, status: 'must' },
    { id: 'acc-2', ring: 3, status: 'accepted' },
    { id: 'OPS-3', ring: 2, status: 'should' },
  ];
  assert.deepEqual(tourSteps(nodes), ['OPS-2', 'acc-1', CENTER, 'OPS-1', 'OPS-3']);
  assert.deepEqual(tourSteps([{ id: CENTER, ring: 1, status: 'fine' }]), []);
});

test('ask prompt: per verdict, none when ready', () => {
  assert.equal(askPrompt({ verdict: 'blocked', issue: { key: 'PAY-62' } }), 'Why is PAY-62 blocked, and what clears it?');
  assert.match(askPrompt({ verdict: 'care', issue: { key: 'PAY-62' } }), /^PAY-62 is "Ship with care"/);
  assert.equal(askPrompt({ verdict: 'ready', issue: { key: 'PAY-62' } }), null);
  assert.equal(askPrompt(null), null);
});
