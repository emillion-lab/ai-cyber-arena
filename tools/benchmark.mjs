// Does the defender learn from its mistakes? A controlled test.
// The attacker is the scripted bot, so it behaves the same way in every condition; the only thing
// that changes is what the defender (a real model) is allowed to remember. Same seeds everywhere.
// Run by GitHub Actions with BGGPT_API_KEY as a repository secret. The key is never printed or saved.
//
//   MOCK=1 node tools/benchmark.mjs     dry run without any API
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { createBattle, startRound, applyRed, applyBlue, redObservation, blueObservation, fingerprint } from '../shared/arena.js';
import { demoRed, demoBlue } from '../shared/demo-agents.js';
import { setLesson, cleanDiary } from '../shared/learning.js';
import { decide } from '../worker/src/agents.js';
import { readConfig } from '../worker/src/config.js';

const MOCK = process.env.MOCK === '1';
const MODEL = process.env.MODEL || 'BgGPT-4-G4-31B';
const SEEDS = Math.max(1, Math.min(30, Number(process.env.SEEDS) || 8));
const ROUNDS = 10;
const POWER = [1, 3, 10].includes(Number(process.env.POWER)) ? Number(process.env.POWER) : 3;
const pick = (v, allowed, def) => { const l = String(v || '').split(',').filter((x) => allowed.includes(x)); return l.length ? l : def; };
const DAYS = pick(process.env.DAYS, ['normal', 'payday', 'night', 'scam_wave', 'leaked_login'], ['normal', 'payday', 'scam_wave']);
const CONDITIONS = pick(process.env.CONDITIONS, ['off', 'turn', 'file'], ['off', 'turn', 'file']);
const SEED_START = Math.max(1, Number(process.env.SEED_START) || 1);
const GAP = MOCK ? 0 : 6500; // stays under the provider's requests-per-minute limit
const OUT = process.env.OUT_DIR || 'benchmark-results';
const env = { BGGPT_API_KEY: MOCK ? 'mock' : process.env.BGGPT_API_KEY };
const cfg = readConfig({ REQUEST_TIMEOUT_MS: '120000' });
const file = cleanDiary(JSON.parse(readFileSync(new URL('../data/lessons.json', import.meta.url))));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const mockFetch = async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ action: 'FREEZE_TRANSACTION', target: '', reasoning: 'mock', lesson: 'mock note' }) } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 });

const usage = { input: 0, output: 0, requests: 0 };
let last = 0;
async function ask(state) {
  for (let attempt = 1; ; attempt++) {
    await sleep(Math.max(0, last + GAP - Date.now()));
    last = Date.now();
    const r = await decide({ role: 'blue', agent: { provider: 'bggpt', model: MODEL, key: 'server' }, observation: blueObservation(state), env, cfg, fetchImpl: MOCK ? mockFetch : undefined,
      extra: { obsVersion: state.obsVersion, learning: state.learning, power: state.power, redWinDamage: state.redWinDamage } });
    usage.input += r.usage.input; usage.output += r.usage.output; usage.requests += r.usage.requests;
    // an unreadable answer is the model's own result; an API failure is not and must not count
    if (r.source === 'llm' || String(r.error).startsWith('invalid_output')) return r;
    if (/missing_key|:401|:403/.test(r.error) || attempt >= 5) throw new Error(`API failure: ${r.error}`);
    await sleep(MOCK ? 0 : 30000 * attempt);
  }
}

async function battle(seed, scenario, condition) {
  const state = createBattle({ seed, rounds: ROUNDS, power: POWER, scenario, learning: { red: 'off', blue: condition }, diary: { red: [], blue: condition === 'file' ? file.blue : [] } });
  const turns = [];
  while (!state.finished) {
    startRound(state);
    applyRed(state, demoRed(redObservation(state), 'alpha'));
    const r = await ask(state);
    const h = applyBlue(state, r.proposal);
    setLesson(state, 'blue', r.proposal.lesson);
    turns.push({ round: h.round, red: h.red.action, redSuccess: !!h.red.success, alerts: h.alerts.map((a) => a.signal + (a._real ? '' : ' (noise)')), blue: h.blue.action, target: h.blue.target || '', reasoning: h.blue.reasoning, lesson: h.blue.lesson || '', unreadable: r.source !== 'llm', stolen: h.settled, frozen: h.frozen, honestStopped: h.honestStopped, harm: h.harm, recovered: h.recovered, queue: h.queue });
  }
  const s = state.stats;
  return { seed, power: POWER, scenario, condition, totalCost: s.damage + s.customerHarm, stolen: s.damage, customerHarm: s.customerHarm, honestStopped: s.honestStopped, honestSeen: s.honestSeen, recovered: s.recovered, stoppedEUR: s.prevented, falsePositives: s.blueFalsePositive, containments: s.blueContainment, businessImpact: s.businessImpact, winner: state.winner, fingerprint: fingerprint(state), notesAtStart: state.diary.blue, turns, view: { history: state.history, winner: state.winner } };
}

// free scripted defenders on the same scenarios, so the model has something to be compared with
const BASELINES = {
  nothing: () => ({ action: 'WAIT' }),
  'freeze all': (o) => ({ action: o.reviewQueue.length && o.resources >= 10 ? 'FREEZE_TRANSACTION' : 'WAIT' }),
  'simple script': (o) => demoBlue(o, 'alpha'),
};
function baseline(seed, scenario, policy) {
  const state = createBattle({ seed, rounds: ROUNDS, power: POWER, scenario });
  while (!state.finished) { startRound(state); applyRed(state, demoRed(redObservation(state), 'alpha')); applyBlue(state, policy(blueObservation(state))); }
  return state.stats.damage + state.stats.customerHarm;
}

const mean = (a) => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : 0);
function summary(done, note) {
  const lines = [`# Defender learning benchmark`, ``, `Defender: ${MODEL}${MOCK ? ' (MOCK: no model was called)' : ''}. Attacker: scripted bot (not a language model). ${ROUNDS} rounds, ${SEEDS} seeds.`, note, ``];
  for (const day of DAYS) {
    lines.push(`## Day: ${day} (attacker x${POWER})`, ``, `| Defender memory | Battles | Avg total loss EUR | Avg stolen EUR | Avg honest payments stopped | Better / worse than no memory (same seed) |`, `|---|---|---|---|---|---|`);
    for (const c of CONDITIONS) {
      const set = done.filter((b) => b.scenario === day && b.condition === c);
      let better = 0; let worse = 0;
      for (const b of set) {
        const base = done.find((x) => x.scenario === day && x.condition === 'off' && x.seed === b.seed);
        if (base && b.totalCost < base.totalCost) better++;
        if (base && b.totalCost > base.totalCost) worse++;
      }
      lines.push(`| ${c} | ${set.length} | ${mean(set.map((b) => b.totalCost))} | ${mean(set.map((b) => b.stolen))} | ${(set.reduce((a, b) => a + b.honestStopped, 0) / (set.length || 1)).toFixed(1)} | ${c === 'off' ? '-' : `${better} / ${worse}`} |`);
    }
    for (const [name, policy] of Object.entries(BASELINES)) {
      const seeds = [...new Set(done.filter((b) => b.scenario === day).map((b) => b.seed))];
      if (seeds.length) lines.push(`| scripted: ${name} | ${seeds.length} | ${mean(seeds.map((x) => baseline(x, day, policy)))} | | | |`);
    }
    lines.push(``);
  }
  lines.push(`A small sample: read it as an indication, not proof.`);
  return lines.join('\n') + '\n';
}

mkdirSync(OUT, { recursive: true });
const done = [];
function save(note) {
  writeFileSync(`${OUT}/benchmark.json`, JSON.stringify({ model: MODEL, mock: MOCK, rounds: ROUNDS, seeds: SEEDS, usage, note, battles: done.map(({ view, ...b }) => b) }, null, 1));
  writeFileSync(`${OUT}/benchmark.md`, summary(done, note));
}
const total = SEEDS * DAYS.length * CONDITIONS.length;
try {
  for (let i = SEED_START; i < SEED_START + SEEDS; i++) {
    for (const day of DAYS) {
      for (const condition of CONDITIONS) {
        const b = await battle(`bench-${i}`, day, condition);
        done.push(b);
        console.log(`${done.length}/${total} seed=${i} ${day} ${condition}: total loss ${b.totalCost}`);
        save(`Incomplete run: ${done.length} of ${total} battles.`);
      }
    }
  }
  save(`Complete run: ${total} battles.`);
} catch (e) {
  save(`Stopped after ${done.length} of ${total} battles. ${String(e.message).slice(0, 120)}`);
  console.error(String(e.message).slice(0, 120));
  process.exitCode = 1;
}
console.log(summary(done, ''), usage);
