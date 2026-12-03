import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, acceptedOutcomes, acceptedBefore, incidentsAfter, releaseDateOf, trustedAcks } from '../src/engine/eval.js';

const ship = (key, verdict, checks = [], source = 'reconstructed') => ({ key, summary: `change ${key}`, releasedAt: '2026-10-01T00:00:00Z', verdict, source, checks });

// 6 ships: 2 flagged that caused incidents, 2 flagged that didn't, 1 clear that caused one, 1 clear and quiet
const SHIPS = [
  ship('PAY-1', 'care', ['area-broke-before', 'lessons-learned']),
  ship('PAY-2', 'blocked', ['area-broke-before', 'active-fire'], 'recorded'),
  ship('PAY-3', 'care', ['area-broke-before']),
  ship('PAY-4', 'care', ['no-rollback-plan']),
  ship('PAY-5', 'ready', []),
  ship('PAY-6', 'ready', []),
];
const CAUSES = [
  { incidentKey: 'OPS-1', changeKey: 'PAY-1' },
  { incidentKey: 'OPS-2', changeKey: 'PAY-2' },
  { incidentKey: 'OPS-3', changeKey: 'PAY-5' },
  { incidentKey: 'OPS-9', changeKey: 'PAY-99' }, // cause outside the evaluated window
];

test('evaluate: confusion matrix over shipped changes', () => {
  const e = evaluate(SHIPS, CAUSES);
  assert.deepEqual(e.matrix.tp.map((s) => s.key), ['PAY-1', 'PAY-2']);
  assert.deepEqual(e.matrix.fp.map((s) => s.key), ['PAY-3', 'PAY-4']);
  assert.deepEqual(e.matrix.fn.map((s) => s.key), ['PAY-5']);
  assert.deepEqual(e.matrix.tn.map((s) => s.key), ['PAY-6']);
  assert.deepEqual(e.matrix.tp[0].incidents.map((i) => i.key), ['OPS-1']); // drill-down to the incident
});

test('evaluate: recall per incident, precision per flagged release, out-of-window incidents excluded', () => {
  const e = evaluate(SHIPS, CAUSES);
  assert.deepEqual(e.recall, { caught: 2, total: 3, pct: 67 });
  assert.deepEqual(e.precision, { causedIncident: 2, flagged: 4, pct: 50 });
  assert.deepEqual(e.summary.outOfScope, ['OPS-9']);
  assert.match(e.text, /Caught 2 of 3 incidents \(recall 67%\)/);
  assert.match(e.text, /of 4 flagged releases, 2 caused an incident \(precision 50%\)/);
  assert.match(e.text, /1 incident caused by older changes is outside this window/);
});

test('evaluate: one change causing two incidents counts once for precision, twice for recall', () => {
  const e = evaluate([ship('PAY-1', 'care', ['area-broke-before'])], [
    { incidentKey: 'OPS-1', changeKey: 'PAY-1' },
    { incidentKey: 'OPS-2', changeKey: 'PAY-1' },
  ]);
  assert.deepEqual(e.recall, { caught: 2, total: 2, pct: 100 });
  assert.deepEqual(e.precision, { causedIncident: 1, flagged: 1, pct: 100 });
});

test('evaluate: per-check contribution, noise-only checks marked', () => {
  const { checks } = evaluate(SHIPS, CAUSES);
  const abb = checks.find((c) => c.checkId === 'area-broke-before');
  assert.equal(abb.name, 'Area broke before');
  assert.deepEqual([abb.fired, abb.hits.length, abb.noise.length, abb.precisionPct, abb.onlyNoise], [3, 2, 1, 67, false]);
  assert.deepEqual(abb.noise.map((s) => s.key), ['PAY-3']);
  const rb = checks.find((c) => c.checkId === 'no-rollback-plan');
  assert.equal(rb.onlyNoise, true);
  assert.equal(checks[0].checkId, 'area-broke-before'); // most hits first
});

test('evaluate: missed changes list which checks fired; demo label and empty input', () => {
  const e = evaluate(SHIPS, CAUSES, { synthetic: true, limit: 25 });
  assert.deepEqual(e.missed.map((m) => m.key), ['PAY-5']);
  assert.match(e.text, /last 6 shipped changes \(demo data\)/);
  assert.equal(e.summary.reconstructed, 5);
  const empty = evaluate([], []);
  assert.equal(empty.recall.pct, null);
  assert.equal(empty.text, 'Nothing has shipped yet, so there is nothing to evaluate.');
});

test('evaluate: duplicate ship rows keep the first; rows without a verdict are ignored', () => {
  const e = evaluate([ship('PAY-1', 'care'), ship('PAY-1', 'ready'), { key: 'PAY-2', verdict: null }], []);
  assert.equal(e.summary.ships, 1);
  assert.equal(e.matrix.fp[0].key, 'PAY-1');
});

test('releaseDateOf: recorded beats synthetic beats resolution date', () => {
  assert.equal(releaseDateOf({ recordedAt: 'a', synthReleasedAt: 'b', resolutiondate: 'c' }), 'a');
  assert.equal(releaseDateOf({ synthReleasedAt: 'b', resolutiondate: 'c' }), 'b');
  assert.equal(releaseDateOf({ resolutiondate: 'c' }), 'c');
  assert.equal(releaseDateOf(), null);
});

test('incidentsAfter: strictly after release, within 30 days', () => {
  const inc = [
    { key: 'OPS-0', occurredAt: '2026-09-30T00:00:00Z' }, // before
    { key: 'OPS-1', occurredAt: '2026-10-05T00:00:00Z' },
    { key: 'OPS-2', occurredAt: '2026-10-31T00:00:00Z' }, // day 30: inside
    { key: 'OPS-3', occurredAt: '2026-11-01T00:00:00Z' }, // day 31: outside
  ];
  assert.deepEqual(incidentsAfter('2026-10-01T00:00:00Z', inc).map((i) => i.key), ['OPS-1', 'OPS-2']);
  assert.deepEqual(incidentsAfter(null, inc), []);
});

const CHANGE = {
  key: 'PAY-7',
  summary: 'Change rounding',
  area: 'refunds',
  releasedAt: '2026-10-01T00:00:00Z',
  ackEntries: [
    { kind: 'ack', findingId: 'area-broke-before', title: 'Area broke before', level: 'should', reason: 'small change', byName: 'Maya', at: '2026-09-30T00:00:00Z', integrity: 'ok' },
    { kind: 'ack', findingId: 'stale-runbook', title: 'Stale runbook', byName: 'Eve', at: '2026-09-30T00:00:00Z', integrity: 'tampered' },
    { kind: 'fix', title: 'Added rollback', at: '2026-09-29T00:00:00Z' },
  ],
  areaIncidents: [
    { key: 'OPS-14', summary: 'Wrong refunds', occurredAt: '2026-10-05T00:00:00Z', causedBy: ['PAY-7'] },
    { key: 'OPS-15', summary: 'Refund delay', occurredAt: '2026-10-20T00:00:00Z', causedBy: [] },
    { key: 'OPS-16', summary: 'Much later', occurredAt: '2026-12-20T00:00:00Z', causedBy: [] },
  ],
};

test('trustedAcks: tampered acceptances and other entry kinds are dropped', () => {
  assert.deepEqual(trustedAcks(CHANGE.ackEntries).map((a) => a.byName), ['Maya']);
});

test('acceptedOutcomes: "accepted by Maya → OPS-14 four days later", cause vs. same-area correlation', () => {
  const [row, ...rest] = acceptedOutcomes([CHANGE]);
  assert.equal(rest.length, 0); // the tampered ack never shows up
  assert.equal(row.ack.byName, 'Maya');
  assert.deepEqual(row.followedBy.map((i) => [i.key, i.daysAfter, i.causedByThisChange]), [['OPS-14', 4, true], ['OPS-15', 19, false]]);
});

test('acceptedOutcomes: unshipped changes have no outcome yet; quiet ones show an empty follow-up', () => {
  assert.deepEqual(acceptedOutcomes([{ ...CHANGE, releasedAt: null }]), []);
  const [quiet] = acceptedOutcomes([{ ...CHANGE, areaIncidents: [] }]);
  assert.deepEqual(quiet.followedBy, []);
});

test('acceptedBefore: incident panel sees the acceptance and how many days before it was released', () => {
  const [r] = acceptedBefore({ key: 'OPS-15', occurredAt: '2026-10-20T00:00:00Z' }, [CHANGE]);
  assert.equal(r.changeKey, 'PAY-7');
  assert.equal(r.daysBefore, 19);
  assert.equal(r.causedThisIncident, false);
  assert.deepEqual(acceptedBefore({ key: 'OPS-16', occurredAt: '2026-12-20T00:00:00Z' }, [CHANGE]), []);
});

test('acceptedOutcomes: an acceptance made after the release has no outcome', async () => {
  const { acceptedOutcomes } = await import('../src/engine/eval.js');
  const base = { key: 'TIX-26', area: 'e-tickets', releasedAt: '2026-11-14T00:00:00Z', areaIncidents: [{ key: 'INC-13', occurredAt: '2026-11-18T00:00:00Z', causedBy: ['TIX-26'] }] };
  const late = { kind: 'ack', at: '2026-12-03T00:00:00Z', findingId: 'f', title: 't', byName: 'P' };
  const rows = acceptedOutcomes([{ ...base, ackEntries: [late] }]);
  assert.equal(rows.length, 0);
});
