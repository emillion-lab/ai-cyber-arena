import test from 'node:test';
import assert from 'node:assert/strict';
import { createBattle, startRound, applyRed, applyBlue, cleanPower, fingerprint } from '../shared/arena.js';
import { buildPrompt } from '../shared/prompt.js';

const run = (power, seed) => {
  const s = createBattle({ seed, rounds: 10, power, obsVersion: 3 });
  while (!s.finished) { startRound(s); applyRed(s, { action: s.round < 2 ? 'RECON' : s.round % 2 ? 'API_PROBE' : 'TRANSACTION_ANOMALY' }); applyBlue(s, { action: 'FREEZE_TRANSACTION' }); }
  return s;
};

test('strength is limited to the listed values and normal play is unchanged', () => {
  assert.equal(cleanPower(10), 10);
  assert.equal(cleanPower(1000), 1);
  assert.equal(fingerprint(run(1, 'p')), fingerprint(run(undefined, 'p')));
});

test('at x10 freezing every round no longer stops everything', () => {
  let normal = 0;
  let strong = 0;
  for (let i = 0; i < 40; i++) { normal += run(1, `p${i}`).stats.damage; strong += run(10, `p${i}`).stats.damage; }
  assert.equal(normal, 0);
  assert.ok(strong > 0);
});

test('both models are told the truth about the strong mode', () => {
  const blue = buildPrompt('blue', {}, { obsVersion: 3, power: 10 }).system;
  assert.ok(blue.includes('STRONG ATTACKER MODE x10') && !blue.includes('flagged or not'));
  assert.ok(buildPrompt('red', {}, { power: 3 }).system.includes('STRONG ATTACKER MODE x3'));
  assert.ok(!buildPrompt('red', {}, { power: 1 }).system.includes('STRONG'));
});
