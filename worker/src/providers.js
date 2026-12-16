// Provider adapters. Only these two fixed hosts are ever called; agents cannot choose URLs.
// Keys come from Worker secrets and are never logged or returned.

const ANTHROPIC_URL = 'https://api.anthropic.com/v1';
const OPENAI_URL = 'https://api.openai.com/v1';

export class ProviderError extends Error {
  constructor(provider, kind, status) {
    super(`${provider}:${kind}${status ? ':' + status : ''}`);
    this.provider = provider;
    this.kind = kind; // timeout | http | network | empty | aborted | missing_key
    this.status = status || null;
    this.retryable = kind === 'timeout' || kind === 'network' || kind === 'empty' || (kind === 'http' && (status === 429 || status >= 500));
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
  } catch { return []; }
  return [];
}
