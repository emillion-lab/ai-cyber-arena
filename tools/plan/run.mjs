// Each model writes a business plan for an anonymous profile, with no hint about the direction;
// then every model scores the others blind. Results are encrypted: this repository is public.
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { publicEncrypt, randomBytes, createCipheriv } from 'node:crypto';
import { BOTS } from './circo/worker/src/bots.js';
const { WORKER_URL, RUN_KEY, BGGPT_API_KEY, OUT_DIR = 'out' } = process.env, LIMIT = Number(process.env.NEURON_LIMIT) || 1900;
const SKIP = /Qwen|Llama 3\.3/; // the two most expensive models, left out to save the free daily quota
const sleep = ms => new Promise(r => setTimeout(r, ms));
let used = 0;
const viaWorker = m => async (messages, max) => { const r = await fetch(WORKER_URL, { method: 'POST', headers: { 'x-run-key': RUN_KEY, 'content-type': 'application/json' }, body: JSON.stringify({ m, messages, max }), signal: AbortSignal.timeout(150e3) }); if (!r.ok) throw new Error('http ' + r.status); const d = await r.json(); if (d.error) throw new Error(d.error); used += d.neurons; return d.raw; };
const viaBg = async (messages, max) => { const r = await fetch('https://api.bggpt.ai/v1/chat/completions', { method: 'POST', headers: { authorization: `Bearer ${BGGPT_API_KEY}`, 'content-type': 'application/json' }, body: JSON.stringify({ model: 'BgGPT-4-G4-31B', messages, max_tokens: max, temperature: 0.6 }), signal: AbortSignal.timeout(150e3) }); if (!r.ok) { await r.text(); throw new Error('http ' + r.status); } return (await r.json()).choices?.[0]?.message?.content || ''; };
const models = [...BOTS.map((b, i) => ({ label: b.label, call: viaWorker(i) })), { label: 'BgGPT 4 31B · INSAIT', call: viaBg }].filter(m => !SKIP.test(m.label));
const ask = async (m, msgs, max) => { let e; for (let k = 0; k < 3; k++) { try { const t = (await m.call(msgs, max)).replace(/<think>[\s\S]*?<\/think>/g, '').trim(); if (t) return t; e = 'empty'; } catch (x) { e = String(x.message); } await sleep(6000); } console.log(m.label, 'failed', e); return ''; };
const PROFILE = `PROFILE
Based in Sofia, Bulgaria. EU citizen, open to other countries and to remote work.
About 20 years in IT operations and service delivery at large international companies: technical support, leading a multinational team of 22 support engineers, account and service delivery management, fleet and service operations.
Expertise: incident, problem and change management; SLA/KPI reporting; account P&L and cost responsibility; vendor coordination; cross-border stakeholders; ServiceNow, Jira, Confluence.
Certificates: ITIL Foundation, PRINCE2 Foundation, ServiceNow Fundamentals.
Languages: Bulgarian (native), English C1, Czech B2, Russian B1.
Builds independent products with AI coding assistance; own contribution is problem definition, product direction, workflow design and validation. Deployed projects and prototypes: a platform for finding a driver directly; a dashboard with demand, events and navigation for drivers; a tool that matches a CV to vacancies; a tool that audits claims with supporting and opposing evidence; a community alert app; automatic monitoring of websites and data; public-registry analytics; a relocation cost planner; road-risk analytics; a solar calculator.`;
const ideaMsg = [{ role: 'user', content: `${PROFILE}\n\nWrite a business plan for this person. Under 350 words, plain text. First line: TITLE: ...` }];
const ideas = (await Promise.all(models.map(async m => ({ by: m.label, text: await ask(m, ideaMsg, 2600) })))).filter(i => i.text.length > 200).map(i => ({ ...i, text: i.text.replace(/\*\*/g, '').slice(0, 3200) }));
console.log('ideas', ideas.length, 'neurons', Math.round(used));
const votes = [];
if (used < LIMIT * 0.65) {
  await Promise.all(models.map(async (m, k) => {
    const order = ideas.map((_, i) => (i + k) % ideas.length); // another order for every judge
    const list = order.map((i, n) => `PLAN ${n + 1}\n${ideas[i].text}`).join('\n\n');
    const t = await ask(m, [{ role: 'system', content: 'You compare business plans. Use the whole scale and be strict.' }, { role: 'user', content: `${PROFILE}\n\nScore each business plan from 1 to 10: how good is it for this person?\n\n${list}\n\nAnswer only with one line per plan, like:\nPLAN 1: 4 - main reason in under 15 words` }], 1400);
    for (const x of t.matchAll(/PLAN\s*(\d+)\W+?(\d+(?:\.\d+)?)(?:\s*\/\s*10)?\s*[-–—:]*\s*(.*)/gi)) { const i = order[x[1] - 1]; if (i !== undefined && +x[2] >= 1 && +x[2] <= 10 && ideas[i].by !== m.label) votes.push({ judge: m.label, idea: i, score: +x[2], why: x[3].trim().slice(0, 200) }); }
  }));
}
const out = ideas.map((d, i) => { const v = votes.filter(x => x.idea === i), s = v.map(x => x.score); return { ...d, avg: s.length ? s.reduce((a, b) => a + b, 0) / s.length : null, votes: v }; }).sort((a, b) => (b.avg || 0) - (a.avg || 0));
mkdirSync(OUT_DIR, { recursive: true });
const key = randomBytes(32), iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key, iv);
const data = Buffer.concat([c.update(JSON.stringify({ at: new Date().toISOString(), neurons: Math.round(used), ideas: out })), c.final()]);
writeFileSync(`${OUT_DIR}/plan.enc.json`, JSON.stringify({ k: publicEncrypt(readFileSync('pub.pem'), key).toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), d: data.toString('base64') }));
console.log('votes', votes.length, 'neurons', Math.round(used));
