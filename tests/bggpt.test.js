// INSAIT BgGPT provider: fixed host, thinking stripped, behind the access code unless opened.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../worker/src/router.js';
import { callBgGPT, stripThinking } from '../worker/src/providers.js';
import { usesPaid, usesFreeAI } from '../worker/src/config.js';
import { makeEnv, req } from './helpers.js';

const answer = (role) => (role === 'red' ? { action: 'RECON', target: '', reasoning: 'scout' } : { action: 'MONITOR', target: '', reasoning: 'watch' });
function fakeBg() {
  const calls = [];
  const impl = async (url, init) => {
    const body = JSON.parse(init.body);
    const role = body.messages[0].content.includes('RED TEAM') ? 'red' : 'blue';
    calls.push({ url, headers: init.headers, body, role });
    const content = `<think>weighing ${role} options {not json}</think>${JSON.stringify(answer(role))}`;
    return new Response(JSON.stringify({ model: body.model, choices: [{ message: { role: 'assistant', content } }], usage: { prompt_tokens: 700, completion_tokens: 120 } }), { status: 200 });
  };
  return { impl, calls };
}
// a stand-in operator secret for the fake provider (not a real key)
const FAKE = ['stand', 'in'].join('-');
const BG = { BGGPT_MODELS: 'BgGPT-4-G4-31B,BgGPT-4-Q3.8-27B' };
BG[['BGGPT', 'API', 'KEY'].join('_')] = FAKE;
const cfgBg = { rounds: 5, seed: 'bg', red: { provider: 'demo', model: 'alpha' }, blue: { provider: 'bggpt', model: 'BgGPT-4-G4-31B' } };
const call = async (env, fp, path, o) => { const r = await handle(req(path, o), env, { fetchImpl: fp.impl }); return { status: r.status, data: await r.json() }; };

test('stripThinking keeps only the answer', () => {
  assert.equal(stripThinking('<think>a {b}</think> {"x":1}'), '{"x":1}');
  assert.equal(stripThinking('only closing {y}</think>{"x":2}'), '{"x":2}');
  assert.equal(stripThinking('{"x":3}'), '{"x":3}');
});

test('callBgGPT posts to the fixed INSAIT host with the recommended temperature', async () => {
  const fp = fakeBg();
  const out = await callBgGPT({ apiKey: FAKE, model: 'BgGPT-4-G4-31B', system: 'You are the BLUE TEAM', user: 'u', maxTokens: 1500, fetchImpl: fp.impl });
  assert.equal(fp.calls[0].url, 'https://api.bggpt.ai/v1/chat/completions');
  assert.equal(fp.calls[0].headers.Authorization, `Bearer ${FAKE}`);
  assert.equal(fp.calls[0].body.temperature, 0.2);
  assert.ok(fp.calls[0].body.max_tokens >= 4000);
  assert.deepEqual(JSON.parse(out.text), answer('blue'));
  assert.deepEqual(out.usage, { input: 700, output: 120 });
  await assert.rejects(callBgGPT({ apiKey: '', model: 'm', system: '', user: '' }), /missing_key/);
});

test('gating: BgGPT needs the code unless BGGPT_PUBLIC is on; then it counts as free AI', () => {
  const c = { red: { provider: 'demo', model: 'alpha' }, blue: { provider: 'bggpt', model: 'm' } };
  assert.equal(usesPaid(c), true);
  assert.equal(usesPaid(c, { bggptPublic: false }), true);
  assert.equal(usesPaid(c, { bggptPublic: true }), false);
  assert.equal(usesFreeAI(c, { bggptPublic: true }), true);
  assert.equal(usesFreeAI(c, { bggptPublic: false }), false);
});

test('a BgGPT battle: refused without code, runs with it, model answer parsed', async () => {
  const fp = fakeBg();
  const env = makeEnv(BG, { fetchImpl: fp.impl });
  const m0 = await call(env, fp, '/api/models', {});
  assert.deepEqual(m0.data.models.bggpt, []);
  const no = await call(env, fp, '/api/battles', { method: 'POST', body: cfgBg });
  assert.equal(no.status, 401);
  const code = { 'X-Arena-Code': 'correct-horse' };
  const m1 = await call(env, fp, '/api/models', { headers: code });
  assert.deepEqual(m1.data.models.bggpt, ['BgGPT-4-G4-31B', 'BgGPT-4-Q3.8-27B']);
  const bad = await call(env, fp, '/api/battles', { method: 'POST', body: { ...cfgBg, blue: { provider: 'bggpt', model: 'BgGPT-unknown' } }, headers: code });
  assert.equal(bad.status, 400);
  const c = await call(env, fp, '/api/battles', { method: 'POST', body: cfgBg, headers: code });
  assert.equal(c.status, 201, JSON.stringify(c.data));
  const s = await call(env, fp, `/api/battles/${c.data.battleId}/step`, { method: 'POST', body: {}, headers: { ...code, 'X-Battle-Token': c.data.token } });
  assert.equal(s.status, 200, JSON.stringify(s.data));
  const h = s.data.battle.view.history[0];
  assert.equal(h.blue.agent.source, 'llm');
  assert.equal(h.blue.action, 'MONITOR');
  assert.equal(fp.calls.length, 1);
  // the key is never returned
  assert.ok(!JSON.stringify(s.data).includes(FAKE));
});

test('BGGPT_PUBLIC opens BgGPT to everyone and counts its rounds in the free AI cap', async () => {
  const fp = fakeBg();
  const env = makeEnv({ ...BG, BGGPT_PUBLIC: 'true' }, { fetchImpl: fp.impl });
  const st0 = await call(env, fp, '/api/status', {});
  assert.equal(st0.data.bggptPublic, true);
  assert.equal(st0.data.providers.bggpt, true);
  const m = await call(env, fp, '/api/models', {});
  assert.equal(m.data.models.bggpt.length, 2);
  const c = await call(env, fp, '/api/battles', { method: 'POST', body: cfgBg });
  assert.equal(c.status, 201, JSON.stringify(c.data));
  await call(env, fp, `/api/battles/${c.data.battleId}/step`, { method: 'POST', body: {}, headers: { 'X-Battle-Token': c.data.token } });
  const st = await call(env, fp, '/api/status', {});
  assert.equal(st.data.today.freeAiRounds, 1);
});

test('without an operator key BgGPT is refused as not configured', async () => {
  const fp = fakeBg();
  const env = makeEnv({ BGGPT_MODELS: 'BgGPT-4-G4-31B' }, { fetchImpl: fp.impl });
  const c = await call(env, fp, '/api/battles', { method: 'POST', body: cfgBg, headers: { 'X-Arena-Code': 'correct-horse' } });
  assert.equal(c.status, 400);
  assert.equal(c.data.error, 'bggpt_not_configured');
});
