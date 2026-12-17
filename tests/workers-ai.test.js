import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../worker/src/router.js';
import { extractWorkersAIText, workersAIUsage } from '../worker/src/providers.js';
import { makeEnv, req } from './helpers.js';

const CODE = { 'X-Arena-Code': 'correct-horse' };
const M1 = '@cf/openai/gpt-oss-120b';
const M2 = '@cf/meta/llama-4-scout-17b-16e-instruct';
const cfg = (rounds = 5) => ({ rounds, seed: 'wai', red: { provider: 'workers-ai', model: M1 }, blue: { provider: 'workers-ai', model: M2 } });

// Fake `env.AI` binding. `script({ model, role, n })` returns the raw model output or throws.
function fakeAI(script) {
  const calls = [];
  return {
    calls,
    run: async (model, input) => {
      const role = input.messages[0].content.includes('RED TEAM') ? 'red' : 'blue';
      calls.push({ model, role, input });
      return script({ model, role, n: calls.length, input });
    },
  };
}
const answer = (role) => JSON.stringify(role === 'red'
  ? { action: 'RECON', target: '', reasoning: 'RED-PLAN-XYZ scouting' }
  : { action: 'MONITOR', target: '', reasoning: 'watching' });
const envWith = (ai, o = {}) => makeEnv({ AI: ai, WORKERS_AI_MODELS: `${M1},${M2}`, ...o });

async function create(env, config, headers = CODE) {
  const r = await handle(req('/api/battles', { method: 'POST', body: config, headers }), env);
  return { status: r.status, data: await r.json() };
}
async function step(env, id, token, headers = CODE) {
  const r = await handle(req(`/api/battles/${id}/step`, { method: 'POST', body: {}, headers: { ...headers, 'X-Battle-Token': token } }), env);
  return { status: r.status, data: await r.json() };
}

test('Workers AI output is read from every documented response shape', () => {
  assert.equal(extractWorkersAIText({ response: 'a' }), 'a');
  assert.equal(extractWorkersAIText({ response: { action: 'WAIT' } }), '{"action":"WAIT"}');
  assert.equal(extractWorkersAIText({ choices: [{ message: { content: 'b' } }] }), 'b');
  assert.equal(extractWorkersAIText({ output: [{ type: 'reasoning', content: [{ type: 'reasoning_text', text: 'think' }] }, { type: 'message', content: [{ type: 'output_text', text: 'c' }] }] }), 'c');
  assert.equal(extractWorkersAIText({ output_text: 'd' }), 'd');
  assert.equal(extractWorkersAIText({}), '');
  assert.deepEqual(workersAIUsage({ usage: { prompt_tokens: 10, completion_tokens: 3 } }), { input: 10, output: 3 });
  assert.deepEqual(workersAIUsage({ usage: { input_tokens: 7, output_tokens: 2 } }), { input: 7, output: 2 });
});

test('free open-model battle: Workers AI binding, separate contexts, $0 cost, honest labels', async () => {
  const ai = fakeAI(({ role }) => ({ response: answer(role), usage: { prompt_tokens: 800, completion_tokens: 60 } }));
  const env = envWith(ai);
  const c = await create(env, cfg());
  assert.equal(c.status, 201);
  const s = await step(env, c.data.battleId, c.data.token);
  assert.equal(s.status, 200);
  const h = s.data.battle.view.history[0];
  assert.equal(h.red.agent.source, 'llm');
  assert.equal(h.red.action, 'RECON');
  assert.ok(ai.calls.filter((x) => x.role === 'red').every((x) => x.model === M1));
  assert.ok(ai.calls.filter((x) => x.role === 'blue').every((x) => x.model === M2));
  assert.ok(ai.calls.filter((x) => x.role === 'blue').every((x) => !JSON.stringify(x.input).includes('RED-PLAN-XYZ')), 'blue never sees red reasoning');
  const u = s.data.battle.usage['workers-ai'];
  assert.equal(u.requests, 2);
  assert.equal(u.inputTokens, 1600);
  assert.equal(u.costUSD, 0);
  assert.equal(u.costKnown, true);
  assert.match(s.data.battle.labels.redLabel, /open model gpt-oss-120b \(Workers AI\)/);
});

test('Workers AI: free allocation exhausted → safe fallback, not retried', async () => {
  const ai = fakeAI(() => { throw new Error('4006: you have used up your daily free allocation of 10,000 neurons'); });
  const env = envWith(ai);
  const c = await create(env, cfg());
  const s = await step(env, c.data.battleId, c.data.token);
  assert.equal(s.status, 200);
  const h = s.data.battle.view.history[0];
  assert.equal(h.red.agent.source, 'fallback');
  assert.match(h.red.agent.error, /workers-ai:quota/);
  assert.equal(ai.calls.length, 2, 'one call per agent, no retry on quota');
});

test('Workers AI: transient model error is retried once', async () => {
  const ai = fakeAI(({ role, n }) => { if (role === 'red' && n === 1) throw new Error('InferenceUpstreamError'); return { response: answer(role) }; });
  const env = envWith(ai);
  const c = await create(env, cfg());
  const s = await step(env, c.data.battleId, c.data.token);
  assert.equal(s.data.battle.view.history[0].red.agent.attempts, 2);
  assert.equal(s.data.battle.view.history[0].red.agent.source, 'llm');
});

test('Workers AI: no access code needed, model allow-list enforced, binding required', async () => {
  const ai = fakeAI(({ role }) => ({ response: answer(role) }));
  const env = envWith(ai);
  const open = await create(env, cfg(), {});
  assert.equal(open.status, 201, 'free open models start without a code');
  const st = await step(env, open.data.battleId, open.data.token, {});
  assert.equal(st.status, 200);
  ai.calls.length = 0;
  // a battle that involves a paid provider still needs the code
  assert.equal((await create(env, { ...cfg(), blue: { provider: 'anthropic', model: 'claude-test-1' } }, {})).status, 401);
  assert.equal((await create(env, { ...cfg(), red: { provider: 'workers-ai', model: '@cf/vendor/not-listed' } })).data.error, 'red_model_not_allowed');
  assert.equal((await create(env, { ...cfg(), red: { provider: 'workers-ai', model: 'https://evil.example/x' } })).data.error, 'invalid_red_model');
  const noAI = makeEnv({ WORKERS_AI_MODELS: M1 });
  assert.equal((await create(noAI, cfg())).data.error, 'workers-ai_not_configured');
  assert.equal(ai.calls.length, 0);
});

test('Workers AI models are listed for the page and status reports the binding', async () => {
  const env = envWith(fakeAI(() => ({ response: '{}' })));
  const m = await (await handle(req('/api/models', { headers: CODE }), env)).json();
  assert.deepEqual(m.models['workers-ai'], [M1, M2]);
  assert.equal(m.defaults['workers-ai'], M1);
  const st = await (await handle(req('/api/status'), env)).json();
  assert.equal(st.providers['workers-ai'], true);
});

test('Workers AI: daily round cap stops free battles, paid models unaffected by it', async () => {
  const ai = fakeAI(({ role }) => ({ response: answer(role) }));
  const env = envWith(ai, { MAX_FREE_AI_ROUNDS_PER_DAY: '2' });
  const c = await create(env, cfg(10), {});
  assert.equal((await step(env, c.data.battleId, c.data.token, {})).status, 200);
  assert.equal((await step(env, c.data.battleId, c.data.token, {})).status, 200);
  const third = await step(env, c.data.battleId, c.data.token, {});
  assert.equal(third.status, 429);
  assert.equal(third.data.error, 'daily_free_ai_limit');
  assert.equal(ai.calls.length, 4, 'no model call after the cap');
  const again = await create(env, cfg(), {});
  assert.equal(again.data.error, 'daily_free_ai_limit');
  const st = await (await handle(req('/api/status'), env)).json();
  assert.equal(st.today.freeAiRounds, 2);
});

test('models: open models listed without code, paid lists only with code', async () => {
  const env = envWith(fakeAI(() => ({ response: '{}' })));
  const anon = await (await handle(req('/api/models'), env)).json();
  assert.deepEqual(anon.models['workers-ai'], [M1, M2]);
  assert.deepEqual(anon.models.anthropic, []);
  assert.equal(anon.paidAccess, false);
  const auth = await (await handle(req('/api/models', { headers: CODE }), env)).json();
  assert.deepEqual(auth.models.anthropic, ['claude-test-1']);
});
