// Battle runners. LocalRunner = scripted demo entirely in the browser.
// RemoteRunner = real AI through the Cloudflare Worker (authoritative state on the server).

import { createBattle, spectatorView, forceFinish } from '../shared/arena.js';
import { runRound, demoAgents } from '../shared/runner.js';

export const label = (a) => {
  if (a.provider === 'demo') return `DEMO-${a.model} (scripted)`;
  if (a.provider === 'workers-ai') return `Open model · ${String(a.model).split('/').pop()} (Workers AI)`;
  return `${a.provider === 'anthropic' ? 'Claude' : 'GPT'} · ${a.model}${a.key === 'user' ? ' (your key)' : ''}`;
};

export class LocalRunner {
  constructor(config) {
    this.config = config;
    this.state = createBattle({ seed: config.seed, rounds: config.rounds, learning: config.learning, diary: config.diary, power: config.power, scenario: config.scenario, harmEUR: config.harmEUR });
    const ag = demoAgents(config.red.model, config.blue.model);
    this.agents = ag;
    this.status = 'ready';
    this.local = true;
  }
  async start() { return this.snapshot(); }
  async step() {
    if (['stopped', 'finished'].includes(this.status)) return this.snapshot();
    this.status = 'running';
    runRound(this.state, this.agents.red, this.agents.blue);
    const last = this.state.history[this.state.history.length - 1];
    last.red.agent = { source: 'demo', provider: 'demo', model: this.config.red.model, attempts: 0, tokens: 0 };
    last.blue.agent = { source: 'demo', provider: 'demo', model: this.config.blue.model, attempts: 0, tokens: 0 };
    if (this.state.finished) this.status = 'finished';
    return this.snapshot();
  }
  async control(cmd) {
    if (['stopped', 'finished'].includes(this.status)) return this.snapshot();
    if (cmd === 'pause') this.status = 'paused';
    if (cmd === 'resume') this.status = 'running';
    if (cmd === 'stop') { this.status = 'stopped'; forceFinish(this.state, 'stopped_by_user'); }
    return this.snapshot();
  }
  snapshot() {
    return {
      local: true, status: this.status, config: this.config,
      labels: { redLabel: label(this.config.red), blueLabel: label(this.config.blue) },
      usage: null, totals: { tokens: 0, costUSD: 0, costComplete: true }, view: spectatorView(this.state),
    };
  }
}

export class ArenaAPI {
  constructor(baseUrl, accessCode, userKeys) {
    this.base = String(baseUrl || '').trim().replace(/\/+$/, '');
    this.code = accessCode || '';
    this.userKeys = userKeys || null; // visitor's own API keys: memory only, sent per request
  }
  async req(path, { method = 'GET', body, token, timeoutMs = 30000 } = {}) {
    if (!/^https?:\/\//.test(this.base)) throw new Error('Worker URL is not set (AI SETTINGS).');
    const headers = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (this.code) headers['X-Arena-Code'] = this.code;
    if (token) headers['X-Battle-Token'] = token;
    if (this.userKeys && this.userKeys.anthropic) headers['X-User-Anthropic-Key'] = this.userKeys.anthropic;
    if (this.userKeys && this.userKeys.openai) headers['X-User-OpenAI-Key'] = this.userKeys.openai;
    if (this.userKeys && this.userKeys.bggpt) headers['X-User-BgGPT-Key'] = this.userKeys.bggpt;
    let res;
    try {
      res = await fetch(this.base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      throw new Error(e && e.name === 'TimeoutError' ? 'Worker request timed out.' : 'Cannot reach the Worker (network/CORS).');
    }
    const ct = res.headers.get('content-type') || '';
    const data = ct.includes('json') ? await res.json() : await res.text();
    return { status: res.status, data };
  }
  status() { return this.req('/api/status'); }
  models() { return this.req('/api/models'); }
  ownModels(provider) { return this.req('/api/byok/models', { method: 'POST', body: { provider } }); }
}

export class RemoteRunner {
  constructor(api, config, saved) {
    this.api = api;
    this.config = config;
    this.local = false;
    this.battleId = saved ? saved.battleId : null;
    this.token = saved ? saved.token : null;
    this.last = null;
  }
  wrap(battle) {
    this.last = { local: false, ...battle };
    this.status = battle.status;
    return this.last;
  }
  async start() {
    const r = await this.api.req('/api/battles', { method: 'POST', body: this.config });
    if (r.status !== 201) throw new Error(explain(r));
    this.battleId = r.data.battleId;
    this.token = r.data.token;
    return this.wrap(r.data.battle);
  }
  async load() {
    const r = await this.api.req(`/api/battles/${this.battleId}`, { token: this.token });
    if (r.status !== 200) throw new Error(explain(r));
    this.config = r.data.config;
    return this.wrap(r.data);
  }
  async step() {
    // a round = two model calls (+ possible retries), so allow a long timeout
    const r = await this.api.req(`/api/battles/${this.battleId}/step`, { method: 'POST', body: {}, token: this.token, timeoutMs: 240000 });
    if (r.data && r.data.battle) {
      const snap = this.wrap(r.data.battle);
      if (r.status !== 200 && !['battle_over', 'paused'].includes(r.data.error)) snap.notice = explain(r);
      return snap;
    }
    throw new Error(explain(r));
  }
  async control(command) {
    const r = await this.api.req(`/api/battles/${this.battleId}/control`, { method: 'POST', body: { command }, token: this.token });
    if (r.status !== 200) throw new Error(explain(r));
    return this.wrap(r.data);
  }
  snapshot() { return this.last; }
}

export function explain(r) {
  const e = r && r.data && r.data.error ? r.data.error : `HTTP ${r ? r.status : '?'}`;
  const map = {
    unauthorized: 'Access code missing or wrong (needed only for Claude/GPT).',
    rate_limited: 'Too many requests — slow down.',
    ai_disabled: 'Paid AI calls are disabled on the Worker (kill switch).',
    origin_not_allowed: 'This site is not in ALLOWED_ORIGINS of the Worker.',
    anthropic_not_configured: 'ANTHROPIC_API_KEY is not set on the Worker.',
    openai_not_configured: 'OPENAI_API_KEY is not set on the Worker.',
    daily_battle_limit: 'Daily battle limit reached.',
    daily_free_ai_limit: 'Free AI limit for today is used up (resets at 02:00 Sofia time). Demo still works.',
    daily_token_budget_exhausted: 'Daily token budget exhausted.',
    daily_cost_budget_exhausted: 'Daily cost budget exhausted.',
    battle_token_budget_exhausted: 'Battle token budget exhausted — battle ended.',
    battle_cost_budget_exhausted: 'Battle cost budget exhausted — battle ended.',
    max_duration_reached: 'Maximum battle duration reached — battle ended.',
    anthropic_user_key_missing: 'Your Anthropic key is missing (it is kept only until the page reloads). Enter it in “Your API key”, press Load models, then RESUME.',
    openai_user_key_missing: 'Your OpenAI key is missing (it is kept only until the page reloads). Enter it in “Your API key”, press Load models, then RESUME.',
    user_key_rejected: 'The provider rejected this key (wrong key, no credit, or no access).',
    mixed_keys_same_provider: 'Both sides use the same provider: use your key for both or for neither.',
  };
  return map[e] || `Worker error: ${e}`;
}
