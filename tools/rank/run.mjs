// Same 20 tasks for every model. BgGPT through its own API (key from a repository secret, never printed);
// the rest through the temporary Worker. Goes task by task, so an early stop still compares equals.
import { writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { BOTS } from './circo/worker/src/bots.js';
import { TASKS, messages, parse, right, MAX_TOKENS } from './tasks.mjs';
const { WORKER_URL, RUN_KEY, BGGPT_API_KEY, OUT_DIR = 'out' } = process.env, LIMIT = Number(process.env.NEURON_LIMIT) || 3700, ONLY = Number(process.env.TASK_LIMIT) || TASKS.length;
const BG = 'BgGPT-4-G4-31B', sleep = ms => new Promise(r => setTimeout(r, ms));
async function viaWorker(m, t) {
  const r = await fetch(`${WORKER_URL}/?m=${m}&t=${t}`, { method: 'POST', headers: { 'x-run-key': RUN_KEY }, signal: AbortSignal.timeout(150e3) });
  if (!r.ok) return { error: 'http ' + r.status };
  return r.json();
}
async function viaBg(t) {
  const t0 = Date.now(), r = await fetch('https://api.bggpt.ai/v1/chat/completions', { method: 'POST', signal: AbortSignal.timeout(150e3),
    headers: { authorization: `Bearer ${BGGPT_API_KEY}`, 'content-type': 'application/json' }, body: JSON.stringify({ model: BG, messages: messages(TASKS[t]), max_tokens: MAX_TOKENS, temperature: 0 }) });
  if (!r.ok) { await r.text(); return { error: 'http ' + r.status }; }
  const d = await r.json();
  return { raw: d.choices?.[0]?.message?.content || '', tout: d.usage?.completion_tokens, neurons: 0, ms: Date.now() - t0 };
}
// a failed call is not the model's mistake: retry, and if it still fails mark it, not "wrong"
async function ask(f) { let r; for (let k = 0; k < 3; k++) { try { r = await f(); } catch (e) { r = { error: String(e?.name || e) }; } if (!r.error || /neuron|allocation|4006/i.test(r.error)) return r; await sleep(8000 * (k + 1)); } return r; }
const models = [...BOTS.map((b, i) => ({ label: b.label, call: t => viaWorker(i, t) })), { label: 'BgGPT 4 31B · INSAIT', call: viaBg }];
// START_TASK continues an earlier run: its answers are kept and the new tasks are added to them
const START = Number(process.env.START_TASK) || 0, prevFile = `${OUT_DIR}/rank.json`;
const prev = START && existsSync(prevFile) ? JSON.parse(readFileSync(prevFile)) : null;
if (START && prev?.tasks !== START) throw new Error('earlier results do not end at task ' + START);
const rows = prev ? prev.rows : []; let used = 0, done = 0, stop = '';
for (let t = START; t < ONLY; t += 2) {
  if (used + (done ? used / done * 2 * 1.3 : 0) > LIMIT) { stop = 'neuron limit'; break; }
  for (const k of [t, t + 1]) {
    const res = await Promise.all(models.map(m => ask(() => m.call(k))));
    res.forEach((r, i) => { const v = r.error ? null : parse(r.raw); used += r.neurons || 0;
      rows.push({ model: models[i].label, task: k, kind: TASKS[k].kind, lang: TASKS[k].lang, expected: TASKS[k].a, value: v, ok: right(TASKS[k], v), error: r.error || null, ms: r.ms, tokens: r.tout, raw: (r.raw || '').slice(-700) }); });
    done++; console.log(k, TASKS[k].kind, TASKS[k].lang, res.map((r, i) => (r.error ? 'E' : right(TASKS[k], parse(r.raw)) ? '1' : parse(r.raw) == null ? '-' : '0')).join(' '), 'neurons', Math.round(used));
  }
}
done += START;
mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(`${OUT_DIR}/rank.json`, JSON.stringify({ at: new Date().toISOString(), tasks: done, neurons: Math.round(used + (prev?.neurons || 0)), stop, rows }, null, 1));
const S = models.map(m => { const a = rows.filter(r => r.model === m.label), n = a.filter(r => !r.error); return { m: m.label, ok: a.filter(r => r.ok).length, en: a.filter(r => r.ok && r.lang === 'en').length, bg: a.filter(r => r.ok && r.lang === 'bg').length, none: n.filter(r => r.value == null).length, err: a.length - n.length, s: n.length ? (n.reduce((x, r) => x + r.ms, 0) / n.length / 1000).toFixed(1) : '-' }; }).sort((a, b) => b.ok - a.ok || a.s - b.s);
writeFileSync(`${OUT_DIR}/rank.md`, [`# Same tasks, 11 models`, ``, `${done} tasks with known answers, half in English, half in Bulgarian. One attempt, temperature 0, ${MAX_TOKENS} tokens.${stop ? ' Stopped early: ' + stop : ''}`, ``, `| Model | Correct | English | Bulgarian | No answer | Failed calls | Avg seconds |`, `|---|---|---|---|---|---|---|`, ...S.map(s => `| ${s.m} | ${s.ok}/${done} | ${s.en} | ${s.bg} | ${s.none} | ${s.err} | ${s.s} |`), ''].join('\n'));
