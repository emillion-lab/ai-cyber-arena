// Battle Durable Object logic (authoritative battle state lives here, never in the browser).
// One object per battle. Rounds are atomic: a round is computed on a copy of the state and
// committed only when both agents have decided, so STOP/abort never leaves half a round.

import {
  createBattle, startRound, applyRed, applyBlue, redObservation, blueObservation,
  spectatorView, forceFinish, historyToCSV,
} from '../../shared/arena.js';
import { setLesson } from '../../shared/learning.js';
import { decide } from './agents.js';
import { readConfig, costUSD, worstCaseStep, serverView } from './config.js';
import { audit } from './security.js';

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
const emptyUsage = () => ({ requests: 0, inputTokens: 0, outputTokens: 0, costUSD: 0, costKnown: true });

export class BattleCore {
  constructor(ctx, env, opts = {}) {
    this.ctx = ctx;
    this.env = env;
    this.fetchImpl = opts.fetchImpl; // tests inject a fake fetch
    this.busy = false;
    this.abort = null;
  }

  async load() { return this.ctx.storage.get('battle'); }
  async save(rec) { rec.updatedAt = Date.now(); await this.ctx.storage.put('battle', rec); }

  async fetch(request) {
    const path = new URL(request.url).pathname;
    const body = request.method === 'POST' ? await request.json() : {};
    try {
      if (path === '/init') return this.init(body);
      if (path === '/get') return this.get(body);
      if (path === '/step') return this.step(body);
      if (path === '/control') return this.control(body);
      return json({ error: 'not_found' }, 404);
    } catch (e) {
      audit('battle_error', { name: e && e.name, msg: e && e.message });
      return json({ error: 'internal_error' }, 500);
    }
  }

  async init({ id, config, tokenHash }) {
    if (await this.load()) return json({ error: 'exists' }, 409);
    const state = createBattle({ seed: config.seed, rounds: config.rounds, learning: config.learning, diary: config.diary, power: config.power, scenario: config.scenario, harmEUR: config.harmEUR });
    const rec = {
      id, config, tokenHash, state,
      status: 'ready', // ready | running | paused | stopped | finished
      createdAt: Date.now(), updatedAt: Date.now(),
      usage: { anthropic: emptyUsage(), openai: emptyUsage(), 'workers-ai': emptyUsage() },
      agentLog: [],
    };
    await this.save(rec);
    return json(publicRecord(rec));
  }

  async get({ tokenHash, format }) {
    const rec = await this.load();
    if (!rec) return json({ error: 'not_found' }, 404);
    if (rec.tokenHash !== tokenHash) return json({ error: 'forbidden' }, 403);
    if (format === 'csv') return json({ csv: historyToCSV(rec.state, labels(rec.config)) });
    return json(publicRecord(rec));
  }

  async control({ tokenHash, command }) {
    const rec = await this.load();
    if (!rec) return json({ error: 'not_found' }, 404);
    if (rec.tokenHash !== tokenHash) return json({ error: 'forbidden' }, 403);
    if (['stopped', 'finished'].includes(rec.status)) return json(publicRecord(rec));
    if (command === 'pause') rec.status = 'paused';
    else if (command === 'resume') rec.status = 'running';
    else if (command === 'stop') {
      rec.status = 'stopped';
      forceFinish(rec.state, 'stopped_by_user');
      if (this.abort) this.abort.abort(); // cancel in-flight provider requests
    } else return json({ error: 'bad_command' }, 400);
    await this.save(rec);
    audit('battle_control', { battle: rec.id.slice(0, 8), command });
    return json(publicRecord(rec));
  }

  async step({ tokenHash, dayBudget, userKeys }) {
    const cfg = readConfig(this.env);
    let rec = await this.load();
    if (!rec) return json({ error: 'not_found' }, 404);
    if (rec.tokenHash !== tokenHash) return json({ error: 'forbidden' }, 403);
    if (rec.status === 'paused') return json({ error: 'paused', battle: publicRecord(rec) }, 409);
    if (['stopped', 'finished'].includes(rec.status)) return json({ error: 'battle_over', battle: publicRecord(rec) }, 409);
    if (this.busy) return json({ error: 'round_in_progress' }, 409);

    const real = rec.config.red.provider !== 'demo' || rec.config.blue.provider !== 'demo';
    // backend limits: duration, per-battle tokens and cost, daily budget (passed in by the gate)
    const stopWith = async (reason) => {
      rec.status = 'finished';
      forceFinish(rec.state, reason);
      await this.save(rec);
      audit('battle_limit', { battle: rec.id.slice(0, 8), reason });
      return json({ error: reason, battle: publicRecord(rec) }, 429);
    };
    if (Date.now() - rec.createdAt > cfg.maxBattleMinutes * 60000) return stopWith('max_duration_reached');
    if (real) {
      if (cfg.aiDisabled) return stopWith('ai_disabled');
      const est = worstCaseStep(cfg, serverView(rec.config));
      const tok = totalTokens(rec, true);
      const usd = totalCost(rec).usd;
      if (tok + est.tokens > cfg.maxTokensPerBattle) return stopWith('battle_token_budget_exhausted');
      if (usd + est.usd > cfg.maxCostPerBattleUSD) return stopWith('battle_cost_budget_exhausted');
      if (dayBudget && dayBudget.ok === false) return stopWith(dayBudget.reason || 'daily_budget_exhausted');
    }

    this.busy = true;
    this.lastCost = 0;
    this.serverTokens = 0;
    this.abort = new AbortController();
    const signal = this.abort.signal;
    try {
      if (rec.status === 'ready') rec.status = 'running';
      const work = structuredClone(rec.state);
      startRound(work);
      const extra = { redWinDamage: work.redWinDamage, obsVersion: work.obsVersion, learning: work.learning, power: work.power };
      const t0 = Date.now();
      const red = await decide({ role: 'red', agent: rec.config.red, observation: redObservation(work), env: this.env, cfg, signal, fetchImpl: this.fetchImpl, extra, userKeys });
      const redMs = Date.now() - t0;
      this.account(rec, rec.config.red, red.usage, cfg);
      if (await this.wasStopped()) return this.stoppedResponse(rec);
      applyRed(work, red.proposal);
      const t1 = Date.now();
      const blue = await decide({ role: 'blue', agent: rec.config.blue, observation: blueObservation(work), env: this.env, cfg, signal, fetchImpl: this.fetchImpl, extra, userKeys });
      const blueMs = Date.now() - t1;
      this.account(rec, rec.config.blue, blue.usage, cfg);
      if (await this.wasStopped()) return this.stoppedResponse(rec);
      const round = applyBlue(work, blue.proposal);
      const meta = (d, a, ms) => ({ source: d.source, provider: a.provider, model: a.model, attempts: d.attempts, error: d.error, tokens: d.usage.input + d.usage.output, ms });
      const last = work.history[work.history.length - 1];
      last.red.agent = meta(red, rec.config.red, redMs);
      last.blue.agent = meta(blue, rec.config.blue, blueMs);
      setLesson(work, 'red', red.proposal.lesson);
      setLesson(work, 'blue', blue.proposal.lesson);
      // keep the latest control status (a pause may have arrived while we waited on a model)
      const fresh = await this.load();
      rec.state = work;
      rec.status = work.finished ? 'finished' : (fresh.status === 'paused' ? 'paused' : 'running');
      await this.save(rec);
      audit('round', { battle: rec.id.slice(0, 8), round: round.round, red: round.red.action, blue: round.blue.action, redSrc: red.source, blueSrc: blue.source });
      return json({ battle: publicRecord(rec), usageDelta: { tokens: this.serverTokens || 0, usd: this.lastCost || 0 } });
    } catch (e) {
      if (e && e.kind === 'aborted') return this.stoppedResponse(rec);
      throw e;
    } finally {
      this.busy = false;
      this.abort = null;
    }
  }

  async wasStopped() {
    const fresh = await this.load();
    return !fresh || fresh.status === 'stopped';
  }

  async stoppedResponse(rec) {
    const fresh = await this.load();
    // keep the usage we already paid for, discard the incomplete round
    fresh.usage = rec.usage;
    await this.save(fresh);
    return json({ error: 'battle_over', battle: publicRecord(fresh) }, 409);
  }

  account(rec, agent, usage, cfg) {
    if (agent.provider === 'demo' || !usage.requests) return;
    if (!rec.usage[agent.provider]) rec.usage[agent.provider] = emptyUsage();
    const u = rec.usage[agent.provider];
    u.requests += usage.requests;
    u.inputTokens += usage.input;
    u.outputTokens += usage.output;
    const c = costUSD(cfg, agent.model, usage.input, usage.output);
    u.costUSD += c.usd;
    if (!c.known) u.costKnown = false;
    if (agent.key === 'user') { u.userKey = true; return; } // billed to the visitor's own key, not the operator
    this.lastCost = (this.lastCost || 0) + c.usd;
    this.serverTokens = (this.serverTokens || 0) + usage.input + usage.output;
  }
}

export function totalTokens(rec, serverOnly = false) {
  return Object.values(rec.usage).filter((u) => !(serverOnly && u.userKey)).reduce((a, u) => a + u.inputTokens + u.outputTokens, 0);
}
export function totalCost(rec) {
  const us = Object.values(rec.usage);
  return { usd: us.reduce((a, u) => a + u.costUSD, 0), known: us.every((u) => u.costKnown || u.requests === 0) };
}

export function labels(config) {
  const l = (a) => (a.provider === 'demo' ? `DEMO-${a.model} (scripted)` : a.provider === 'workers-ai' ? `open model ${a.model.split('/').pop()} (Workers AI)` : `${a.provider}:${a.model}${a.key === 'user' ? ' (own key)' : ''}`);
  return { redLabel: l(config.red), blueLabel: l(config.blue) };
}

function publicRecord(rec) {
  return {
    id: rec.id,
    status: rec.status,
    config: rec.config,
    labels: labels(rec.config),
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
    usage: rec.usage,
    totals: { tokens: totalTokens(rec), costUSD: totalCost(rec).usd, costIsEstimate: true, costComplete: totalCost(rec).known },
    view: spectatorView(rec.state),
  };
}
