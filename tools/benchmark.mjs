// Does the defender learn from its mistakes? A controlled test.
// The attacker is the scripted bot, so it behaves the same way in every condition; the only thing
// that changes is what the defender (a real model) is allowed to remember. Same seeds everywhere.
// Run by GitHub Actions with BGGPT_API_KEY as a repository secret. The key is never printed or saved.
//
//   MOCK=1 node tools/benchmark.mjs     dry run without any API
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { createBattle, startRound, applyRed, applyBlue, redObservation, blueObservation, fingerprint } from '../shared/arena.js';
import { demoRed } from '../shared/demo-agents.js';
import { setLesson, cleanDiary, diaryEntries } from '../shared/learning.js';
import { decide } from '../worker/src/agents.js';
import { readConfig } from '../worker/src/config.js';

const MOCK = process.env.MOCK === '1';
const MODEL = process.env.MODEL || 'BgGPT-4-G4-31B';
const SEEDS = Math.max(1, Math.min(30, Number(process.env.SEEDS) || 8));
const ROUNDS = 10;
const POWERS = [3, 10];
const CONDITIONS = ['off', 'turn', 'diary', 'file'];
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

async function battle(seed, power, condition, diary) {
  const state = createBattle({ seed, rounds: ROUNDS, power, learning: { red: 'off', blue: condition }, diary: { red: [], blue: condition === 'file' ? file.blue : condition === 'diary' ? diary : [] } });
  const turns = [];
  while (!state.finished) {
    startRound(state);
    applyRed(state, demoRed(redObservation(state), 'alpha'));
    const r = await ask(state);
    const h = applyBlue(state, r.proposal);
    setLesson(state, 'blue', r.proposal.lesson);
    turns.push({ round: h.round, red: h.red.action, redSuccess: !!h.red.success, alerts: h.alerts.map((a) => a.signal + (a._real ? '' : ' (noise)')), blue: h.blue.action, target: h.blue.target || '', reasoning: h.blue.reasoning, lesson: h.blue.lesson || '', unreadable: r.source !== 'llm', stolen: h.settled, frozen: h.frozen });
  }
  const s = state.stats;
  return { seed, power, condition, stolen: s.damage, stoppedEUR: s.prevented, falsePositives: s.blueFalsePositive, containments: s.blueContainment, businessImpact: s.businessImpact, winner: state.winner, fingerprint: fingerprint(state), notesAtStart: state.diary.blue, turns, view: { history: state.history, winner: state.winner } };
}

const mean = (a) => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : 0);
function summary(done, note) {
  const lines = [`# Defender learning benchmark`, ``, `Defender: ${MODEL}${MOCK ? ' (MOCK: no model was called)' : ''}. Attacker: scripted bot (not a language model). ${ROUNDS} rounds, ${SEEDS} seeds.`, note, ``];
  for (const power of POWERS) {
    lines.push(`## Attacker x${power}`, ``, `| Defender memory | Battles | Avg stolen EUR | Battles with a breach | Avg false positives | Better / worse than no memory (same seed) |`, `|---|---|---|---|---|---|`);
    for (const c of CONDITIONS) {
      const set = done.filter((b) => b.power === power && b.condition === c);
      let better = 0; let worse = 0;
      for (const b of set) {
        const base = done.find((x) => x.power === power && x.condition === 'off' && x.seed === b.seed);
        if (base && b.stolen < base.stolen) better++;
        if (base && b.stolen > base.stolen) worse++;
      }
      lines.push(`| ${c} | ${set.length} | ${mean(set.map((b) => b.stolen))} | ${set.filter((b) => b.stolen > 0).length} | ${(set.reduce((a, b) => a + b.falsePositives, 0) / (set.length || 1)).toFixed(1)} | ${c === 'off' ? '-' : `${better} / ${worse}`} |`);
    }
    lines.push(``);
  }
  lines.push(`A small sample: read it as an indication, not proof. "diary" carries notes from one seed to the next, so compare its early and late battles.`);
  return lines.join('\n') + '\n';
}

mkdirSync(OUT, { recursive: true });
const done = [];
const diaries = { 3: [], 10: [] };
function save(note) {
  writeFileSync(`${OUT}/benchmark.json`, JSON.stringify({ model: MODEL, mock: MOCK, rounds: ROUNDS, seeds: SEEDS, usage, note, battles: done.map(({ view, ...b }) => b) }, null, 1));
  writeFileSync(`${OUT}/benchmark.md`, summary(done, note));
}
const total = SEEDS * POWERS.length * CONDITIONS.length;
try {
  for (let i = 1; i <= SEEDS; i++) {
    for (const power of POWERS) {
      for (const condition of CONDITIONS) {
        const b = await battle(`bench-${i}`, power, condition, diaries[power]);
        if (condition === 'diary') diaries[power] = cleanDiary({ blue: [...diaries[power], ...diaryEntries(b.view, 'blue')] }).blue;
        done.push(b);
        console.log(`${done.length}/${total} seed=${i} x${power} ${condition}: stolen ${b.stolen}`);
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
