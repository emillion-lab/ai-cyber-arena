// In-memory fakes for Durable Objects and provider APIs, so the whole Worker runs in Node
// without Cloudflare or any API key.

import { BattleCore } from '../worker/src/battle-core.js';
import { GateCore } from '../worker/src/gate-core.js';

class MemStorage {
  constructor() { this.m = new Map(); }
  async get(k) { const v = this.m.get(k); return v === undefined ? undefined : structuredClone(v); }
  async put(k, v) { this.m.set(k, structuredClone(v)); }
}

function namespace(Core, env, opts) {
  const instances = new Map();
  let counter = 0;
  const idOf = (hex) => ({ hex, toString: () => hex });
  return {
    newUniqueId: () => idOf((++counter).toString(16).padStart(64, 'a')),
    idFromString: (s) => { if (!/^[a-f0-9]{64}$/.test(s)) throw new Error('bad id'); return idOf(s); },
    idFromName: (n) => idOf(Buffer.from(n).toString('hex').padEnd(64, '0').slice(0, 64)),
    get: (id) => {
      if (!instances.has(id.hex)) instances.set(id.hex, new Core({ storage: new MemStorage() }, env, opts));
      const inst = instances.get(id.hex);
      return { fetch: (req) => inst.fetch(req) };
    },
    instances,
  };
}

export function makeEnv(overrides = {}, opts = {}) {
  const env = {
    ALLOWED_ORIGINS: 'https://emillion-lab.github.io',
    ACCESS_CODE: 'correct-horse',
    ADMIN_TOKEN: 'admin-secret',
    ANTHROPIC_API_KEY: 'test-anthropic-key',
    OPENAI_API_KEY: 'test-openai-key',
    ANTHROPIC_MODELS: 'claude-test-1',
    OPENAI_MODELS: 'gpt-test-1',
    RATE_LIMIT_PER_MINUTE: '1000',
    ...overrides,
  };
  for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
  env.BATTLE = namespace(BattleCore, env, opts);
  env.GATE = namespace(GateCore, env, opts);
  return env;
}

// Fake provider endpoint. `script` decides per call what the "model" answers.
export function fakeProviders(script) {
  const calls = [];
  const impl = async (url, init) => {
    const body = JSON.parse(init.body);
    const provider = url.includes('anthropic') ? 'anthropic' : 'openai';
    const prompt = provider === 'anthropic' ? body.messages[0].content : body.input;
    const system = provider === 'anthropic' ? body.system : body.instructions;
    const role = system.includes('RED TEAM') ? 'red' : 'blue';
    calls.push({ url, provider, role, prompt, system, headers: init.headers, body });
    const out = await script({ provider, role, prompt, system, n: calls.length, signal: init.signal });
    if (out instanceof Response) return out;
    const text = typeof out === 'string' ? out : JSON.stringify(out);
    const payload = provider === 'anthropic'
      ? { model: body.model, content: [{ type: 'text', text }], usage: { input_tokens: 1000, output_tokens: 50 } }
      : { model: body.model, status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text }] }], usage: { input_tokens: 900, output_tokens: 40 } };
    return new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return { impl, calls };
}

export function req(path, { method = 'GET', body, headers = {}, origin = 'https://emillion-lab.github.io' } = {}) {
  const h = { 'CF-Connecting-IP': '203.0.113.7', ...headers };
  if (origin) h.Origin = origin;
  if (body !== undefined) h['content-type'] = 'application/json';
  return new Request(`https://arena.example.workers.dev${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
}
