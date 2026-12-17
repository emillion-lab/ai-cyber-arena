import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDecision } from '../shared/schema.js';

test('an unused target is dropped, not treated as an invalid answer', () => {
  const r = parseDecision('red', '{"action":"RECON","target":"bank","reasoning":"scout"}');
  assert.equal(r.ok, true);
  assert.equal(r.value.target, '');
  const b = parseDecision('blue', '{"action":"MONITOR","target":"everything","reasoning":"watch"}');
  assert.equal(b.ok, true);
  assert.equal(b.value.target, '');
});

test('a detection rule still needs a real signal as target', () => {
  assert.equal(parseDecision('blue', '{"action":"UPDATE_DETECTION_RULE","target":"nonsense","reasoning":"x"}').ok, false);
  const ok = parseDecision('blue', '{"action":"UPDATE_DETECTION_RULE","target":"txn_spike","reasoning":"x"}');
  assert.equal(ok.ok, true);
  assert.equal(ok.value.target, 'txn_spike');
});
