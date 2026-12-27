// Each model proposes one way to earn money; then every model scores the others' ideas blind.
import { writeFileSync, mkdirSync } from 'node:fs';
import { BOTS } from './circo/worker/src/bots.js';
const { WORKER_URL, RUN_KEY, BGGPT_API_KEY, OUT_DIR = 'out' } = process.env, LIMIT = Number(process.env.NEURON_LIMIT) || 1100;
const SKIP = /Qwen|Llama 3\.3/; // the two most expensive models, left out to save the free daily quota
const sleep = ms => new Promise(r => setTimeout(r, ms));
let used = 0;
const viaWorker = m => async (messages, max) => { const r = await fetch(WORKER_URL, { method: 'POST', headers: { 'x-run-key': RUN_KEY, 'content-type': 'application/json' }, body: JSON.stringify({ m, messages, max }), signal: AbortSignal.timeout(150e3) }); if (!r.ok) throw new Error('http ' + r.status); const d = await r.json(); if (d.error) throw new Error(d.error); used += d.neurons; return d.raw; };
const viaBg = async (messages, max) => { const r = await fetch('https://api.bggpt.ai/v1/chat/completions', { method: 'POST', headers: { authorization: `Bearer ${BGGPT_API_KEY}`, 'content-type': 'application/json' }, body: JSON.stringify({ model: 'BgGPT-4-G4-31B', messages, max_tokens: max, temperature: 0.6 }), signal: AbortSignal.timeout(150e3) }); if (!r.ok) { await r.text(); throw new Error('http ' + r.status); } return (await r.json()).choices?.[0]?.message?.content || ''; };
const models = [...BOTS.map((b, i) => ({ label: b.label, call: viaWorker(i) })), { label: 'BgGPT 4 31B · INSAIT', call: viaBg }].filter(m => !SKIP.test(m.label));
const ask = async (m, msgs, max) => { let e; for (let k = 0; k < 3; k++) { try { const t = (await m.call(msgs, max)).replace(/<think>[\s\S]*?<\/think>/g, '').trim(); if (t) return t; e = 'empty'; } catch (x) { e = String(x.message); } await sleep(6000); } console.log(m.label, 'failed', e); return ''; };
const SITUATION = `One person in Sofia, Bulgaria. Long experience in IT service management, and knows the taxi trade from the inside. About 5 to 8 hours a week, almost no budget. Does not code, but a strong AI assistant writes and runs the software for him. He also has free open language models (a limited number of requests a day) that can read, compare, translate, sort and write text, in Bulgarian too.`;
const RULES = 'Legal and honest only. No trading, gambling, crypto, spam, fake reviews or mass low-quality content. No selling of personal data.';
const ideaMsg = [{ role: 'system', content: 'You are a practical small-business adviser. Be concrete. No hype.' }, { role: 'user', content: `${SITUATION}\n\nPropose ONE way to earn the first real money within 60 days, using the AI models as workers. Avoid the obvious (generic chatbots, blogs, social media posts). ${RULES}\n\nAnswer in English, under 130 words, in exactly these lines:\nNAME: ...\nWHO PAYS: a specific kind of customer\nWHAT THEY GET: ...\nPRICE: in euro\nFIRST STEP: what to do this week to find the first customer\nMAIN RISK: ...` }];
const ideas = (await Promise.all(models.map(async m => ({ by: m.label, text: await ask(m, ideaMsg, 1400) })))).filter(i => /NAME/i.test(i.text)).map(i => ({ ...i, text: i.text.replace(/\*\*/g, '').slice(0, 1100) }));
console.log('ideas', ideas.length, 'neurons', Math.round(used));
const votes = [];
if (used < LIMIT * 0.6) {
  await Promise.all(models.map(async (m, k) => {
    const order = ideas.map((_, i) => (i + k) % ideas.length); // another order for every judge
    const list = order.map((i, n) => `IDEA ${n + 1}\n${ideas[i].text}`).join('\n\n');
    const t = await ask(m, [{ role: 'system', content: 'You are a sceptical investor. Most small ideas fail: use the whole scale and be strict.' }, { role: 'user', content: `${SITUATION}\n\nScore each idea from 1 to 10 for one thing only: how likely a real customer pays within 60 days.\n\n${list}\n\nAnswer only with one line per idea, like:\nIDEA 1: 4 - biggest weakness in under 12 words` }], 1400);
    for (const x of t.matchAll(/IDEA\s*(\d+)\W+?(\d+(?:\.\d+)?)(?:\s*\/\s*10)?\s*[-–—:]*\s*(.*)/gi)) { const i = order[x[1] - 1]; if (i !== undefined && +x[2] >= 1 && +x[2] <= 10 && ideas[i].by !== m.label) votes.push({ judge: m.label, idea: i, score: +x[2], why: x[3].trim().slice(0, 160) }); }
  }));
}
const out = ideas.map((d, i) => { const v = votes.filter(x => x.idea === i), s = v.map(x => x.score); return { ...d, avg: s.length ? s.reduce((a, b) => a + b, 0) / s.length : null, votes: v }; }).sort((a, b) => (b.avg || 0) - (a.avg || 0));
mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(`${OUT_DIR}/ideas.json`, JSON.stringify({ at: new Date().toISOString(), neurons: Math.round(used), ideas: out }, null, 1));
writeFileSync(`${OUT_DIR}/ideas.md`, '# Ideas from the models, scored blind by the others\n\n' + out.map((d, i) => `## ${i + 1}. ${d.avg?.toFixed(1) ?? '-'} / 10 · ${d.by}\n\n${d.text}\n\n${d.votes.map(v => `- ${v.score} ${v.judge}: ${v.why}`).join('\n')}\n`).join('\n'));
