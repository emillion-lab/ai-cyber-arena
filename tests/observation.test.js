import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBattle, startRound, applyRed, applyBlue, redObservation, blueObservation, spectatorView } from '../shared/arena.js';
import { buildPrompt } from '../shared/prompt.js';
import { reconstructTurns } from '../js/report.js';

const moves = [['RECON', 'MONITOR'], ['AUTH_PRESSURE', 'INVESTIGATE'], ['SESSION_ABUSE_TEST', 'WAIT'], ['TRANSACTION_ANOMALY', 'WAIT'], ['TRANSACTION_ANOMALY', 'FREEZE_TRANSACTION']];
function play(seed, version) {
  const s = createBattle({ seed, rounds: 10, obsVersion: version || 3 }); // the rules before the real-life layer
  const seen = [];
  for (const [red, blue] of moves) {
    startRound(s);
    const r = redObservation(s);
    applyRed(s, { action: red });
    const b = blueObservation(s);
    applyBlue(s, { action: blue });
    seen.push({ r: structuredClone(r), b: structuredClone(b) });
  }
  startRound(s);
  return { s, seen, red: redObservation(s) };
}
// a seed where login pressure and session takeover both work, so transfers happen
const seed = Array.from({ length: 200 }, (_, i) => `obs${i}`).find((x) => { const h = play(x).s.history; return h[3].settled > 0 && h[4].frozen > 0; });

test('a frozen transfer is never shown as pending or successful; a completed one says it is counted', () => {
  const g = play(seed);
  assert.match(g.red.lastResult.detail, /FROZEN/);
  assert.equal(g.red.lastResult.success, false);
  assert.equal(g.red.memory.recentActions.at(-1).outcome, 'frozen_by_defender');
  assert.equal(g.red.memory.successfulStrategies.TRANSACTION_ANOMALY, 1);
  assert.match(g.seen[4].r.lastResult.detail, /completed\. It is already included/);
  assert.ok(!JSON.stringify(g.red).includes('Pending'));
});

test('blue sees its investigation result and nothing about which other alerts were real', () => {
  const g = play(seed);
  assert.equal(g.seen[2].b.lastInvestigation.round, 2);
  assert.equal(g.seen[3].b.lastInvestigation, undefined);
  for (const { b } of g.seen) assert.ok(!('detectedThreatSignals' in b.memory));
  const all = g.s.history.slice(0, 4).flatMap((h) => h.alerts).length;
  assert.equal(Object.values(g.seen[4].b.memory.alertsSeenBySignal).reduce((a, n) => a + n, 0), all);
});

test('battles from before the change are replayed with the old description', () => {
  const old = play(seed, 1);
  assert.match(old.red.lastResult.detail, /^Pending/);
  const view = spectatorView(play(seed, 1).s);
  delete view.obsVersion; // exports made before the field existed
  view.history = view.history.slice(0, 5);
  const rec = reconstructTurns({ view: { ...view, fingerprint: spectatorView(play(seed, 1).s).fingerprint } });
  assert.ok(!rec.system.red.includes('do not add them again'));
  assert.ok(buildPrompt('red', {}, { obsVersion: 2 }).system.includes('do not add them again'));
});

test('a frozen transfer counts for the defender in the record and the numbers', async () => {
  const { replay, actionLog, computeMetrics, fingerprint } = await import('../shared/arena.js');
  const s = play(seed).s;
  const r5 = s.history[4];
  assert.equal(r5.red.success, false);
  assert.equal(r5.red.frozen, true);
  const old = play(seed, 2).s;
  assert.equal(old.history[4].red.success, true);
  assert.ok(computeMetrics(s).measured.attackSuccessRate < computeMetrics(old).measured.attackSuccessRate);
  const again = replay({ seed: s.seed, rounds: 10, obsVersion: 2 }, actionLog(old));
  assert.deepEqual(again.history.map((h) => h.red.success), old.history.map((h) => h.red.success));
});

test('lessons show the path to the money and a different move that would have stopped it', async () => {
  const { lessons, buildData, addToHistory } = await import('../js/report.js');
  const { replay, actionLog } = await import('../shared/arena.js');
  const view = spectatorView(replay({ seed, rounds: 10, obsVersion: 3 }, actionLog(play(seed).s)));
  const snap = { view, config: { red: { provider: 'demo', model: 'alpha' }, blue: { provider: 'demo', model: 'alpha' } }, status: 'stopped' };
  const l = lessons(snap);
  assert.equal(l.verified, true);
  assert.equal(l.path.at(-1).attack, 'TRANSACTION_ANOMALY');
  assert.ok(l.whatIf.length && l.whatIf[0].stolen < l.stolen);
  const turn = buildData(addToHistory([], snap, 1)).battles[0].turns.find((t) => t.round === 5 && t.role === 'red');
  assert.equal(turn.outcome.success, false);
  assert.equal(turn.outcome.frozenByDefender, true);
});
