import test from 'node:test';
import assert from 'node:assert/strict';
import { createBattle, startRound, applyRed, applyBlue, redObservation, blueObservation, OBS_VERSION } from '../shared/arena.js';
import { demoRed, demoBlue } from '../shared/demo-agents.js';
import { insights } from '../shared/insights.js';

function play(cfg, blue) {
  const s = createBattle(cfg);
  while (!s.finished) {
    startRound(s);
    applyRed(s, demoRed(redObservation(s), 'alpha'));
    applyBlue(s, blue ? blue(s) : demoBlue(blueObservation(s), 'alpha'));
  }
  return s;
}
const shown = (cfg) => {
  let made = 0; let seen = 0;
  for (let i = 0; i < 60; i++) {
    const x = insights({ history: play({ ...cfg, seed: `v-${i}` }).history });
    made += x.fraudMade; seen += x.fraudShown;
  }
  return seen / made;
};

test('v5: a x10 attacker no longer makes the queue blind', () => {
  assert.equal(OBS_VERSION, 5);
  const now = shown({ power: 10 });
  const before = shown({ power: 10, obsVersion: 4 });
  assert.ok(now > 0.22 && now < 0.45, `now ${now}`);
  assert.ok(now - before > 0.08, `before ${before}, now ${now}`);
});

test('v5: verification follows the order the defender gave', () => {
  const s = createBattle({ seed: 'order', scenario: 'night' }); // the night shift can call only 2
  startRound(s);
  applyRed(s, { action: 'WAIT' });
  const pay = (id, fraud) => ({ id, amount: 1000, round: s.round, sources: [], fraud, scam: false, instant: false, newPayee: true, nameMatch: false, risk: 0.5 });
  s.current.queue = [pay('P1', false), pay('P2', false), pay('P3', true), pay('P4', true)];
  applyBlue(s, { action: 'VERIFY_PAYMENTS', target: 'P4,P3,P1' });
  assert.equal(s.stats.honestChecked, 0, 'the honest third choice must be left out');
});

test('insights name the attack that took the money and the unused warning', () => {
  for (let i = 0; i < 40; i++) {
    const s = createBattle({ seed: `w-${i}`, power: 10 });
    while (!s.finished) { startRound(s); applyRed(s, { action: s.red.intel ? 'SOCIAL_ENGINEERING' : 'RECON' }); applyBlue(s, { action: 'WAIT' }); }
    if (!s.stats.damage) continue;
    const x = insights({ history: s.history });
    assert.equal(x.money[0].attack, 'SOCIAL_ENGINEERING');
    assert.equal(x.money[0].stolen, s.stats.damage);
    assert.ok(x.habits.some((h) => h.code === 'never_warned'));
    return;
  }
  assert.fail('no scam ever worked');
});
