// Global gate (one Durable Object named "global"): per-IP rate limiting, daily token/cost/battle
// budgets and the emergency kill switch for every paid AI call. Uses Durable Object storage,
// not Workers KV, so it never consumes the account's KV write/list quota.

import { readConfig } from './config.js';

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
const today = () => new Date().toISOString().slice(0, 10);

export class GateCore {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.windows = new Map(); // ipHash -> { start, count }
  }

  async day() {
    const key = `day:${today()}`;
    return { key, val: (await this.ctx.storage.get(key)) || { tokens: 0, costUSD: 0, realBattles: 0, steps: 0, freeAiRounds: 0 } };
  }

  async fetch(request) {
    const path = new URL(request.url).pathname;
    const body = request.method === 'POST' ? await request.json() : {};
    const cfg = readConfig(this.env);

    if (path === '/rate') {
      const now = Date.now();
      const w = this.windows.get(body.ip) || { start: now, count: 0 };
      if (now - w.start > 60000) { w.start = now; w.count = 0; }
      w.count += 1;
      this.windows.set(body.ip, w);
      if (this.windows.size > 5000) this.windows.clear();
      if (w.count > cfg.rateLimitPerMinute) return json({ ok: false, retryAfter: Math.ceil((60000 - (now - w.start)) / 1000) });
      return json({ ok: true });
    }

    if (path === '/check') {
      const killed = await this.ctx.storage.get('kill');
      if (cfg.aiDisabled || killed) return json({ ok: false, reason: 'ai_disabled' });
      const { val } = await this.day();
      if (body.newBattle && val.realBattles >= cfg.maxRealBattlesPerDay) return json({ ok: false, reason: 'daily_battle_limit' });
      if (body.freeRound && (val.freeAiRounds || 0) >= cfg.maxFreeAiRoundsPerDay) return json({ ok: false, reason: 'daily_free_ai_limit' });
      if (val.tokens + (body.tokens || 0) > cfg.maxTokensPerDay) return json({ ok: false, reason: 'daily_token_budget_exhausted' });
      if (val.costUSD + (body.usd || 0) > cfg.maxCostPerDayUSD) return json({ ok: false, reason: 'daily_cost_budget_exhausted' });
      return json({ ok: true, today: val });
    }

    if (path === '/commit') {
      const { key, val } = await this.day();
      val.tokens += Math.max(0, body.tokens || 0);
      val.costUSD += Math.max(0, body.usd || 0);
      if (body.newBattle) val.realBattles += 1;
      if (body.step) val.steps += 1;
      if (body.freeRound) val.freeAiRounds = (val.freeAiRounds || 0) + 1;
      await this.ctx.storage.put(key, val);
      return json({ ok: true, today: val });
    }

    if (path === '/kill') {
      await this.ctx.storage.put('kill', !!body.on);
      return json({ ok: true, killed: !!body.on });
    }

    if (path === '/status') {
      const { val } = await this.day();
      return json({ killed: !!(await this.ctx.storage.get('kill')) || cfg.aiDisabled, today: val });
    }
    return json({ error: 'not_found' }, 404);
  }
}
