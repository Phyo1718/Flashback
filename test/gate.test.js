import { test } from 'node:test';
import assert from 'node:assert/strict';
import { releaseGate } from '../src/engine/gate.js';

test('release gate: passes unless blocked; names the open must-fix items', () => {
  assert.deepEqual(releaseGate({ verdict: 'care', findings: [] }), { result: true });
  assert.deepEqual(releaseGate({ verdict: 'ready', findings: [] }), { result: true });
  const r = releaseGate({
    issueKey: 'PAY-40',
    verdict: 'blocked',
    findings: [
      { level: 'must', title: 'Owner not on change' },
      { level: 'must', title: 'Accepted one', acknowledged: { by: 'x' } },
      { level: 'should', title: 'Stale runbook' },
    ],
  });
  assert.equal(r.result, false);
  assert.match(r.errorMessage, /1 must-fix item open: Owner not on change\. Open the Flashback panel on PAY-40/);
});
