import { test } from 'node:test';
import assert from 'node:assert/strict';
import { panelPropertyKey, panelOpenValue, PANEL_MODULE_KEY } from '../src/engine/panel.js';

test('panel: property key matches the format Jira writes when the panel is added', () => {
  assert.equal(
    panelPropertyKey('3332a566-95bc-4ae4-8905-06125e71f431', '43b4d9cb-b8d5-43d4-ac3c-5884059fa932'),
    'ari:cloud:ecosystem::extension/3332a566-95bc-4ae4-8905-06125e71f431/43b4d9cb-b8d5-43d4-ac3c-5884059fa932/static/flashback-panel',
  );
  assert.equal(PANEL_MODULE_KEY, 'flashback-panel');
});

test('panel: no key without app or environment id (seeder then skips quietly)', () => {
  assert.equal(panelPropertyKey(undefined, 'env'), null);
  assert.equal(panelPropertyKey('app', ''), null);
});

test('panel: value is one open panel instance with an 8-hex id', () => {
  const [v, ...rest] = panelOpenValue(1796270369009);
  assert.equal(rest.length, 0);
  assert.equal(v.added, 1796270369009);
  assert.equal(v.collapsed, false);
  assert.match(v.id, /^[0-9a-f]{8}$/);
});
