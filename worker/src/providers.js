// Provider adapters. Only two fixed HTTPS hosts (Anthropic, OpenAI) and the Cloudflare
// Workers AI binding are ever called; agents cannot choose URLs or models at runtime.
// Keys come from Worker secrets and are never logged or returned.

const ANTHROPIC_URL = 'https://api.anthropic.com/v1';
const OPENAI_URL = 'https://api.openai.com/v1';
// INSAIT BgGPT: OpenAI-compatible chat API at a fixed host (https://models.bggpt.ai/docs).
const BGGPT_URL = 'https://api.bggpt.ai/v1';

export class ProviderError extends Error {
  constructor(provider, kind, status) {
    super(`${provider}:${kind}${status ? ':' + status : ''}`);
    this.provider = provider;
    this.kind = kind; // timeout | http | network | empty | aborted | missing_key | quota | model_error
    this.status = status || null;
    this.retryable = kind === 'timeout' || kind === 'network' || kind === 'empty' || kind === 'model_error' || (kind === 'http' && (status === 429 || status >= 500));
  }
}

function withTimeout(signal, ms) {
  const t = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, t]) : t;
}

async function post(provider, url, headers, body, { signal, timeoutMs, fetchImpl }) {
  let res;
  try {
    res = await (fetchImpl || fetch)(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: withTimeout(signal, timeoutMs),
    });
  } catch (e) {
    if (signal && signal.aborted) throw new ProviderError(provider, 'aborted');
    if (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) throw new ProviderError(provider, 'timeout');
    throw new ProviderError(provider, 'network');
  }
  if (!res.ok) {
    // read and discard the body; never echo provider error bodies (they can contain request details)
    try { await res.text(); } catch { /* ignore */ }
    throw new ProviderError(provider, 'http', res.status);
  }
  return res.json();
}

export async function callAnthropic({ apiKey, model, system, user, maxTokens, signal, timeoutMs = 45000, fetchImpl }) {
  if (!apiKey) throw new ProviderError('anthropic', 'missing_key');
  const data = await post('anthropic', `${ANTHROPIC_URL}/messages`, {
    'x-api-key': apiKey,
    'anthropic-version': '2023-06-01',
  }, {
    model,
    max_tokens: maxTokens,
    system,
    messages: [{ role: 'user', content: user }],
  }, { signal, timeoutMs, fetchImpl });
  const text = (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  const usage = { input: data.usage?.input_tokens || 0, output: data.usage?.output_tokens || 0 };
  if (!text) { const err = new ProviderError('anthropic', 'empty'); err.usage = usage; throw err; }
  return { text, usage, model: data.model || model };
}

// OpenAI-compatible strict schema (no length keywords).
function strictSchema(schema) {
  const s = JSON.parse(JSON.stringify(schema));
  for (const p of Object.values(s.properties)) delete p.maxLength;
  return s;
}

export async function callOpenAI({ apiKey, model, system, user, maxTokens, schema, signal, timeoutMs = 45000, fetchImpl }) {
  if (!apiKey) throw new ProviderError('openai', 'missing_key');
  const body = {
    model,
    instructions: system,
    input: user,
    max_output_tokens: maxTokens,
    store: false,
  };
  if (schema) body.text = { format: { type: 'json_schema', name: 'arena_decision', schema: strictSchema(schema), strict: true } };
  const data = await post('openai', `${OPENAI_URL}/responses`, { Authorization: `Bearer ${apiKey}` }, body, { signal, timeoutMs, fetchImpl });
  let text = '';
  for (const item of data.output || []) {
    if (item.type !== 'message') continue;
    for (const c of item.content || []) if (c.type === 'output_text') text += c.text;
  }
  const usage = { input: data.usage?.input_tokens || 0, output: data.usage?.output_tokens || 0 };
  if (!text) { const err = new ProviderError('openai', 'empty'); err.usage = usage; throw err; }
  return { text, usage, model: data.model || model };
}

// BgGPT 4 models reason before answering. The visible answer may follow a <think> block (or only its
// closing tag); that part is removed so the JSON parser sees only the answer.
export function stripThinking(text) {
  return String(text || '').replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/^[\s\S]*<\/think>/i, '').trim();
}

export async function callBgGPT({ apiKey, model, system, user, maxTokens, signal, timeoutMs = 45000, fetchImpl }) {
  if (!apiKey) throw new ProviderError('bggpt', 'missing_key');
  const body = {
    model,
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    // room for the model's thinking before the short JSON answer
    max_tokens: Math.max(Number(maxTokens) || 0, 4000),
    temperature: 0.2, // INSAIT's recommended setting for BgGPT 4
  };
  const data = await post('bggpt', `${BGGPT_URL}/chat/completions`, { Authorization: `Bearer ${apiKey}` }, body, { signal, timeoutMs, fetchImpl });
  const msg = (data.choices && data.choices[0] && data.choices[0].message) || {};
  const text = stripThinking(typeof msg.content === 'string' ? msg.content : '');
  const usage = { input: data.usage?.prompt_tokens || 0, output: data.usage?.completion_tokens || 0 };
  if (!text) { const err = new ProviderError('bggpt', 'empty'); err.usage = usage; throw err; }
  return { text, usage, model: data.model || model };
}

// Live model lists from the providers, so no model name has to be hardcoded.
export async function listModels(provider, apiKey, { fetchImpl, timeoutMs = 15000 } = {}) {
  if (!apiKey) return [];
  const f = fetchImpl || fetch;
  try {
    if (provider === 'anthropic') {
      const r = await f(`${ANTHROPIC_URL}/models?limit=100`, { headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' }, signal: AbortSignal.timeout(timeoutMs) });
      if (!r.ok) return [];
      const d = await r.json();
      return (d.data || []).map((m) => m.id).filter(Boolean);
    }
    if (provider === 'openai') {
      const r = await f(`${OPENAI_URL}/models`, { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(timeoutMs) });
      if (!r.ok) return [];
      const d = await r.json();
      return (d.data || []).map((m) => m.id)
        .filter((id) => /^(gpt-|o\d)/.test(id) && !/(audio|realtime|tts|transcribe|image|embedding|search|moderation|instruct)/.test(id))
        .sort();
    }
    if (provider === 'bggpt') {
      const r = await f(`${BGGPT_URL}/models`, { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(timeoutMs) });
      if (r.status === 404 || r.status === 405) return null; // no listing offered: the caller uses the configured models
      if (!r.ok) return [];
      const d = await r.json();
      // the 128k "-long" variants have a lower rate limit and are not needed for short arena prompts
      return (d.data || []).map((m) => m.id).filter((id) => id && !/-long$/i.test(id)).sort();
    }
  } catch { return []; }
  return [];
}

// ---------------------------------------------------------------- Cloudflare Workers AI
// Open-weight models run on Cloudflare through the `AI` binding: no API key, no outbound URL.
// The free plan includes a daily Neuron allocation; past it, requests fail (nothing is billed).
// Output shape differs between models, so the text is looked for in every documented place.
export function extractWorkersAIText(out) {
  if (out == null) return '';
  if (typeof out === 'string') return out;
  if (typeof out.response === 'string') return out.response;
  if (out.response && typeof out.response === 'object') return JSON.stringify(out.response);
  if (typeof out.output_text === 'string') return out.output_text;
  if (Array.isArray(out.choices) && out.choices[0]) {
    const c = out.choices[0];
    if (c.message && typeof c.message.content === 'string') return c.message.content;
    if (typeof c.text === 'string') return c.text;
  }
  if (Array.isArray(out.output)) {
    let t = '';
    for (const item of out.output) {
      if (item && item.type === 'message' && Array.isArray(item.content)) {
        for (const c of item.content) if (c && (c.type === 'output_text' || c.type === 'text') && typeof c.text === 'string') t += c.text;
      }
    }
    if (t) return t;
  }
  return '';
}

export function workersAIUsage(out) {
  const u = (out && out.usage) || {};
  return {
    input: u.prompt_tokens ?? u.input_tokens ?? 0,
    output: u.completion_tokens ?? u.output_tokens ?? 0,
  };
}

export async function callWorkersAI({ ai, model, system, user, maxTokens, signal, timeoutMs = 45000 }) {
  if (!ai || typeof ai.run !== 'function') throw new ProviderError('workers-ai', 'missing_key');
  if (signal && signal.aborted) throw new ProviderError('workers-ai', 'aborted');
  let timer;
  const timeout = new Promise((_, rej) => { timer = setTimeout(() => rej(new ProviderError('workers-ai', 'timeout')), timeoutMs); });
  const aborted = new Promise((_, rej) => { if (signal) signal.addEventListener('abort', () => rej(new ProviderError('workers-ai', 'aborted')), { once: true }); });
  let out;
  try {
    out = await Promise.race([
      ai.run(model, { messages: [{ role: 'system', content: system }, { role: 'user', content: user }], max_tokens: maxTokens }),
      timeout, aborted,
    ]);
  } catch (e) {
    if (e instanceof ProviderError) throw e;
    const msg = String((e && e.message) || '');
    // daily free allocation used up, or plan restriction: do not retry, nothing will change today
    if (/neuron|allocation|quota|4006|paid plan|upgrade/i.test(msg)) throw new ProviderError('workers-ai', 'quota');
    throw new ProviderError('workers-ai', 'model_error');
  } finally {
    clearTimeout(timer);
  }
  const text = extractWorkersAIText(out);
  const usage = workersAIUsage(out);
  if (!text) { const err = new ProviderError('workers-ai', 'empty'); err.usage = usage; throw err; }
  return { text, usage, model };
}
