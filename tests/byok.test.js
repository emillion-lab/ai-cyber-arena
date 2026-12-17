// Bring-your-own-key: the visitor's key is used per request, never stored, and needs no access code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../worker/src/router.js';
import { readUserKeys } from '../worker/src/security.js';
import { makeEnv, fakeProviders, req } from './helpers.js';

const AKEY = 'sk-ant-user0000000000000000000000';
const OKEY = 'sk-proj-user000000000000000000000000';
const KEYS = { 'X-User-Anthropic-Key': AKEY, 'X-User-OpenAI-Key': OKEY };
const good = (role) => (role === 'red' ? { action: 'RECON', target: '', reasoning: 'scout' } : { action: 'MONITOR', target: '', reasoning: 'watch' });
const byokCfg = { rounds: 5, seed: 'byok', red: { provider: 'anthropic', model: 'claude-any-model', key: 'user' }, blue: { provider: 'openai', model: 'gpt-any-model', key: 'user' } };

// No operator keys at all: BYOK must still work.
function setup() {
  const fp = fakeProviders(({ role }) => good(role));
  const env = makeEnv({ ANTHROPIC_API_KEY: undefined, OPENAI_API_KEY: undefined, ACCESS_CODE: 'correct-horse' }, { fetchImpl: fp.impl });
  return { fp, env };
}
const call = async (env, fp, path, o) => { const r = await handle(req(path, o), env, { fetchImpl: fp.impl }); return { status: r.status, data: await r.json() }; };

test('user keys are format-checked and read only from headers', () => {
  const r = new Request('https://x/', { headers: { 'X-User-Anthropic-Key': AKEY, 'X-User-OpenAI-Key': 'not-a-key' } });
  assert.deepEqual(readUserKeys(r), { anthropic: AKEY });
});

test('BYOK battle runs without access code or operator keys, uses the visitor key, stores nothing', async () => {
  const { fp, env } = setup();
  const c = await call(env, fp, '/api/battles', { method: 'POST', body: byokCfg, headers: KEYS });
  assert.equal(c.status, 201, JSON.stringify(c.data));
  assert.equal(c.data.battle.config.red.key, 'user');
  const s = await call(env, fp, `/api/battles/${c.data.battleId}/step`, { method: 'POST', body: {}, headers: { ...KEYS, 'X-Battle-Token': c.data.token } });
  assert.equal(s.status, 200, JSON.stringify(s.data));
  assert.equal(s.data.battle.view.history[0].red.agent.source, 'llm');
  const a = fp.calls.find((x) => x.provider === 'anthropic');
  const o = fp.calls.find((x) => x.provider === 'openai');
  assert.equal(a.headers['x-api-key'], AKEY);
  assert.equal(o.headers.Authorization, `Bearer ${OKEY}`);
  // the key is in no stored battle record and in no response
  for (const inst of env.BATTLE.instances.values()) {
    const dump = JSON.stringify([...inst.ctx.storage.m.values()]);
    assert.ok(!dump.includes(AKEY) && !dump.includes(OKEY));
  }
  assert.ok(!JSON.stringify(s.data).includes(AKEY));
  // operator daily budget is not charged for the visitor's tokens
  const st = await call(env, fp, '/api/status', {});
  assert.equal(st.data.today.tokens, 0);
});

test('BYOK step without the key is refused and does not advance', async () => {
  const { fp, env } = setup();
  const c = await call(env, fp, '/api/battles', { method: 'POST', body: byokCfg, headers: KEYS });
  const s = await call(env, fp, `/api/battles/${c.data.battleId}/step`, { method: 'POST', body: {}, headers: { 'X-Battle-Token': c.data.token } });
  assert.equal(s.status, 400);
  assert.equal(s.data.error, 'anthropic_user_key_missing');
  assert.equal(fp.calls.length, 0);
});

test('BYOK create without the key fails; mixing own and operator key on one provider is refused', async () => {
  const { fp, env } = setup();
  const r1 = await call(env, fp, '/api/battles', { method: 'POST', body: byokCfg, headers: { 'X-User-OpenAI-Key': OKEY } });
  assert.equal(r1.data.error, 'anthropic_user_key_missing');
  const env2 = makeEnv({}, { fetchImpl: fp.impl });
  const mixed = { ...byokCfg, blue: { provider: 'anthropic', model: 'claude-test-1' } };
  const r2 = await call(env2, fp, '/api/battles', { method: 'POST', body: mixed, headers: { ...KEYS, 'X-Arena-Code': 'correct-horse' } });
  assert.equal(r2.data.error, 'mixed_keys_same_provider');
  const bad = { ...byokCfg, red: { provider: 'workers-ai', model: '@cf/x/y', key: 'user' } };
  const r3 = await call(env, fp, '/api/battles', { method: 'POST', body: bad, headers: KEYS });
  assert.equal(r3.data.error, 'invalid_red_key_mode');
});

test('BYOK model list uses the visitor key and reports a rejected key', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push(init.headers);
    if (init.headers['x-api-key'] === AKEY) return new Response(JSON.stringify({ data: [{ id: 'claude-a' }, { id: 'claude-b' }] }), { status: 200 });
    return new Response('{}', { status: 401 });
  };
  const env = makeEnv({ ANTHROPIC_API_KEY: undefined }, { fetchImpl });
  const ok = await handle(req('/api/byok/models', { method: 'POST', body: { provider: 'anthropic' }, headers: KEYS }), env, { fetchImpl });
  assert.equal(ok.status, 200);
  assert.deepEqual((await ok.json()).models, ['claude-a', 'claude-b']);
  const bad = await handle(req('/api/byok/models', { method: 'POST', body: { provider: 'anthropic' }, headers: { 'X-User-Anthropic-Key': 'sk-ant-wrong00000000000000000000000' } }), env, { fetchImpl });
  assert.equal((await bad.json()).error, 'user_key_rejected');
});

test('CORS allows the BYOK headers', async () => {
  const env = makeEnv();
  const r = await handle(req('/api/status', { method: 'OPTIONS' }), env);
  assert.match(r.headers.get('Access-Control-Allow-Headers'), /X-User-Anthropic-Key/);
});
