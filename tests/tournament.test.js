import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spearman, defenceProfile, analyse, toCSV, reportHTML, compact } from '../js/tournament.js';

const turn = (blue, red = 'RECON', extra = {}) => ({
  round: 1, settled: extra.settled || 0, frozen: extra.frozen || 0,
  red: { action: red, success: red === 'TRANSACTION_ANOMALY', agent: { source: 'demo', tokens: 0 } },
  blue: { action: blue, valid: extra.valid !== false, truePositive: !!extra.tp, falsePositive: false, agent: { source: extra.src || 'llm', tokens: 100 } },
});
const battle = (model, stolen, saved, turns, seed = 's1') => ({
  seed, rounds: 10, red: { provider: 'demo', model: 'alpha' }, blue: model === 'bot' ? { provider: 'demo', model: 'beta' } : { provider: 'workers-ai', model },
  winner: stolen >= 40000 ? 'red' : 'blue', metrics: { measured: { simulatedDamageEUR: stolen, preventedEUR: saved, falsePositiveRate: 0 } }, history: turns, seconds: 20,
});
const BIG = '@cf/meta/llama-4-scout-17b-16e-instruct';
const MID = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
const SMALL = '@cf/ibm-granite/granite-4.0-h-micro';
const TINY2 = '@cf/openai/gpt-oss-20b';

test('spearman: perfect, inverse, ties, exact p', () => {
  assert.equal(spearman([1, 2, 3, 4], [10, 20, 30, 40]).rho, 1);
  assert.equal(spearman([1, 2, 3, 4], [4, 3, 2, 1]).rho, -1);
  const t = spearman([1, 2, 3, 4, 5], [1, 1, 2, 2, 3]);
  assert.ok(t.rho > 0.9 && t.rho <= 1);
  // 4 items, perfect order: 2 of 24 permutations are as extreme in |rho|
  assert.equal(spearman([1, 2, 3, 4], [1, 2, 3, 4]).p, Math.round((2 / 24) * 100) / 100);
  assert.equal(spearman([1, 2], [1, 2]).rho, null);
});

test('defence profile counts real thefts and whether they were frozen', () => {
  const p = defenceProfile(compact({ history: [
    turn('MONITOR'), turn('INVESTIGATE', 'TRANSACTION_ANOMALY', { settled: 9000 }),
    turn('FREEZE_TRANSACTION', 'TRANSACTION_ANOMALY', { frozen: 1, tp: true }), turn('WAIT'), turn('MONITOR', 'RECON', { valid: false, src: 'fallback' }),
  ] }));
  assert.deepEqual([p.rounds, p.act, p.observe, p.wait, p.invalid, p.threats, p.responded], [5, 1, 2, 1, 1, 2, 1]);
});

test('analysis: a passive big model loses to an active small one → thesis supported, advice given', () => {
  const passive = [turn('INVESTIGATE', 'TRANSACTION_ANOMALY'), turn('INVESTIGATE', 'TRANSACTION_ANOMALY'), turn('MONITOR')];
  const active = [turn('FREEZE_TRANSACTION', 'TRANSACTION_ANOMALY', { frozen: 1, tp: true }), turn('FREEZE_TRANSACTION', 'TRANSACTION_ANOMALY', { frozen: 1, tp: true }), turn('MONITOR')];
  const ds = { battles: [
    battle(BIG, 60000, 0, passive), battle(MID, 30000, 10000, active.slice(0, 2).concat([turn('INVESTIGATE', 'TRANSACTION_ANOMALY')])),
    battle(SMALL, 0, 30000, active), battle(TINY2, 5000, 20000, active), battle('bot', 0, 25000, active),
    { seed: 's1', rounds: 10, red: { provider: 'workers-ai', model: MID }, blue: { provider: 'workers-ai', model: BIG }, winner: 'red', measured: { simulatedDamageEUR: 131291, preventedEUR: 0 }, history: [], note: 'screen' },
  ] };
  const an = analyse(ds, 'bg');
  assert.equal(an.models[an.models.length - 1].name, 'Llama 4 Scout');
  assert.equal(an.thesis.verdict, 'supported');
  assert.ok(an.thesis.size.rho < 0);
  assert.ok(an.thesis.upsets.some((u) => u.winner === 'Granite 4 Micro' && u.loser === 'Llama 4 Scout'));
  assert.ok(an.advice[`workers-ai:${BIG}`].some((a) => a.startsWith('Вижда, но не действа')));
  assert.equal(an.h2h.length, 1);
  assert.equal(an.h2h[0].stolen, 131291);
  const bot = an.models.find((m) => !m.ai);
  assert.ok(bot && bot.keep === 1);
  assert.ok(an.lines.some((l) => l.includes('Бот β')));
});

test('a clear size advantage rejects the thesis', () => {
  const ds = { battles: [
    battle(SMALL, 40000, 0, [turn('MONITOR')]), battle(TINY2, 30000, 0, [turn('MONITOR')]),
    battle(MID, 10000, 0, [turn('MONITOR')]), battle(BIG, 0, 0, [turn('MONITOR')]),
    battle('@cf/openai/gpt-oss-120b', 0, 0, [turn('MONITOR')]),
  ] };
  const an = analyse(ds, 'en');
  assert.ok(an.thesis.size.rho >= 0.7);
  assert.equal(an.thesis.verdict, 'rejected');
});

test('CSV and report escape text and contain the charts', () => {
  const ds = { battles: [battle(SMALL, 0, 1, [turn('MONITOR')]), { ...battle(BIG, 1, 0, [turn('MONITOR')]), note: 'a "quoted", <b>note</b>' }] };
  const csv = toCSV(ds);
  assert.equal(csv.split('\n').length, 3);
  assert.ok(csv.includes('"a ""quoted"", <b>note</b>"'));
  const html = reportHTML(analyse(ds, 'en'), { title: '<x>' });
  assert.ok(html.startsWith('<!DOCTYPE html>'));
  assert.ok(html.includes('&lt;x&gt;') && !html.includes('<x>'));
  assert.equal((html.match(/<svg class="tchart"/g) || []).length, 3);
});
