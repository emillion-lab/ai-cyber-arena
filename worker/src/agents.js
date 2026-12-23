// Agent controllers. Each agent gets ONLY its own observation (built by the engine) and its
// own bounded memory. Model output is parsed as data, validated against a strict schema and,
// if still invalid after one retry, replaced by a safe WAIT fallback.

import { decisionSchema, parseDecision } from '../../shared/schema.js';
import { buildPrompt } from '../../shared/prompt.js';
import { demoRed, demoBlue } from '../../shared/demo-agents.js';
import { callAnthropic, callOpenAI, callWorkersAI, callBgGPT } from './providers.js';

export { buildPrompt };

const PROVIDERS = { anthropic: callAnthropic, openai: callOpenAI, 'workers-ai': callWorkersAI, bggpt: callBgGPT };

/**
 * Ask one agent for a decision.
 * Returns { proposal:{action,target,reasoning}, source:'llm'|'fallback'|'demo', usage:{input,output,requests}, attempts, error }
 */
export async function decide({ role, agent, observation, env, cfg, signal, fetchImpl, extra, userKeys }) {
  if (agent.provider === 'demo') {
    const proposal = role === 'red' ? demoRed(observation, agent.model) : demoBlue(observation, agent.model);
    return { proposal, source: 'demo', usage: { input: 0, output: 0, requests: 0 }, attempts: 0, error: null };
  }
  const call = PROVIDERS[agent.provider];
  // key:'user' → the visitor's own key for this request only; otherwise the Worker secret
  const keys = agent.key === 'user' ? (userKeys || {}) : { anthropic: env.ANTHROPIC_API_KEY, openai: env.OPENAI_API_KEY, bggpt: env.BGGPT_API_KEY };
  const apiKey = keys[agent.provider];
  const { system, user } = buildPrompt(role, observation, extra);
  const usage = { input: 0, output: 0, requests: 0 };
  const learn = !!(extra && extra.learning && extra.learning[role] !== 'off');
  let lastError = null;
  let prompt = user;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      usage.requests += 1;
      const out = await call({
        apiKey, ai: env.AI, model: agent.model, system, user: prompt, maxTokens: cfg.maxTokensPerRequest,
        schema: decisionSchema(role, learn), signal, timeoutMs: cfg.requestTimeoutMs, fetchImpl,
      });
      usage.input += out.usage.input;
      usage.output += out.usage.output;
      const parsed = parseDecision(role, out.text, learn);
      if (parsed.ok) return { proposal: parsed.value, source: 'llm', usage, attempts: attempt, error: null };
      lastError = `invalid_output:${parsed.errors.join('|')}`;
      prompt = `${user}\n\nYour previous reply was rejected by the schema validator (${parsed.errors.join(', ')}). Reply with ONLY the JSON object using an action ID from the catalog.`;
    } catch (e) {
      if (e && e.usage) { usage.input += e.usage.input; usage.output += e.usage.output; }
      lastError = e && e.message ? e.message : 'provider_error';
      if (e && e.kind === 'aborted') throw e;
      if (!(e && e.retryable)) break;
      // a rate limit (BgGPT: 20 requests per minute) clears after a short pause, not at once
      if (e.status === 429 && attempt < 2) await new Promise((r) => setTimeout(r, 3000));
    }
  }
  return {
    proposal: { action: 'WAIT', target: '', reasoning: `[fallback] ${lastError}` },
    source: 'fallback', usage, attempts: usage.requests, error: lastError,
  };
}
