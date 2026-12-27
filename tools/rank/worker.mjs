// Temporary Worker: exists only during one GitHub Actions run, then it is deleted.
// It can only ask the fixed tasks; the caller picks numbers, not prompts.
import { BOTS, neurons, readAnswer } from './circo/worker/src/bots.js';
import { TASKS, messages, MAX_TOKENS } from './tasks.mjs';
export default { async fetch(req, env) {
  if (!env.RUN_KEY || req.headers.get('x-run-key') !== env.RUN_KEY) return new Response('no', { status: 403 });
  const u = new URL(req.url), bot = BOTS[+u.searchParams.get('m')], task = TASKS[+u.searchParams.get('t')];
  if (!bot || !task) return new Response('bad', { status: 400 });
  const t0 = Date.now(), msg = messages(task);
  try {
    const out = await env.AI.run(bot.model, { messages: msg, max_tokens: MAX_TOKENS, temperature: 0, ...(bot.extra || {}) });
    const raw = readAnswer(out) || '', g = out?.usage || {};
    const tin = g.prompt_tokens ?? g.input_tokens ?? 150, tout = g.completion_tokens ?? g.output_tokens ?? Math.max(100, Math.ceil(raw.length / 2));
    return Response.json({ raw, tout, neurons: neurons(bot, tin, tout), ms: Date.now() - t0 });
  } catch (e) { return Response.json({ error: String(e?.message || e).slice(0, 160), ms: Date.now() - t0 }); }
} };
