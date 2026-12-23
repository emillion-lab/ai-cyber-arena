import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBattle, spectatorView } from '../shared/arena.js';
import { runRound, demoAgents } from '../shared/runner.js';
import { addToHistory, selectBattles, reconstructTurns, findings, renderReport, buildData, HISTORY_LIMIT } from '../js/report.js';

function battle(seed, red = 'alpha', blue = 'alpha') {
  const state = createBattle({ seed, rounds: 10 });
  const ag = demoAgents(red, blue);
  while (!state.finished) runRound(state, ag.red, ag.blue);
  return { local: true, status: 'finished', config: { rounds: 10, seed, red: { provider: 'demo', model: red }, blue: { provider: 'demo', model: blue } }, view: spectatorView(state) };
}

test('replay rebuilds what each agent saw and verifies the fingerprint', () => {
  for (let i = 0; i < 20; i++) {
    const rec = reconstructTurns(battle(`s${i}`, i % 2 ? 'beta' : 'alpha'));
    assert.equal(rec.verified, true);
    assert.equal(rec.turns.length, 10);
  }
  const broken = battle('x');
  broken.view = { ...broken.view, fingerprint: '00000000' };
  assert.equal(reconstructTurns(broken).verified, false);
  assert.deepEqual(reconstructTurns(broken).turns, []);
});

test('history keeps one copy per battle, is capped, and groups by the two agents', () => {
  let list = addToHistory([], battle('a'), 1);
  list = addToHistory(list, battle('a'), 2);
  assert.equal(list.length, 1);
  list = addToHistory(list, battle('b', 'beta', 'alpha'), 3); // swapped pair counts as the same duel
  list = addToHistory(list, battle('c', 'alpha', 'beta'), 4);
  list = addToHistory(list, battle('d', 'beta', 'beta'), 5);
  assert.deepEqual(selectBattles(list, list[2]).map((b) => b.view.seed), ['b', 'c']);
  for (let i = 0; i < 30; i++) list = addToHistory(list, battle(`n${i}`), 10 + i);
  assert.equal(list.length, HISTORY_LIMIT);
  assert.deepEqual(selectBattles([], null), []);
});

test('a visible transfer that was not frozen is a mistake, an unflagged one is a limit', () => {
  const base = { red: { action: 'TRANSACTION_ANOMALY', status: 'ok' }, blue: { action: 'MONITOR', status: 'ok', detail: '' }, settled: 9000, frozen: 0 };
  const seen = findings([{ ...base, round: 1, alerts: [{ signal: 'txn_spike', _real: true }] }]);
  const blind = findings([{ ...base, round: 1, alerts: [] }]);
  assert.ok(seen.some((f) => f.code === 'missed_visible_fraud' && f.kind === 'mistake'));
  assert.ok(blind.some((f) => f.code === 'unflagged_fraud' && f.kind === 'limit'));
});

test('report escapes model text and the embedded data parses', () => {
  const b = battle('a');
  b.view.history[0].red.reasoning = '</script><img src=x onerror=alert(1)>';
  const list = addToHistory([], b, 1);
  for (const lang of ['bg', 'en']) {
    const html = renderReport(list, lang);
    assert.ok(!html.includes('<img src=x'));
    const json = html.match(/<script type="application\/json" id="arena-data">([\s\S]*?)<\/script>/)[1];
    const data = JSON.parse(json);
    assert.equal(data.battles[0].turns.length, 20);
    assert.equal(data.battles[0].turns[0].output.reasoning, b.view.history[0].red.reasoning);
    assert.ok(data.battles[0].turns[0].input.user.includes('<observation>'));
  }
  assert.equal(buildData(list).battles[0].observationsVerified, true);
});
