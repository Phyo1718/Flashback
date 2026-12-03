import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickDoneTransition } from '../src/seed/transitions.js';

const t = (id, name, cat, to = name) => ({ id, name, to: { name: to, statusCategory: { key: cat } } });

test('seed transitions: a JSM incident is resolved, never canceled', () => {
  const r = pickDoneTransition([t('1', 'Cancel', 'done', 'Canceled'), t('2', 'Start work', 'indeterminate', 'Work in progress'), t('3', 'Resolve', 'done', 'Resolved')]);
  assert.deepEqual([r.transition.id, r.final], ['3', true]);
});

test('seed transitions: with only cancel available, step through in progress first', () => {
  const r = pickDoneTransition([t('1', 'Cancel', 'done', 'Canceled'), t('2', 'Start work', 'indeterminate', 'Work in progress')]);
  assert.deepEqual([r.transition.id, r.final], ['2', false]);
  assert.equal(pickDoneTransition([t('1', 'Cancel', 'done', 'Canceled')]), null);
});

test('seed transitions: a plain software workflow still goes straight to Done', () => {
  const r = pickDoneTransition([t('11', 'In Progress', 'indeterminate'), t('31', 'Done', 'done')]);
  assert.deepEqual([r.transition.id, r.final], ['31', true]);
  assert.equal(pickDoneTransition([t('41', 'Ship it', 'done', 'Shipped')]).transition.id, '41'); // unnamed done status is fine
});
