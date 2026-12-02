import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateSettings, coverageSummary } from '../src/engine/settings.js';
import { runbookStatus, areaFromLabels } from '../src/engine/runbook.js';
import { NOW } from './fixtures.js';

const daysAgo = (d) => new Date(new Date(NOW) - d * 864e5).toISOString();

test('validateSettings keeps whitelisted values', () => {
  const out = validateSettings({ levels: { 'stale-runbook': 'off' }, staleDays: 90, areaMapping: { PAY: 'checkout-api' }, incidentJql: ' project = OPS ' });
  assert.deepEqual(out, { levels: { 'stale-runbook': 'off' }, staleDays: 90, areaMapping: { PAY: 'checkout-api' }, incidentJql: 'project = OPS' });
});

test('validateSettings rejects unknown keys, levels, bad numbers and project keys', () => {
  assert.throws(() => validateSettings({ evil: 1 }), /Unknown setting/);
  assert.throws(() => validateSettings({ levels: { 'stale-runbook': 'block' } }), /must, should or off/);
  assert.throws(() => validateSettings({ levels: { nope: 'off' } }), /Unknown check/);
  assert.throws(() => validateSettings({ staleDays: 0 }), /whole number/);
  assert.throws(() => validateSettings({ staleDays: '90' }), /whole number/);
  assert.throws(() => validateSettings({ areaMapping: { 'pay; drop': 'x' } }), /Invalid project key/);
  assert.throws(() => validateSettings({ areaMapping: { PAY: '"; DROP' } }), /Invalid area/);
});

test('coverageSummary counts how each issue gets its area', () => {
  const issues = [
    { key: 'PAY-1', fields: { components: [{ name: 'refunds' }], labels: [] } },
    { key: 'PAY-2', fields: { components: [], labels: ['area:refunds'] } },
    { key: 'PAY-3', fields: { components: [], labels: [] } },
  ];
  const s = coverageSummary('PAY', issues);
  assert.deepEqual(s.counts, { component: 1, label: 1, mapping: 0, none: 1 });
  assert.deepEqual(s.missing, ['PAY-3']);
  assert.equal(coverageSummary('PAY', issues, { PAY: 'checkout-api' }).covered, 3);
});

test('runbookStatus: stale when reviewed before the latest incident', () => {
  const incidents = [{ key: 'OPS-9', occurredAt: daysAgo(200) }, { key: 'OPS-11', occurredAt: daysAgo(40) }];
  const s = runbookStatus({ lastReviewedAt: daysAgo(120) }, incidents, { staleDays: 180 }, NOW);
  assert.equal(s.stale, true);
  assert.equal(s.beforeIncident, true);
  assert.equal(s.lastIncident.key, 'OPS-11');
  assert.equal(s.age, 120);
});

test('runbookStatus: fresh when reviewed after the latest incident and within staleDays', () => {
  const s = runbookStatus({ lastReviewedAt: daysAgo(10) }, [{ key: 'OPS-11', occurredAt: daysAgo(40) }], { staleDays: 180 }, NOW);
  assert.equal(s.stale, false);
});

test('runbookStatus: future incidents are ignored; age alone can make it stale', () => {
  const s = runbookStatus({ lastReviewedAt: daysAgo(200) }, [{ key: 'X', occurredAt: '2099-01-01T00:00:00Z' }], { staleDays: 180 }, NOW);
  assert.equal(s.lastIncident, null);
  assert.equal(s.stale, true);
  assert.equal(s.beforeIncident, false);
});

test('areaFromLabels', () => {
  assert.equal(areaFromLabels(['runbook', 'area-checkout-api']), 'checkout-api');
  assert.equal(areaFromLabels(['runbook']), null);
});
