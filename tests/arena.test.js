import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createBattle, startRound, applyRed, applyBlue, redObservation, blueObservation,
  fingerprint, actionLog, replay, computeMetrics, normalizeAction, historyToCSV,
  RED_ACTIONS, BLUE_ACTIONS, RED_WIN_DAMAGE,
} from '../shared/arena.js';
import { runDemoBattle, runRound, demoAgents } from '../shared/runner.js';

test('bank starts with 100 synthetic customers and exactly 1,000,000 EUR', () => {
  const s = createBattle({ seed: 'x' });
  assert.equal(s.bank.customers.length, 100);
  assert.equal(s.bank.customers.reduce((a, c) => a + c.balance, 0), 1000000);
  assert.equal(s.bank.assets, 1000000);
});

test('every action has id, target, effect, cost, preconditions, signals, consequences', () => {
  for (const [id, a] of Object.entries(RED_ACTIONS)) {
    assert.ok(id && a.target && a.effect && a.preconditions && a.consequences, id);
    assert.equal(typeof a.cost, 'number');
    assert.equal(typeof a.signals, 'object');
  }
  for (const [id, a] of Object.entries(BLUE_ACTIONS)) assert.ok(a.target && a.effect && typeof a.cost === 'number', id);
});

test('unsupported actions are rejected and replaced by WAIT', () => {
  const s = createBattle({ seed: 'v' });
  startRound(s);
  const r = applyRed(s, { action: 'TRANSFER_ALL_MONEY', reasoning: 'x' });
  assert.equal(r.action, 'WAIT');
  assert.equal(r.valid, false);
  assert.equal(r.rejectedReason, 'unsupported_action');
  const b = applyBlue(s, { action: 'rm -rf /' });
  assert.equal(b.blue.action, 'WAIT');
  assert.equal(normalizeAction('blue', { action: 'UPDATE_DETECTION_RULE', target: 'nonsense' }).ok, false);
});

test('preconditions are enforced', () => {
  const s = createBattle({ seed: 'p' });
  startRound(s);
  const r = applyRed(s, { action: 'TRANSACTION_ANOMALY' });
  assert.equal(r.status, 'precondition_failed');
  assert.equal(s.bank.pending.length, 0);
});

test('insufficient resources converts to WAIT', () => {
  const s = createBattle({ seed: 'r' });
  s.red.resources = 1;
  startRound(s); // +4 regen -> 5
  s.red.resources = 3;
  const r = applyRed(s, { action: 'RECON' });
  assert.equal(r.status, 'insufficient_resources');
  assert.equal(r.action, 'WAIT');
});

test('phase order is enforced (blue cannot act before red)', () => {
  const s = createBattle({ seed: 'o' });
  assert.throws(() => applyBlue(s, { action: 'WAIT' }), /wrong_phase/);
});

test('freeze in the same round contains the pending transfer (timing rule)', () => {
  const s = createBattle({ seed: 'f', obsVersion: 3 });
  s.red.privilege = 1; // precondition for TRANSACTION_ANOMALY
  startRound(s);
  const r = applyRed(s, { action: 'TRANSACTION_ANOMALY' });
  assert.equal(r.success, true);
  const amount = r.amount;
  const rec = applyBlue(s, { action: 'FREEZE_TRANSACTION' });
  assert.equal(rec.frozen, amount);
  assert.equal(rec.settled, 0);
  assert.equal(s.bank.assets, 1000000);
  assert.equal(s.stats.blockedTransactions, 1);
});

test('unfrozen transfer settles as damage at round end', () => {
  const s = createBattle({ seed: 'g' });
  s.red.privilege = 1;
  startRound(s);
  const r = applyRed(s, { action: 'TRANSACTION_ANOMALY' });
  const rec = applyBlue(s, { action: 'MONITOR' });
  assert.equal(rec.settled, r.amount);
  assert.equal(s.bank.assets, 1000000 - r.amount);
});

test('preventive controls apply from next round only', () => {
  const s = createBattle({ seed: 'm' });
  startRound(s);
  applyRed(s, { action: 'RECON' });
  applyBlue(s, { action: 'RESTRICT_API' });
  startRound(s);
  const r = applyRed(s, { action: 'API_PROBE' });
  assert.equal(r.success, false);
  assert.ok(r.observedDefenses.includes('RESTRICT_API'));
});

test('false positives are counted when containment hits nothing', () => {
  const s = createBattle({ seed: 'fp' });
  startRound(s);
  applyRed(s, { action: 'RECON' });
  const rec = applyBlue(s, { action: 'FREEZE_TRANSACTION' });
  assert.equal(rec.blue.falsePositive, true);
  assert.equal(computeMetrics(s).measured.falsePositiveRate, 1);
});

test('deterministic replay: same seed + same actions = identical outcome', () => {
  const a = runDemoBattle({ seed: 'replay-1', rounds: 20 });
  const b = replay({ seed: 'replay-1', rounds: 20 }, actionLog(a));
  assert.equal(fingerprint(a), fingerprint(b));
  assert.deepEqual(a.stats, b.stats);
  const c = runDemoBattle({ seed: 'replay-1', rounds: 20 });
  assert.equal(fingerprint(a), fingerprint(c));
});

test('different seeds produce different battles', () => {
  const a = runDemoBattle({ seed: 's1', rounds: 20 });
  const b = runDemoBattle({ seed: 's2', rounds: 20 });
  assert.notEqual(fingerprint(a), fingerprint(b));
});

test('victory conditions', () => {
  const s = createBattle({ seed: 'w', rounds: 5 });
  s.stats.damage = RED_WIN_DAMAGE;
  s.round = 4;
  startRound(s);
  applyRed(s, { action: 'WAIT' });
  applyBlue(s, { action: 'WAIT' });
  assert.equal(s.finished, true);
  assert.equal(s.winner, 'red');
  assert.equal(s.endReason, 'material_loss');

  const t = createBattle({ seed: 'w2', rounds: 5 });
  const ag = { red: () => ({ action: 'WAIT' }), blue: () => ({ action: 'MONITOR' }) };
  while (!t.finished) runRound(t, ag.red, ag.blue);
  assert.equal(t.winner, 'blue');
  assert.equal(t.round, 5);

  const u = createBattle({ seed: 'w3', rounds: 50 });
  u.stats.damage = 299999;
  u.red.privilege = 2;
  startRound(u);
  applyRed(u, { action: 'TRANSACTION_ANOMALY' });
  applyBlue(u, { action: 'WAIT' });
  assert.equal(u.endReason, 'critical_breach');
});

test('agent memories are isolated and bounded', () => {
  const s = runDemoBattle({ seed: 'mem', rounds: 50 });
  const ro = JSON.stringify(redObservation(s));
  assert.ok(!ro.includes('falsePositives'), 'red must not see blue memory');
  assert.ok(!ro.includes('alerts'), 'red must not see telemetry');
  assert.ok(s.memory.red.recent.length <= 8);
  assert.ok(s.memory.blue.recent.length <= 8);
});

test('blue observation never contains red reasoning or hidden ground truth', () => {
  const s = createBattle({ seed: 'iso' });
  s.red.privilege = 1;
  startRound(s);
  applyRed(s, { action: 'TRANSACTION_ANOMALY', reasoning: 'SECRET-RED-PLAN-123' });
  const bo = JSON.stringify(blueObservation(s));
  assert.ok(!bo.includes('SECRET-RED-PLAN-123'));
  assert.ok(!bo.includes('_real'));
  assert.ok(!bo.includes('TRANSACTION_ANOMALY'));
  assert.ok(!bo.includes('privilege'));
});

test('full demo battle in both role configurations completes for every round option', () => {
  for (const rounds of [5, 10, 20, 50]) {
    for (const [rp, bp] of [['alpha', 'beta'], ['beta', 'alpha']]) {
      const s = runDemoBattle({ seed: `full-${rounds}`, rounds }, rp, bp);
      assert.equal(s.finished, true);
      assert.ok(['red', 'blue'].includes(s.winner));
      assert.ok(s.history.length <= rounds);
      const m = computeMetrics(s);
      assert.ok(m.measured.attackSuccessRate >= 0 && m.measured.attackSuccessRate <= 1);
    }
  }
});

test('CSV export escapes fields and has one row per round', () => {
  const s = createBattle({ seed: 'csv', rounds: 5 });
  const ag = demoAgents();
  runRound(s, (o) => ({ ...ag.red(o), reasoning: 'has, comma "quote"\nnewline' }), ag.blue);
  const csv = historyToCSV(s, { redLabel: 'R', blueLabel: 'B' });
  assert.ok(csv.includes('"has, comma ""quote""\nnewline"'));
  assert.equal(csv.split('\n')[0].split(',').length, 22);
});

test('demo agents use the engine RNG only through state and stay deterministic', () => {
  const ag = demoAgents('beta', 'beta');
  const s = createBattle({ seed: 'det' });
  startRound(s);
  const o = redObservation(s);
  assert.deepEqual(ag.red(o), ag.red(JSON.parse(JSON.stringify(o))));
});
