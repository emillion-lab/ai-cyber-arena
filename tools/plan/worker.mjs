// Temporary Worker for one GitHub Actions run, deleted right after. Needs the one-time run key.
import { BOTS, neurons, readAnswer } from './circo/worker/src/bots.js';
export default { async fetch(req, env) {
  if (!env.RUN_KEY || req.headers.get('x-run-key') !== env.RUN_KEY) return new Response('no', { status: 403 });
  const { m, messages, max } = await req.json(), bot = BOTS[m];
  if (!bot || !Array.isArray(messages)) return new Response('bad', { status: 400 });
  try {
    const out = await env.AI.run(bot.model, { messages, max_tokens: Math.min(max || 900, 2600), temperature: 0.6, ...(bot.extra || {}) });
    const raw = readAnswer(out) || '', g = out?.usage || {};
    return Response.json({ raw, neurons: neurons(bot, g.prompt_tokens ?? g.input_tokens ?? 1500, g.completion_tokens ?? g.output_tokens ?? 800) });
  } catch (e) { return Response.json({ error: String(e?.message || e).slice(0, 160) }); }
} };
