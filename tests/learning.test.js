import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createBattle, startRound, applyRed, applyBlue, redObservation, blueObservation, fingerprint } from '../shared/arena.js';
import { setLesson, cleanDiary, diaryEntries, collectLessons } from '../shared/learning.js';
import { handle } from '../worker/src/router.js';
import { reconstructTurns } from '../js/report.js';
import { makeEnv, req } from './helpers.js';
import { validateDecision, decisionSchema } from '../shared/schema.js';
import { buildPrompt } from '../shared/prompt.js';

const play = (s) => { startRound(s); applyRed(s, { action: 'RECON' }); applyBlue(s, { action: 'WAIT' }); };

test('learning is off by default and adds nothing', () => {
  const s = createBattle({ seed: 'l1', rounds: 5 });
  play(s);
  setLesson(s, 'blue', 'x');
  assert.equal(s.history[0].blue.lesson, undefined);
  assert.equal(blueObservation(s).lessonsFromThisBattle, undefined);
  assert.ok(!buildPrompt('blue', {}, { learning: s.learning }).system.includes('LEARNING IS ON'));
});

test('each side reads only its own notes; diary only in diary mode', () => {
  const s = createBattle({ seed: 'l1', rounds: 5, learning: { red: 'turn', blue: 'diary' }, diary: { red: ['r-old'], blue: ['b-old <x>'] } });
  play(s);
  setLesson(s, 'red', 'red note');
  setLesson(s, 'blue', 'blue note');
  const r = redObservation(s);
  const b = blueObservation(s);
  assert.deepEqual(r.lessonsFromThisBattle, ['red note']);
  assert.equal(r.notesFromEarlierBattles, undefined);
  assert.deepEqual(b.lessonsFromThisBattle, ['blue note']);
  assert.deepEqual(b.notesFromEarlierBattles, ['b-old x']);
  assert.equal(b.lastTurnOutcome.action, 'WAIT');
  assert.ok(buildPrompt('blue', b, { learning: s.learning }).system.includes('"lesson"'));
});

test('notes do not change the engine outcome', () => {
  const a = createBattle({ seed: 'l2', rounds: 5 });
  const b = createBattle({ seed: 'l2', rounds: 5, learning: { red: 'turn', blue: 'turn' } });
  play(a); play(b); setLesson(b, 'blue', 'n');
  assert.equal(fingerprint(a), fingerprint(b));
});

test('lesson field: allowed only when learning, never required to keep the turn', () => {
  const base = { action: 'WAIT', target: '', reasoning: 'r' };
  assert.equal(validateDecision('blue', { ...base, lesson: 'x' }).ok, false);
  assert.equal(validateDecision('blue', { ...base, lesson: 'x' }, true).value.lesson, 'x');
  assert.equal(validateDecision('blue', base, true).ok, true);
  assert.ok(decisionSchema('red', true).required.includes('lesson'));
});

test('diary is bounded and summarises the result', () => {
  assert.equal(cleanDiary({ blue: Array(30).fill('a'.repeat(999)) }).blue.length, 8);
  const lines = diaryEntries({ winner: 'blue', history: [{ blue: { lesson: 'isolate first' }, settled: 5, frozen: 7 }] }, 'blue');
  assert.equal(lines[0], 'isolate first');
  assert.match(lines[1], /you won/);
});

test('worker: the lesson of turn 1 reaches the same model on turn 2, and is exported', async () => {
  const seen = [];
  const ai = { run: async (model, input) => {
    const red = input.messages[0].content.includes('RED TEAM');
    seen.push({ red, text: input.messages.at(-1).content });
    return { response: JSON.stringify({ action: red ? 'RECON' : 'MONITOR', target: '', reasoning: 'r', lesson: red ? 'RED-NOTE' : 'BLUE-NOTE' }) };
  } };
  const M = '@cf/openai/gpt-oss-120b';
  const env = makeEnv({ AI: ai, WORKERS_AI_MODELS: M });
  const headers = { 'X-Arena-Code': 'correct-horse' };
  const body = { rounds: 5, seed: 'l3', red: { provider: 'workers-ai', model: M }, blue: { provider: 'workers-ai', model: M }, learning: { red: 'turn', blue: 'diary' }, diary: { blue: ['OLD-NOTE'] } };
  const c = await (await handle(req('/api/battles', { method: 'POST', body, headers }), env)).json();
  let battle;
  for (let i = 0; i < 2; i++) {
    const r = await handle(req(`/api/battles/${c.battleId}/step`, { method: 'POST', body: {}, headers: { ...headers, 'X-Battle-Token': c.token } }), env);
    battle = (await r.json()).battle;
  }
  const red2 = seen.filter((x) => x.red)[1].text;
  const blue2 = seen.filter((x) => !x.red)[1].text;
  assert.ok(red2.includes('RED-NOTE') && !red2.includes('BLUE-NOTE') && !red2.includes('OLD-NOTE'));
  assert.ok(blue2.includes('BLUE-NOTE') && blue2.includes('OLD-NOTE') && !blue2.includes('RED-NOTE'));
  const out = collectLessons([{ view: battle.view, config: battle.config, playedAt: 0 }], { done: [1], 'blue|x': ['n'] });
  assert.equal(out.lessons.length, 4);
  assert.deepEqual(Object.keys(out.diary), ['blue|x']);
  const rec = reconstructTurns({ view: battle.view, config: battle.config });
  assert.ok(rec.verified && rec.turns[1].blue.user.includes('BLUE-NOTE'));
});

test('the shared lesson file is valid, fits the limits and reaches the chosen side only', () => {
  const file = JSON.parse(readFileSync(new URL('../data/lessons.json', import.meta.url)));
  const clean = cleanDiary(file);
  assert.deepEqual(clean.blue, file.blue);
  assert.deepEqual(clean.red, file.red);
  const s = createBattle({ seed: 'l4', rounds: 5, learning: { red: 'off', blue: 'file' }, diary: clean });
  startRound(s);
  assert.equal(redObservation(s).notesFromEarlierBattles, undefined);
  applyRed(s, { action: 'RECON' });
  assert.deepEqual(blueObservation(s).notesFromEarlierBattles, file.blue);
});
