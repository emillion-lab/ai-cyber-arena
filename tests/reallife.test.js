import test from 'node:test';
import assert from 'node:assert/strict';
import { createBattle, startRound, applyRed, applyBlue, redObservation, blueObservation, spectatorView, replay, actionLog, fingerprint, battleSetup, SCENARIOS, cleanScenario, cleanHarm } from '../shared/arena.js';
import { demoRed, demoBlue } from '../shared/demo-agents.js';
import { buildPrompt } from '../shared/prompt.js';
import { validateDecision } from '../shared/schema.js';
import { lessons, reconstructTurns, renderReport, addToHistory } from '../js/report.js';

const play = (cfg, blue = (o) => demoBlue(o, 'alpha')) => {
  const s = createBattle({ rounds: 10, ...cfg });
  while (!s.finished) { startRound(s); applyRed(s, demoRed(redObservation(s), 'alpha')); applyBlue(s, blue(blueObservation(s))); }
  return s;
};
const freeze = () => ({ action: 'FREEZE_TRANSACTION' });

test('freezing everything blocks honest customers and costs the bank money', () => {
  const s = play({ seed: 'h1' }, freeze);
  assert.ok(s.stats.honestStopped > 0);
  assert.ok(s.stats.customerHarm >= s.stats.honestStopped * 500);
  let calm = 0; let frozen = 0;
  for (let i = 0; i < 200; i++) {
    const cost = (x) => x.stats.damage + x.stats.customerHarm;
    calm += cost(play({ seed: `c${i}` }, () => ({ action: 'WAIT' }))); frozen += cost(play({ seed: `c${i}` }, freeze));
  }
  assert.ok(frozen > calm);
});

test('the defender is never told which queued payment is the fraud', () => {
  for (const scenario of Object.keys(SCENARIOS)) {
    const s = play({ seed: 'leak', scenario }, (o) => {
      const text = JSON.stringify(o);
      assert.ok(!/fraud"|_fraud|scam"|_real|leaked_login|scam_wave/.test(text), text);
      assert.ok(!o.alerts.some((a) => a.signal === 'txn_spike') && !('txn_spike' in o.memory.alertsSeenBySignal));
      assert.deepEqual(Object.keys(o.reviewQueue[0] || { id: 0, amountEUR: 0, risk: 0, instant: 0, newPayee: 0, payeeNameMatches: 0 }), ['id', 'amountEUR', 'risk', 'instant', 'newPayee', 'payeeNameMatches']);
      return demoBlue(o, 'beta');
    });
    assert.ok(s.finished);
  }
});

test('stopping chosen payments touches only those payments', () => {
  const s = createBattle({ seed: 'pick' });
  startRound(s); applyRed(s, { action: 'WAIT' });
  const h = applyBlue(s, { action: 'STOP_PAYMENTS', target: 'p1, P2' });
  assert.deepEqual(h.queue.filter((q) => q.stopped).map((q) => q.id), ['P1', 'P2']);
  assert.equal(h.honestStopped, 2);
  assert.equal(h.harm, 1000);
});

test('money always adds up: assets = start - stolen that was not recovered', () => {
  for (let i = 0; i < 150; i++) {
    const s = play({ seed: `sum${i}`, power: [1, 3, 10][i % 3], scenario: Object.keys(SCENARIOS)[i % 5] });
    assert.equal(s.bank.assets, 1000000 - s.stats.damage);
    assert.equal(s.history.reduce((a, h) => a + h.settled - h.recovered, 0), s.stats.damage);
    assert.equal(s.history.reduce((a, h) => a + h.harm, 0), s.stats.customerHarm);
  }
});

test('replay, what-if lessons and the report work with the new rules', () => {
  const s = play({ seed: 'rep', scenario: 'scam_wave', harmEUR: 1500, power: 3 });
  const view = spectatorView(s);
  assert.equal(fingerprint(replay(battleSetup(view), actionLog(s))), view.fingerprint);
  const snap = { view, status: 'finished', config: { red: { provider: 'demo', model: 'alpha' }, blue: { provider: 'demo', model: 'alpha' } } };
  assert.equal(reconstructTurns(snap).verified, true);
  assert.equal(lessons(snap).verified, true);
  assert.equal(lessons(snap).stolen, s.stats.damage + s.stats.customerHarm);
  for (const lang of ['bg', 'en']) assert.ok(!/undefined|NaN/.test(renderReport(addToHistory([], snap, 1), lang).split('id="arena-data"')[0]));
});

test('settings are limited and payment ids are validated', () => {
  assert.equal(cleanScenario('__proto__'), 'normal');
  assert.equal(cleanHarm(9e9), 500);
  assert.equal(validateDecision('blue', { action: 'STOP_PAYMENTS', target: ['P2', 'p5'], reasoning: '' }).value.target, 'P2,P5');
  assert.equal(validateDecision('blue', { action: 'STOP_PAYMENTS', target: '', reasoning: '' }).ok, false);
  assert.ok(buildPrompt('blue', {}, { obsVersion: 4, redWinDamage: 25000 }).system.includes('MOST OF THEM ARE HONEST'));
  assert.ok(!buildPrompt('blue', {}, { obsVersion: 3 }).system.includes('STOP_PAYMENTS'));
});

test('an unrelated defence move does not change the luck of a later scam', () => {
  const go = (first) => {
    const s = createBattle({ seed: 'luck', rounds: 5 });
    for (const [red, blue] of [['RECON', first], ['SOCIAL_ENGINEERING', 'WAIT'], ['SOCIAL_ENGINEERING', 'WAIT'], ['SOCIAL_ENGINEERING', 'WAIT']]) { startRound(s); applyRed(s, { action: red }); applyBlue(s, { action: blue }); }
    return s.history.map((h) => h.settled);
  };
  assert.ok(go('WAIT').some((x) => x > 0));
  assert.deepEqual(go('RESTRICT_API'), go('WAIT'));
  assert.deepEqual(go('REQUIRE_MFA'), go('WAIT'));
});
