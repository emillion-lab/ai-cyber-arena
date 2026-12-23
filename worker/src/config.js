// Runtime configuration from Worker vars/secrets. Every limit is enforced on the backend.

const list = (v) => String(v || '').split(',').map((s) => s.trim()).filter(Boolean);

export function readConfig(env) {
  const num = (k, d) => {
    const v = Number(env[k]);
    return Number.isFinite(v) && v > 0 ? v : d;
  };
  let pricing = {};
  try { pricing = env.PRICING_JSON ? JSON.parse(env.PRICING_JSON) : {}; } catch { pricing = {}; }
  return {
    aiDisabled: ['1', 'true', 'yes', 'on'].includes(String(env.AI_DISABLED || '').toLowerCase()),
    allowedOrigins: list(env.ALLOWED_ORIGINS),
    maxRounds: Math.min(50, num('MAX_ROUNDS', 50)),
    maxTokensPerRequest: num('MAX_TOKENS_PER_REQUEST', 1500),
    maxTokensPerBattle: num('MAX_TOKENS_PER_BATTLE', 300000),
    maxTokensPerDay: num('MAX_TOKENS_PER_DAY', 2000000),
    maxCostPerBattleUSD: num('MAX_COST_PER_BATTLE_USD', 2),
    maxCostPerDayUSD: num('MAX_COST_PER_DAY_USD', 10),
    maxBattleMinutes: num('MAX_BATTLE_MINUTES', 45),
    maxRealBattlesPerDay: num('MAX_REAL_BATTLES_PER_DAY', 40),
    maxFreeAiRoundsPerDay: num('MAX_FREE_AI_ROUNDS_PER_DAY', 150),
    rateLimitPerMinute: num('RATE_LIMIT_PER_MINUTE', 60),
    requestTimeoutMs: num('REQUEST_TIMEOUT_MS', 45000),
    estimatedInputTokens: num('ESTIMATED_INPUT_TOKENS', 2500),
    pricing, // { "<model-id>": { "input_per_mtok_usd": n, "output_per_mtok_usd": n } } — set by the operator, never invented
    anthropicModels: list(env.ANTHROPIC_MODELS),
    openaiModels: list(env.OPENAI_MODELS),
    workersAiModels: list(env.WORKERS_AI_MODELS),
    bggptModels: list(env.BGGPT_MODELS),
    // BgGPT runs on the operator's INSAIT key. Behind the access code unless the operator opens it.
    bggptPublic: ['1', 'true', 'yes', 'on'].includes(String(env.BGGPT_PUBLIC || '').toLowerCase()),
    defaultAnthropicModel: String(env.DEFAULT_ANTHROPIC_MODEL || ''),
    defaultOpenaiModel: String(env.DEFAULT_OPENAI_MODEL || ''),
  };
}

export function publicLimits(cfg) {
  return {
    maxRounds: cfg.maxRounds,
    maxTokensPerRequest: cfg.maxTokensPerRequest,
    maxTokensPerBattle: cfg.maxTokensPerBattle,
    maxTokensPerDay: cfg.maxTokensPerDay,
    maxCostPerBattleUSD: cfg.maxCostPerBattleUSD,
    maxCostPerDayUSD: cfg.maxCostPerDayUSD,
    maxBattleMinutes: cfg.maxBattleMinutes,
    maxFreeAiRoundsPerDay: cfg.maxFreeAiRoundsPerDay,
    rateLimitPerMinute: cfg.rateLimitPerMinute,
    pricingConfiguredFor: Object.keys(cfg.pricing),
  };
}

// Cost from real usage metadata and operator-supplied prices. Unknown price → known:false.
export function costUSD(cfg, model, inputTokens, outputTokens) {
  const p = cfg.pricing[model];
  // Workers AI on the Free plan: usage inside the daily Neuron allocation is free and requests
  // beyond it fail instead of being billed. An operator on Workers Paid sets PRICING_JSON.
  if (!p && String(model).startsWith('@cf/')) return { usd: 0, known: true, freeAllocation: true };
  if (!p || !Number.isFinite(p.input_per_mtok_usd) || !Number.isFinite(p.output_per_mtok_usd)) return { usd: 0, known: false };
  return { usd: (inputTokens * p.input_per_mtok_usd + outputTokens * p.output_per_mtok_usd) / 1e6, known: true };
}

export function worstCaseStep(cfg, config) {
  // two agents, up to two attempts each
  const calls = ['red', 'blue'].filter((r) => config[r].provider !== 'demo').length * 2;
  const tokens = calls * (cfg.maxTokensPerRequest + cfg.estimatedInputTokens);
  let usd = 0;
  for (const r of ['red', 'blue']) {
    if (config[r].provider === 'demo') continue;
    usd += costUSD(cfg, config[r].model, 2 * cfg.estimatedInputTokens, 2 * cfg.maxTokensPerRequest).usd;
  }
  return { tokens, usd };
}

// Paid = calls a provider that bills per token (Anthropic, OpenAI). Workers AI open models run
// inside Cloudflare's free daily allocation and need no access code; they have a daily round cap.
export const PAID_PROVIDERS = ['anthropic', 'openai'];
// Providers a visitor may use with their own key (kept in their tab, sent per request, never stored).
export const BYOK_PROVIDERS = ['anthropic', 'openai', 'bggpt'];
// An agent with key:'user' runs on the visitor's own API key (bring your own key): it is billed to
// the visitor, so it needs no access code and is not counted against the operator's budgets.
const serverPaid = (a) => PAID_PROVIDERS.includes(a.provider) && a.key !== 'user';
// BgGPT (operator key) needs the access code unless BGGPT_PUBLIC is on; then it counts like free AI.
const gatedBg = (a, cfg) => a.provider === 'bggpt' && a.key !== 'user' && !(cfg && cfg.bggptPublic);
export const usesPaid = (config, cfg) => serverPaid(config.red) || serverPaid(config.blue) || gatedBg(config.red, cfg) || gatedBg(config.blue, cfg);
export const usesUserKey = (config) => config.red.key === 'user' || config.blue.key === 'user';
// The part of a battle that runs on the operator's account (user-key agents count as free here).
export const serverView = (config) => ({
  ...config,
  red: config.red.key === 'user' ? { provider: 'demo', model: 'alpha' } : config.red,
  blue: config.blue.key === 'user' ? { provider: 'demo', model: 'alpha' } : config.blue,
});
const freeSide = (a, cfg) => a.provider === 'workers-ai' || (a.provider === 'bggpt' && !!(cfg && cfg.bggptPublic));
export const usesFreeAI = (config, cfg) => freeSide(config.red, cfg) || freeSide(config.blue, cfg);
