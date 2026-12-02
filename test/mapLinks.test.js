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
