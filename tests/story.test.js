import { test } from 'node:test';
import assert from 'node:assert/strict';
import { upset, agentMeta, weightClass, MODEL_INFO } from '../js/story.js';

const wa = (model) => ({ provider: 'workers-ai', model });
const BIG = '@cf/openai/gpt-oss-120b';
const SMALL = '@cf/ibm-granite/granite-4.0-h-micro';
const OLD = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';

test('weight classes and fact line', () => {
  assert.equal(weightClass(MODEL_INFO[BIG]), 3);
  assert.equal(weightClass(MODEL_INFO[SMALL]), 1);
  assert.match(agentMeta(wa(BIG), 'bg'), /тежка категория · 117B \(5.1B активни\) · MoE/);
  assert.equal(agentMeta({ provider: 'demo', model: 'alpha' }, 'bg'), '');
});

test('upset is reported only when the lighter or older model wins', () => {
  const cfg = { red: wa(SMALL), blue: wa(BIG) };
  assert.equal(upset(cfg, 'red').kind, 'upsetSize');
  assert.equal(upset(cfg, 'blue'), null);
  assert.equal(upset({ red: wa(OLD), blue: wa(BIG) }, 'red').kind, 'upsetAge'); // same class, older wins
  assert.equal(upset({ red: wa(OLD), blue: wa('@cf/meta/llama-4-scout-17b-16e-instruct') }, 'red').kind, 'upsetAge');
  assert.equal(upset({ red: wa(SMALL), blue: { provider: 'demo', model: 'alpha' } }, 'red'), null);
});
