import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../worker/src/router.js';
import { sha256Hex } from '../worker/src/security.js';
import { makeEnv, fakeProviders, req } from './helpers.js';

const good = (role) => ({ action: role === 'red' ? 'RECON' : 'MONITOR', target: '', reasoning: 'x' });
const realConfig = () => ({ rounds: 5, seed: 's', red: { provider: 'anthropic', model: 'claude-test-1' }, blue: { provider: 'openai', model: 'gpt-test-1' } });
const envWith = (fp, o) => makeEnv(o, { fetchImpl: fp.impl });
async function create(env, fetchImpl, config, headers) {
  const r = await handle(req('/api/battles', { method: 'POST', body: config, headers }), env, { fetchImpl });
  return { status: r.status, data: await r.json() };
}

test('access code and admin token can be configured as public SHA-256 digests', async () => {
  const fp = fakeProviders(({ role }) => good(role));
  const env = envWith(fp, { ACCESS_CODE: undefined, ADMIN_TOKEN: undefined, ACCESS_CODE_SHA256: await sha256Hex('hashed-code-123'), ADMIN_TOKEN_SHA256: await sha256Hex('hashed-admin-456') });
  assert.equal((await create(env, fp.impl, realConfig(), { 'X-Arena-Code': 'wrong' })).status, 401);
  assert.equal((await create(env, fp.impl, realConfig(), { 'X-Arena-Code': '' })).status, 401);
  assert.equal((await create(env, fp.impl, realConfig(), { 'X-Arena-Code': 'hashed-code-123' })).status, 201);
  const k = await handle(req('/api/admin/kill', { method: 'POST', body: { on: false }, headers: { 'X-Admin-Token': 'hashed-admin-456' } }), env);
  assert.equal(k.status, 200);
  const st = await (await handle(req('/api/status'), env)).json();
  assert.equal(st.accessControl, true);
  // a malformed digest never matches
  const env2 = envWith(fp, { ACCESS_CODE: undefined, ACCESS_CODE_SHA256: 'not-a-digest' });
  assert.equal((await create(env2, fp.impl, realConfig(), { 'X-Arena-Code': 'not-a-digest' })).status, 401);
});
