import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { canonical, safeEqual, signAck, verifyAcks, signEntry, sealLedger, verifyLedger } from '../src/engine/integrity.js';
import { appendEntry } from '../src/engine/ledger.js';

const hmacWith = (key) => (msg) => createHmac('sha256', key).update(msg, 'utf8').digest('hex');
const hmac = hmacWith('test-key-0123456789abcdef0123456789abcdef');
const ack = { by: 'acc-1', byName: 'Dana', at: '2026-12-01T10:00:00.000Z', reason: 'Rollback plan agreed', title: 'Stale runbook', level: 'should', quotes: null };

function chain(n, issueKey = 'PAY-62') {
  let doc = null;
  for (let i = 0; i < n; i++) {
    const entry = { kind: 'ack', findingId: `f${i}`, at: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString(), reason: `r${i}` };
    doc = sealLedger(hmac, issueKey, appendEntry(doc, signEntry(hmac, issueKey, doc, entry)));
  }
  return doc;
}

test('canonical ignores key order; safeEqual compares exactly', () => {
  assert.equal(canonical({ b: 1, a: [{ d: 2, c: null }] }), canonical({ a: [{ c: null, d: 2 }], b: 1 }));
  assert.ok(safeEqual('abc', 'abc'));
  assert.ok(!safeEqual('abc', 'abd'));
  assert.ok(!safeEqual('abc', 'ab'));
});

test('a signed ack verifies, even after a reordering round trip', () => {
  const signed = signAck(hmac, 'PAY-62', 'stale-runbook', ack);
  const roundTrip = JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(signed).reverse())));
  const r = verifyAcks(hmac, 'PAY-62', { 'stale-runbook': roundTrip });
  assert.equal(r.status, 'ok');
  assert.deepEqual(Object.keys(r.trusted), ['stale-runbook']);
});

test('an edited ack is ignored', () => {
  const signed = signAck(hmac, 'PAY-62', 'stale-runbook', ack);
  const r = verifyAcks(hmac, 'PAY-62', { 'stale-runbook': { ...signed, reason: 'Edited later' } });
  assert.equal(r.status, 'tampered');
  assert.deepEqual(r.trusted, {});
  assert.equal(r.ignored[0].status, 'tampered');
});

test('a forged ack (no sig, or signed with another key) is ignored', () => {
  const forged = verifyAcks(hmac, 'PAY-62', { 'stale-runbook': ack });
  assert.equal(forged.ignored[0].status, 'unsigned');
  const otherKey = verifyAcks(hmac, 'PAY-62', { 'stale-runbook': signAck(hmacWith('attacker-key'), 'PAY-62', 'stale-runbook', ack) });
  assert.equal(otherKey.ignored[0].status, 'tampered');
});

test('an ack copied to another issue or another finding is ignored', () => {
  const signed = signAck(hmac, 'PAY-7', 'stale-runbook', ack);
  assert.equal(verifyAcks(hmac, 'PAY-62', { 'stale-runbook': signed }).ignored[0].status, 'tampered');
  assert.equal(verifyAcks(hmac, 'PAY-7', { 'no-rollback': signed }).ignored[0].status, 'tampered');
});

test('without a key, acks are trusted but status is off', () => {
  const r = verifyAcks(null, 'PAY-62', { x: ack });
  assert.equal(r.status, 'off');
  assert.deepEqual(Object.keys(r.trusted), ['x']);
});

test('a valid ledger chain verifies', () => {
  const r = verifyLedger(hmac, 'PAY-62', chain(4));
  assert.equal(r.status, 'ok');
  assert.ok(r.entries.every((e) => e.integrity === 'ok'));
});

test('an edited ledger entry is flagged', () => {
  const doc = chain(4);
  doc.entries[1] = { ...doc.entries[1], reason: 'rewritten' };
  const r = verifyLedger(hmac, 'PAY-62', doc);
  assert.equal(r.status, 'tampered');
  assert.deepEqual(r.entries.map((e) => e.integrity), ['ok', 'tampered', 'ok', 'ok']);
});

test('a removed middle entry breaks the chain; a removed last entry breaks the seal', () => {
  const mid = chain(4);
  mid.entries.splice(1, 1);
  assert.equal(verifyLedger(hmac, 'PAY-62', mid).entries[1].integrityNote.includes('removed'), true);

  const tail = chain(4);
  tail.entries.pop();
  const r = verifyLedger(hmac, 'PAY-62', tail);
  assert.equal(r.status, 'tampered');
  assert.equal(r.sealOk, false);
});

test('a ledger copied from another issue fails', () => {
  assert.equal(verifyLedger(hmac, 'PAY-62', chain(2, 'PAY-7')).status, 'tampered');
});

test('pre-M9 unsigned entries show as unsigned; new signed entries chain after them', () => {
  let doc = appendEntry(null, { kind: 'fix', at: '2026-11-01T00:00:00.000Z' });
  doc = sealLedger(hmac, 'PAY-62', appendEntry(doc, signEntry(hmac, 'PAY-62', doc, { kind: 'ack', at: '2026-12-01T00:00:00.000Z' })));
  const r = verifyLedger(hmac, 'PAY-62', doc);
  assert.equal(r.status, 'unsigned');
  assert.deepEqual(r.entries.map((e) => e.integrity), ['unsigned', 'ok']);
});

test('the chain survives the size cap dropping old entries', () => {
  let doc = null;
  const big = 'x'.repeat(2000);
  for (let i = 0; i < 30; i++) {
    const e = { kind: 'ack', at: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString(), reason: big };
    doc = sealLedger(hmac, 'PAY-62', appendEntry(doc, signEntry(hmac, 'PAY-62', doc, e)));
  }
  assert.ok(doc.dropped > 0);
  assert.equal(verifyLedger(hmac, 'PAY-62', doc).status, 'ok');
  // faking more truncation (removing the oldest surviving entry and bumping dropped) is caught by the seal
  const faked = { ...doc, dropped: doc.dropped + 1, entries: doc.entries.slice(1) };
  assert.equal(verifyLedger(hmac, 'PAY-62', faked).status, 'tampered');
});

// ---- End to end through the engine and the AI output (the M9 "done when" in miniature) ----
import { checkChange, VERDICT } from '../src/engine/checkChange.js';
import { withIntegrity } from '../src/engine/integrity.js';
import { checkOut, explainOut } from '../src/engine/toolResult.js';
import { pay142, maya, NOW } from './fixtures.js';

const fixedCtx = () => pay142({ issue: { watcherIds: ['acc-dev', maya.accountId], subtasks: [{ key: 'PAY-143', summary: 'Update runbook: Checkout API runbook' }] } });
const run = (acks) => {
  const v = verifyAcks(hmac, 'PAY-142', acks);
  return { issueKey: 'PAY-142', issue: {}, map: {}, searched: {}, ...withIntegrity(checkChange(fixedCtx(), v.trusted), v) };
};
const lessonAck = { by: 'acc-dev', byName: 'Dev', at: NOW, reason: 'Idempotency key already enforced in PAY-120' };

test('a signed acceptance clears the finding: ready', () => {
  const r = run({ 'lessons-learned:OPS-11': signAck(hmac, 'PAY-142', 'lessons-learned:OPS-11', lessonAck) });
  assert.equal(r.verdict, VERDICT.READY);
  assert.deepEqual(checkOut(r).integrity, { status: 'ok' });
});

test('hand-edited acceptance: verdict back to Ship with care, finding says why, AI output warns', () => {
  const signed = signAck(hmac, 'PAY-142', 'lessons-learned:OPS-11', lessonAck);
  const r = run({ 'lessons-learned:OPS-11': { ...signed, reason: 'Approved by the CTO' } });
  assert.equal(r.verdict, VERDICT.CARE);
  const f = r.findings.find((x) => x.id === 'lessons-learned:OPS-11');
  assert.equal(f.acknowledged, null);
  assert.match(f.ackIgnored.note, /changed outside Precedent/);

  const out = checkOut(r);
  assert.equal(out.verdict, 'Ship with care');
  assert.equal(out.integrity.status, 'tampered');
  assert.equal(out.integrity.ignored[0].claimedBy, 'Dev');
  assert.match(out.findings.find((x) => x.id === f.id).acceptanceIgnored, /changed outside/);
  assert.match(explainOut(r, f.id).howToClear, /ignored/);
});

test('acceptance forged without a signature is ignored too', () => {
  const r = run({ 'lessons-learned:OPS-11': lessonAck });
  assert.equal(r.verdict, VERDICT.CARE);
  assert.equal(r.integrity.ignored[0].status, 'unsigned');
});
