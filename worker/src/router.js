// HTTP API of the AI Cyber Arena Worker. Platform-independent so it can be tested in Node.

import { cleanPower, cleanScenario, cleanHarm } from '../../shared/arena.js';
import { cleanLearning, cleanDiary } from '../../shared/learning.js';
import { ROUND_OPTIONS } from '../../shared/arena.js';
import { readConfig, publicLimits, worstCaseStep, usesPaid, usesFreeAI, usesUserKey, serverView, BYOK_PROVIDERS } from './config.js';
import { checkAccessCode, checkAdmin, accessConfigured, randomToken, sha256Hex, ipHash, corsHeaders, originAllowed, audit, MODEL_ID_RE, WORKERS_AI_MODEL_RE, readUserKeys } from './security.js';
import { listModels, extractWorkersAIText, workersAIUsage } from './providers.js';

export const VERSION = '1.0.0';
const MAX_BODY = 16 * 1024;
const BATTLE_RE = /^\/api\/battles\/([a-f0-9]{64})(?:\/(step|control|export))?$/;

const modelCache = new Map(); // provider -> { at, list }
async function liveModels(provider, env, fetchImpl) {
  const hit = modelCache.get(provider);
  if (hit && Date.now() - hit.at < 10 * 60000 && hit.list.length) return hit.list;
  const key = { anthropic: env.ANTHROPIC_API_KEY, openai: env.OPENAI_API_KEY, bggpt: env.BGGPT_API_KEY }[provider];
  const list = (await listModels(provider, key, { fetchImpl })) || [];
  modelCache.set(provider, { at: Date.now(), list });
  return list;
}
export function _clearModelCache() { modelCache.clear(); }

async function allowedModels(provider, cfg, env, fetchImpl) {
  if (provider === 'workers-ai') return cfg.workersAiModels; // fixed operator list, no listing API needed
  const configured = { anthropic: cfg.anthropicModels, openai: cfg.openaiModels, bggpt: cfg.bggptModels }[provider] || [];
  if (configured.length) return configured;
  return liveModels(provider, env, fetchImpl);
}

function respond(request, cfg, data, status = 200, extra = {}) {
  const payload = status === 204 ? null : typeof data === 'string' ? data : JSON.stringify(data);
  return new Response(payload, {
    status,
    headers: {
      'content-type': typeof data === 'string' ? 'text/csv; charset=utf-8' : 'application/json',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...corsHeaders(request, cfg),
      ...extra,
    },
  });
}

async function readBody(request) {
  const len = Number(request.headers.get('content-length') || 0);
  if (len > MAX_BODY) return { error: 'body_too_large' };
  const text = await request.text();
  if (text.length > MAX_BODY) return { error: 'body_too_large' };
  if (!text) return { value: {} };
  try { return { value: JSON.parse(text) }; } catch { return { error: 'invalid_json' }; }
}

const doCall = (stub, path, body) => stub.fetch(new Request(`https://do${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
const gate = (env) => env.GATE.get(env.GATE.idFromName('global'));

function agentProviderAvailable(env) {
  return { anthropic: !!env.ANTHROPIC_API_KEY, openai: !!env.OPENAI_API_KEY, 'workers-ai': !!(env.AI && typeof env.AI.run === 'function'), bggpt: !!env.BGGPT_API_KEY, demo: true };
}

async function validateConfig(body, cfg, env, fetchImpl, userKeys = {}) {
  const rounds = Number(body.rounds || 10);
  if (!ROUND_OPTIONS.includes(rounds) || rounds > cfg.maxRounds) return { error: 'invalid_rounds' };
  const seed = String(body.seed || `seed-${Date.now()}`).replace(/[^A-Za-z0-9_.:\-]/g, '').slice(0, 64) || 'seed';
  const out = { rounds, seed, red: null, blue: null };
  const available = agentProviderAvailable(env);
  for (const role of ['red', 'blue']) {
    const a = body[role] || {};
    const provider = String(a.provider || '');
    const model = String(a.model || '');
    if (!['anthropic', 'openai', 'workers-ai', 'bggpt', 'demo'].includes(provider)) return { error: `invalid_${role}_provider` };
    const ownKey = a.key === 'user';
    if (ownKey && !BYOK_PROVIDERS.includes(provider)) return { error: `invalid_${role}_key_mode` };
    if (provider === 'demo') {
      if (!['alpha', 'beta'].includes(model)) return { error: `invalid_${role}_demo_policy` };
    } else if (ownKey) {
      // bring your own key: the visitor's key must be sent with this request; any model the key can use
      if (!userKeys[provider]) return { error: `${provider}_user_key_missing` };
      if (!MODEL_ID_RE.test(model)) return { error: `invalid_${role}_model` };
    } else {
      if (!available[provider]) return { error: `${provider}_not_configured` };
      if (!(provider === 'workers-ai' ? WORKERS_AI_MODEL_RE : MODEL_ID_RE).test(model)) return { error: `invalid_${role}_model` };
      const allowed = await allowedModels(provider, cfg, env, fetchImpl);
      if (!allowed.includes(model)) return { error: `${role}_model_not_allowed` };
    }
    out[role] = ownKey ? { provider, model, key: 'user' } : { provider, model };
  }
  if (out.red.provider === out.blue.provider && BYOK_PROVIDERS.includes(out.red.provider) && (out.red.key === 'user') !== (out.blue.key === 'user')) return { error: 'mixed_keys_same_provider' };
  out.real = out.red.provider !== 'demo' || out.blue.provider !== 'demo';
  out.power = cleanPower(body.power);
  out.scenario = cleanScenario(body.scenario);
  out.harmEUR = cleanHarm(body.harmEUR);
  out.learning = cleanLearning(body.learning);
  out.diary = cleanDiary(body.diary);
  return { value: out };
}

export async function handle(request, env, opts = {}) {
  const cfg = readConfig(env);
  const url = new URL(request.url);
  const path = url.pathname;
  const fetchImpl = opts.fetchImpl;

  if (request.method === 'OPTIONS') return respond(request, cfg, {}, originAllowed(request, cfg) ? 204 : 403);
  if (!originAllowed(request, cfg)) return respond(request, cfg, { error: 'origin_not_allowed' }, 403);
  if (path === '/api/health') return respond(request, cfg, { ok: true, version: VERSION });

  const ip = await ipHash(request, env);
  const rate = await (await doCall(gate(env), '/rate', { ip })).json();
  if (!rate.ok) {
    audit('rate_limited', { ip });
    return respond(request, cfg, { error: 'rate_limited', retryAfter: rate.retryAfter }, 429, { 'retry-after': String(rate.retryAfter) });
  }

  try {
    if (path === '/api/status' && request.method === 'GET') {
      const g = await (await gate(env).fetch(new Request('https://do/status'))).json();
      return respond(request, cfg, {
        version: VERSION,
        aiEnabled: !g.killed,
        accessControl: accessConfigured(env),
        bggptPublic: cfg.bggptPublic,
        providers: agentProviderAvailable(env),
        defaults: { anthropic: cfg.defaultAnthropicModel, openai: cfg.defaultOpenaiModel },
        limits: publicLimits(cfg),
        today: { tokens: g.today.tokens, costUSD: g.today.costUSD, realBattles: g.today.realBattles, freeAiRounds: g.today.freeAiRounds || 0 },
      });
    }

    if (path === '/api/models' && request.method === 'GET') {
      // Free open models are listed for everyone; paid provider lists only with the access code.
      const authorized = await checkAccessCode(request, env);
      const res = {};
      for (const p of ['anthropic', 'openai', 'workers-ai', 'bggpt']) {
        const allowedHere = p === 'workers-ai' || (p === 'bggpt' && cfg.bggptPublic) || authorized;
        res[p] = allowedHere && agentProviderAvailable(env)[p] ? await allowedModels(p, cfg, env, fetchImpl) : [];
      }
      return respond(request, cfg, { models: res, defaults: { anthropic: cfg.defaultAnthropicModel, openai: cfg.defaultOpenaiModel, 'workers-ai': cfg.workersAiModels[0] || '', bggpt: cfg.bggptModels[0] || '' }, source: { anthropic: cfg.anthropicModels.length ? 'configured' : 'provider_api', openai: cfg.openaiModels.length ? 'configured' : 'provider_api', 'workers-ai': 'configured', bggpt: cfg.bggptModels.length ? 'configured' : 'provider_api' }, paidAccess: authorized });
    }

    if (path === '/api/admin/kill' && request.method === 'POST') {
      if (!(await checkAdmin(request, env))) { audit('admin_denied', { ip }); return respond(request, cfg, { error: 'unauthorized' }, 401); }
      const b = await readBody(request);
      if (b.error) return respond(request, cfg, { error: b.error }, 400);
      const r = await (await doCall(gate(env), '/kill', { on: !!b.value.on })).json();
      audit('kill_switch', { on: !!b.value.on, ip });
      return respond(request, cfg, r);
    }

    if (path === '/api/admin/ai-probe' && request.method === 'POST') {
      if (!(await checkAdmin(request, env))) { audit('admin_denied', { ip }); return respond(request, cfg, { error: 'unauthorized' }, 401); }
      if (!agentProviderAvailable(env)['workers-ai']) return respond(request, cfg, { error: 'workers_ai_not_configured' }, 400);
      const out = {};
      for (const model of cfg.workersAiModels) {
        try {
          const r = await env.AI.run(model, { messages: [{ role: 'system', content: 'Reply with only this JSON: {"ok":true}' }, { role: 'user', content: 'ping' }], max_tokens: 400 });
          out[model] = { keys: r && typeof r === 'object' ? Object.keys(r) : typeof r, text: extractWorkersAIText(r).slice(0, 120), usage: workersAIUsage(r) };
        } catch (e) { out[model] = { error: String((e && e.message) || e).slice(0, 160) }; }
      }
      audit('ai_probe', { ip, models: cfg.workersAiModels.length });
      return respond(request, cfg, out);
    }

    if (path === '/api/byok/models' && request.method === 'POST') {
      // Lists the models the visitor's own key can use. Not cached, the key is not stored.
      const b = await readBody(request);
      if (b.error) return respond(request, cfg, { error: b.error }, 400);
      const provider = String(b.value.provider || '');
      if (!BYOK_PROVIDERS.includes(provider)) return respond(request, cfg, { error: 'invalid_provider' }, 400);
      const key = readUserKeys(request)[provider];
      if (!key) return respond(request, cfg, { error: `${provider}_user_key_missing` }, 400);
      let list = await listModels(provider, key, { fetchImpl });
      if (list === null) list = provider === 'bggpt' ? cfg.bggptModels : [];
      audit('byok_models', { ip, provider, count: list.length });
      if (!list.length) return respond(request, cfg, { error: 'user_key_rejected' }, 400);
      return respond(request, cfg, { provider, models: list });
    }

    if (path === '/api/battles' && request.method === 'POST') {
      const b = await readBody(request);
      if (b.error) return respond(request, cfg, { error: b.error }, 400);
      const v = await validateConfig(b.value, cfg, env, fetchImpl, readUserKeys(request));
      if (v.error) return respond(request, cfg, { error: v.error }, 400);
      const config = v.value;
      if (config.real) {
        if (usesPaid(config, cfg) && !(await checkAccessCode(request, env))) { audit('access_denied', { ip }); return respond(request, cfg, { error: 'unauthorized' }, 401); }
        const est = worstCaseStep(cfg, serverView(config));
        const chk = await (await doCall(gate(env), '/check', { newBattle: true, tokens: est.tokens, usd: est.usd, freeRound: usesFreeAI(config, cfg) })).json();
        if (!chk.ok) return respond(request, cfg, { error: chk.reason }, 429);
        await doCall(gate(env), '/commit', { newBattle: true });
      }
      const id = env.BATTLE.newUniqueId();
      const battleId = id.toString();
      const token = randomToken();
      const res = await doCall(env.BATTLE.get(id), '/init', { id: battleId, config, tokenHash: await sha256Hex(token) });
      const data = await res.json();
      audit('battle_created', { battle: battleId.slice(0, 8), ip, real: config.real, red: `${config.red.provider}:${config.red.model}`, blue: `${config.blue.provider}:${config.blue.model}`, rounds: config.rounds, ownKey: usesUserKey(config) });
      return respond(request, cfg, { battleId, token, battle: data }, res.status === 200 ? 201 : res.status);
    }

    const m = path.match(BATTLE_RE);
    if (m) {
      const [, battleId, action] = m;
      let id;
      try { id = env.BATTLE.idFromString(battleId); } catch { return respond(request, cfg, { error: 'not_found' }, 404); }
      const stub = env.BATTLE.get(id);
      const tokenHash = await sha256Hex(request.headers.get('X-Battle-Token') || '');

      if (!action && request.method === 'GET') {
        const r = await doCall(stub, '/get', { tokenHash });
        return respond(request, cfg, await r.json(), r.status);
      }
      if (action === 'export' && request.method === 'GET') {
        const r = await doCall(stub, '/get', { tokenHash, format: 'csv' });
        const d = await r.json();
        if (r.status !== 200) return respond(request, cfg, d, r.status);
        return respond(request, cfg, d.csv, 200, { 'content-disposition': `attachment; filename="battle-${battleId.slice(0, 8)}.csv"` });
      }
      if (action === 'control' && request.method === 'POST') {
        const b = await readBody(request);
        if (b.error) return respond(request, cfg, { error: b.error }, 400);
        const r = await doCall(stub, '/control', { tokenHash, command: String(b.value.command || '') });
        return respond(request, cfg, await r.json(), r.status);
      }
      if (action === 'step' && request.method === 'POST') {
        // look up the battle first to know whether paid calls are involved
        const cur = await doCall(stub, '/get', { tokenHash });
        const curData = await cur.json();
        if (cur.status !== 200) return respond(request, cfg, curData, cur.status);
        const real = curData.config.red.provider !== 'demo' || curData.config.blue.provider !== 'demo';
        const free = usesFreeAI(curData.config, cfg);
        let dayBudget = null;
        if (real) {
          if (usesPaid(curData.config, cfg) && !(await checkAccessCode(request, env))) { audit('access_denied', { ip, battle: battleId.slice(0, 8) }); return respond(request, cfg, { error: 'unauthorized' }, 401); }
          const est = worstCaseStep(cfg, serverView(curData.config));
          dayBudget = await (await doCall(gate(env), '/check', { tokens: est.tokens, usd: est.usd, freeRound: free })).json();
        }
        let userKeys;
        if (usesUserKey(curData.config)) {
          userKeys = readUserKeys(request);
          for (const r of ['red', 'blue']) {
            const a = curData.config[r];
            if (a.key === 'user' && !userKeys[a.provider]) return respond(request, cfg, { error: `${a.provider}_user_key_missing` }, 400);
          }
        }
        const r = await doCall(stub, '/step', { tokenHash, dayBudget, userKeys });
        const d = await r.json();
        if (real && d.usageDelta) await doCall(gate(env), '/commit', { tokens: d.usageDelta.tokens, usd: d.usageDelta.usd, step: true, freeRound: free });
        return respond(request, cfg, d, r.status);
      }
    }
    return respond(request, cfg, { error: 'not_found' }, 404);
  } catch (e) {
    audit('worker_error', { name: e && e.name, msg: e && e.message });
    return respond(request, cfg, { error: 'internal_error' }, 500);
  }
}
