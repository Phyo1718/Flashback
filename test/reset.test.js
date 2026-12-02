import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ownsKey } from '../src/store.js';

test('demo reset only touches the retired issue’s own KVS keys', () => {
  assert.ok(ownsKey('PAY-4', 'ack:PAY-4'));
  assert.ok(ownsKey('PAY-4', 'ledger:PAY-4:000001733000000'));
  assert.ok(!ownsKey('PAY-4', 'ack:PAY-40'));
  assert.ok(!ownsKey('PAY-4', 'ledger:PAY-40:000001733000000'));
  assert.ok(!ownsKey('PAY-4', 'config'));
  assert.ok(!ownsKey('PAY-4', 'seed'));
});
