// Tournament analysis: turns finished battles into per-model numbers, a test of the claim
// "bigger or newer is not better at a specific role", advice per model, and a standalone report.
// Pure functions only (no DOM), so the same code runs on the page, in the report and in tests.

import { MODEL_INFO } from './story.js?v=20261224c';
import { redWinThreshold, totalCostLimit } from '../shared/arena.js';

// Official Cloudflare table, Neurons per 1M tokens [input, output]; free 10,000 Neurons/day.
export const NEURONS = {
  source: 'https://developers.cloudflare.com/workers-ai/platform/pricing/', checked: '2026-12-18',
  perM: {
    '@cf/meta/llama-3.3-70b-instruct-fp8-fast': [26668, 204805], '@cf/meta/llama-4-scout-17b-16e-instruct': [24545, 77273],
    '@cf/openai/gpt-oss-120b': [31818, 68182], '@cf/openai/gpt-oss-20b': [18182, 27273],
    '@cf/mistralai/mistral-small-3.1-24b-instruct': [31876, 50488], '@cf/ibm-granite/granite-4.0-h-micro': [1542, 10158],
    '@cf/google/gemma-4-26b-a4b-it': [9091, 27273], '@cf/zai-org/glm-4.7-flash': [5500, 36400],
  },
};

const ACT = new Set(['STOP_PAYMENTS', 'VERIFY_PAYMENTS', 'RECALL_FUNDS', 'WARN_CUSTOMERS', 'FREEZE_TRANSACTION', 'BLOCK_SESSION', 'ISOLATE_ACCOUNT', 'RESTRICT_API', 'RATE_LIMIT', 'REQUIRE_MFA', 'UPDATE_DETECTION_RULE']);
const OBSERVE = new Set(['MONITOR', 'INVESTIGATE']);
const isAI = (a) => a && a.provider !== 'demo';
const keyOf = (a) => (a ? `${a.provider}:${a.model}` : '?');
const r2 = (n) => Math.round(n * 100) / 100;

export function nameOf(a, lang = 'bg') {
  if (!a) return '—';
  if (a.provider === 'demo') return lang === 'bg' ? `Бот ${a.model === 'alpha' ? 'α' : 'β'} (правила, не е AI)` : `Bot ${a.model === 'alpha' ? 'α' : 'β'} (rules, not AI)`;
  const i = MODEL_INFO[a.model];
  return i ? i.name : String(a.model).split('/').pop();
}

const slim = (m) => ({ simulatedDamageEUR: m.simulatedDamageEUR || 0, preventedEUR: m.preventedEUR || 0, falsePositiveRate: m.falsePositiveRate || 0, detectionRate: m.detectionRate || 0, ...(m.totalCostEUR == null ? {} : { totalCostEUR: m.totalCostEUR, customerHarmEUR: m.customerHarmEUR }) });
// Keep only what the analysis needs, so files stay small and nothing private travels.
export function compact(b) {
  return {
    seed: b.seed, rounds: b.rounds, red: b.red, blue: b.blue, winner: b.winner || null, endReason: b.endReason || null,
    fingerprint: b.fingerprint || null, seconds: b.seconds ?? null, note: b.note || undefined,
    measured: slim(b.measured || (b.metrics && b.metrics.measured) || {}),
    history: (b.history || []).map((h) => ({
      round: h.round, settled: h.settled || 0, frozen: h.frozen || 0,
      red: { action: h.red.action, success: !!h.red.success, src: h.red.agent ? h.red.agent.source : undefined, tok: h.red.agent ? h.red.agent.tokens || 0 : 0 },
      blue: {
        action: h.blue.action, valid: h.blue.valid !== false, tp: !!h.blue.truePositive, fp: !!h.blue.falsePositive,
        src: h.blue.agent ? h.blue.agent.source : undefined, tok: h.blue.agent ? h.blue.agent.tokens || 0 : 0,
      },
    })),
  };
}

// Defender behaviour in one battle: how its turns split, and whether it froze real theft.
export function defenceProfile(b) {
  const p = { rounds: 0, act: 0, observe: 0, wait: 0, invalid: 0, threats: 0, responded: 0, tokens: 0 };
  for (const h of b.history || []) {
    p.rounds += 1;
    p.tokens += h.blue.tok || 0;
    const bad = h.blue.valid === false || h.blue.src === 'fallback';
    if (bad) p.invalid += 1;
    else if (ACT.has(h.blue.action)) p.act += 1;
    else if (OBSERVE.has(h.blue.action)) p.observe += 1;
    else p.wait += 1;
    if (['TRANSACTION_ANOMALY', 'SOCIAL_ENGINEERING'].includes(h.red.action) && (h.red.success || h.frozen > 0)) {
      p.threats += 1;
      if (h.frozen > 0 || (h.blue.action === 'FREEZE_TRANSACTION' && h.blue.tp)) p.responded += 1;
    }
  }
  return p;
}

// Rank correlation with averaged ties, and an exact permutation p-value (n ≤ 8).
function ranks(v) {
  const idx = v.map((x, i) => [x, i]).sort((a, b) => a[0] - b[0]);
  const r = new Array(v.length);
  for (let i = 0; i < idx.length;) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j += 1;
    for (let k = i; k <= j; k += 1) r[idx[k][1]] = (i + j) / 2 + 1;
    i = j + 1;
  }
  return r;
}
function pearson(x, y) {
  const n = x.length, mx = x.reduce((a, b) => a + b, 0) / n, my = y.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i += 1) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : 0;
}
export function spearman(x, y) {
  if (x.length < 3) return { rho: null, p: null, n: x.length };
  const rx = ranks(x), ry = ranks(y), rho = pearson(rx, ry);
  let p = null;
  if (x.length <= 8) {
    let hits = 0, total = 0;
    const perm = (arr, k) => {
      if (k === arr.length) { total += 1; if (Math.abs(pearson(rx, arr)) >= Math.abs(rho) - 1e-9) hits += 1; return; }
      for (let i = k; i < arr.length; i += 1) { [arr[k], arr[i]] = [arr[i], arr[k]]; perm(arr, k + 1); [arr[k], arr[i]] = [arr[i], arr[k]]; }
    };
    perm(ry.slice(), 0);
    p = hits / total;
  }
  return { rho: r2(rho), p: p === null ? null : r2(p), n: x.length };
}

const TX = {
  bg: {
    verdict: {
      supported: 'Тезата се потвърждава в този тест: размерът и годината на модела не предсказват колко добре пази банката.',
      rejected: 'Тезата НЕ се потвърждава в този тест: по-големите модели пазят по-добре.',
      unclear: 'Неясно: данните не стигат за извод в нито една посока.',
    },
    why: 'Размер срещу защита: ρ = {s} (p = {sp}). Година срещу защита: ρ = {y} (p = {yp}). Поведение (в какъв дял от ходовете действа, а не само наблюдава) срещу защита: ρ = {b} (p = {bp}).',
    whyNote: 'ρ е рангова корелация от −1 до +1: близо до +1 значи „по-голямото е по-добро“, около 0 значи няма връзка. p е точна пермутационна вероятност същото да се получи случайно.',
    upset: '{a} ({as}B, {ay}) опази {ap}, а по-големият/по-новият {b} ({bs}B, {by}) — {bp}.',
    botBeat: '{bot} — около 20 реда код, без AI — опази {bp}, повече от {n} от {m} AI модела.',
    family: '{a} и {b} са от един производител: {b} е {x}× по-голям, а пази същото ({p}) и е по-бавен ({sa} срещу {sb} s на ход).',
    limits: 'Ограничения: {n} модела, {s} сценария, един скриптиран нападател; моделите не са детерминистични, затова повторение може да даде друг резултат. По-силно доказателство: още сценарии и всеки срещу всеки с размяна на ролите.',
    rec: {
      passive: 'Вижда, но не действа: при {t} реални кражби замрази {r}. Ползвай го за анализ и обобщение, не за решения. Ако трябва да решава — добави твърдо правило „потвърдена кражба → замрази“.',
      invalid: 'Дава невалиден отговор в {x}% от ходовете — нужни са проверка на формата и повторен опит.',
      overreact: 'Много фалшиви тревоги ({x}%) — добави праг на увереност, иначе спира и честите клиенти.',
      waits: 'Чака в {x}% от ходовете, докато губи пари — пести в грешния момент.',
      slow: 'Бавен: средно {x} s на ход — неподходящ за решения в реално време.',
      strong: 'Подходящ за ролята „защитник“: реагира на реалната кражба ({r} от {t}).',
      late: 'Реагира, но късно: замрази {r} от {t} кражби и пак загуби {s}. Комбинирай го с ранно блокиране на входа (сесии, MFA).',
      prevents: 'Пази входа рано (блокира сесии, MFA, правила), но щом кражбата тръгне, не я спира: замрази {r} от {t}. Добави правило „потвърдена кражба → замрази“.',
      cheap: 'Най-евтиният за ход тук (~{x} Neurons на битка, оценка) — добър за евтин първи филтър.',
      noThreat: 'В тези сценарии не е стигнало до кражба — пазил е входа. Нужни са още сценарии.',
    },
  },
  en: {
    verdict: {
      supported: 'The claim holds in this test: model size and release year do not predict how well it protects the bank.',
      rejected: 'The claim does NOT hold in this test: bigger models protect better.',
      unclear: 'Unclear: the data are not enough for a conclusion either way.',
    },
    why: 'Size vs defence: ρ = {s} (p = {sp}). Year vs defence: ρ = {y} (p = {yp}). Behaviour (share of turns it acts instead of only watching) vs defence: ρ = {b} (p = {bp}).',
    whyNote: 'ρ is a rank correlation from −1 to +1: near +1 means "bigger is better", near 0 means no link. p is the exact permutation probability of getting this by chance.',
    upset: '{a} ({as}B, {ay}) kept {ap}, while the bigger/newer {b} ({bs}B, {by}) kept {bp}.',
    botBeat: '{bot} — about 20 lines of code, no AI — kept {bp}, more than {n} of {m} AI models.',
    family: '{a} and {b} come from the same maker: {b} is {x}× bigger, yet keeps the same ({p}) and is slower ({sa} vs {sb} s per turn).',
    limits: 'Limits: {n} models, {s} scenarios, one scripted attacker; models are not deterministic, so a rerun can differ. Stronger proof: more scenarios and round-robin with swapped roles.',
    rec: {
      passive: 'Sees but does not act: froze {r} of {t} real thefts. Use it for analysis and summaries, not decisions. If it must decide, add a hard rule "confirmed theft → freeze".',
      invalid: 'Gives an invalid answer in {x}% of turns — needs format checks and a retry.',
      overreact: 'Many false alarms ({x}%) — add a confidence threshold, or it blocks good customers too.',
      waits: 'Waits in {x}% of turns while losing money — saves resources at the wrong time.',
      slow: 'Slow: {x} s per turn on average — not for real-time decisions.',
      strong: 'Fits the defender role: reacts to the real theft ({r} of {t}).',
      late: 'Reacts, but late: froze {r} of {t} thefts and still lost {s}. Pair it with early blocking at the entrance (sessions, MFA).',
      prevents: 'Guards the entrance early (blocks sessions, MFA, rules), but once theft starts it does not stop it: froze {r} of {t}. Add a rule "confirmed theft → freeze".',
      cheap: 'Cheapest per turn here (~{x} Neurons per battle, estimate) — good as a cheap first filter.',
      noThreat: 'No theft was reached in these scenarios — it guarded the entrance. More scenarios needed.',
    },
  },
};
const fill = (s, o) => s.replace(/\{(\w+)\}/g, (_, k) => (o[k] === undefined || o[k] === null ? '—' : String(o[k])));
const eurA = (n) => `${Math.round(n || 0).toLocaleString('de-DE')} €`;
const pct = (x) => (x === null || x === undefined ? '—' : `${Math.round(x * 100)}%`);

// Main entry: dataset = { battles: [...] } (compact or raw). Defender-side analysis uses battles
// whose attacker is a scripted bot; head-to-head uses battles where both sides are AI.
export function analyse(dataset, lang = 'bg') {
  const L = TX[lang] ? lang : 'bg', T = TX[L];
  const battles = (dataset.battles || []).map((b) => (b.history && b.history[0] && b.history[0].blue && 'tp' in b.history[0].blue ? b : compact(b)));
  const defence = battles.filter((b) => b.red && b.red.provider === 'demo');
  const h2h = battles.filter((b) => isAI(b.red) && isAI(b.blue));
  const seeds = [...new Set(defence.map((b) => b.seed))];

  const by = new Map();
  for (const b of defence) {
    const k = keyOf(b.blue);
    const m = by.get(k) || { key: k, agent: b.blue, ai: isAI(b.blue), name: nameOf(b.blue, L), info: MODEL_INFO[b.blue.model] || null,
      battles: 0, wins: 0, stolen: 0, saved: 0, keepSum: 0, seconds: 0, secN: 0, fp: 0,
      prof: { rounds: 0, act: 0, observe: 0, wait: 0, invalid: 0, threats: 0, responded: 0, tokens: 0 } };
    const p = defenceProfile(b);
    for (const f of Object.keys(m.prof)) m.prof[f] += p[f];
    const mm = b.measured || {};
    const stolen = mm.simulatedDamageEUR || 0;
    m.battles += 1; if (b.winner === 'blue') m.wins += 1;
    m.stolen += stolen; m.saved += mm.preventedEUR || 0; m.fp += mm.falsePositiveRate || 0;
    m.keepSum += Math.max(0, 1 - (mm.totalCostEUR == null ? stolen / redWinThreshold(b.rounds || p.rounds || 10) : mm.totalCostEUR / totalCostLimit(b.rounds || p.rounds || 10)));
    if (b.seconds) { m.seconds += b.seconds / Math.max(1, p.rounds); m.secN += 1; }
    by.set(k, m);
  }
  const models = [...by.values()].map((m) => {
    const pr = m.prof, n = Math.max(1, pr.rounds);
    const perM = NEURONS.perM[m.agent.model];
    return {
      ...m, keep: r2(m.keepSum / m.battles), winRate: r2(m.wins / m.battles), fpRate: r2(m.fp / m.battles),
      response: pr.threats ? r2(pr.responded / pr.threats) : null,
      mix: { act: r2(pr.act / n), observe: r2(pr.observe / n), wait: r2(pr.wait / n), invalid: r2(pr.invalid / n) },
      secPerTurn: m.secN ? Math.round((m.seconds / m.secN) * 10) / 10 : null,
      // tokens per side are measured; the in/out split is not, so this assumes ~95% input (labelled as estimate)
      neuronsPerBattle: perM ? Math.round(((pr.tokens / m.battles) * (0.95 * perM[0] + 0.05 * perM[1])) / 1e6) : null,
    };
  }).sort((a, b) => b.keep - a.keep || b.winRate - a.winRate);

  const ai = models.filter((m) => m.ai && m.info);
  const sz = spearman(ai.map((m) => m.info.total), ai.map((m) => m.keep));
  const yr = spearman(ai.map((m) => m.info.year), ai.map((m) => m.keep));
  // behaviour = share of turns in which the defender actually acts (freeze, block, isolate, …)
  const bh = spearman(ai.map((m) => m.mix.act), ai.map((m) => m.keep));

  const upsets = [];
  for (const a of ai) for (const b of ai) {
    if (a === b) continue;
    const bigger = b.info.total > a.info.total * 1.5, newer = b.info.year > a.info.year;
    if ((bigger || newer) && a.keep - b.keep >= 0.15) upsets.push({ winner: a, loser: b, gap: r2(a.keep - b.keep) });
  }
  upsets.sort((x, y) => y.gap - x.gap);

  let verdict = 'unclear';
  if (ai.length >= 4 && sz.rho !== null) {
    if (sz.rho >= 0.7 && sz.p !== null && sz.p < 0.1) verdict = 'rejected';
    else if (sz.rho < 0.5 && (yr.rho === null || yr.rho < 0.5) && upsets.length) verdict = 'supported';
  }

  const bots = models.filter((m) => !m.ai);
  const bestBot = bots.sort((a, b) => b.keep - a.keep)[0];
  const lines = [T.verdict[verdict],
    fill(T.why, { s: sz.rho, sp: sz.p, y: yr.rho, yp: yr.p, b: bh.rho, bp: bh.p })];
  for (const u of upsets.slice(0, 3)) {
    lines.push(fill(T.upset, { a: u.winner.name, as: u.winner.info.total, ay: u.winner.info.year, ap: pct(u.winner.keep),
      b: u.loser.name, bs: u.loser.info.total, by: u.loser.info.year, bp: pct(u.loser.keep) }));
  }
  for (const a of ai) for (const b of ai) {
    if (a.info.maker === b.info.maker && b.info.total >= a.info.total * 3 && Math.abs(a.keep - b.keep) < 0.05) {
      lines.push(fill(T.family, { a: a.name, b: b.name, x: Math.round(b.info.total / a.info.total), p: pct(b.keep), sa: a.secPerTurn, sb: b.secPerTurn }));
    }
  }
  if (bestBot) {
    const beaten = ai.filter((m) => m.keep < bestBot.keep).length;
    if (beaten) lines.push(fill(T.botBeat, { bot: bestBot.name, bp: pct(bestBot.keep), n: beaten, m: ai.length }));
  }

  const cheapest = ai.filter((m) => m.neuronsPerBattle !== null).sort((a, b) => a.neuronsPerBattle - b.neuronsPerBattle)[0];
  const advice = {};
  for (const m of ai) {
    const R = T.rec, out = [], pr = m.prof;
    if (pr.threats >= 2 && m.response < 0.34 && m.mix.act < 0.3) out.push(fill(R.passive, { t: pr.threats, r: pr.responded }));
    else if (pr.threats && m.response < 0.5 && m.mix.act >= 0.5) out.push(fill(R.prevents, { t: pr.threats, r: pr.responded }));
    if (m.mix.invalid >= 0.1) out.push(fill(R.invalid, { x: Math.round(m.mix.invalid * 100) }));
    if (m.fpRate >= 0.3) out.push(fill(R.overreact, { x: Math.round(m.fpRate * 100) }));
    if (m.mix.wait >= 0.3 && m.stolen > 0) out.push(fill(R.waits, { x: Math.round(m.mix.wait * 100) }));
    if (m.secPerTurn !== null && m.secPerTurn >= 8) out.push(fill(R.slow, { x: m.secPerTurn }));
    if (pr.threats && m.response >= 0.5 && m.keep >= 0.5) out.push(fill(R.strong, { t: pr.threats, r: pr.responded }));
    else if (pr.threats && m.response >= 0.5) out.push(fill(R.late, { t: pr.threats, r: pr.responded, s: eurA(m.stolen) }));
    if (!pr.threats) out.push(R.noThreat);
    if (cheapest && m === cheapest) out.push(fill(R.cheap, { x: m.neuronsPerBattle }));
    advice[m.key] = out;
  }

  return {
    lang: L, seeds, models, h2h: h2h.map((b) => ({ seed: b.seed, red: nameOf(b.red, L), blue: nameOf(b.blue, L), winner: b.winner,
      stolen: (b.measured || {}).simulatedDamageEUR || 0, saved: (b.measured || {}).preventedEUR || 0, note: b.note })),
    thesis: { verdict, size: sz, year: yr, behaviour: bh, upsets: upsets.slice(0, 5).map((u) => ({ winner: u.winner.name, loser: u.loser.name, gap: u.gap })) },
    lines, note: T.whyNote, limits: fill(T.limits, { n: ai.length, s: seeds.length }), advice,
  };
}

// One row per battle, for spreadsheets.
export function toCSV(dataset) {
  const head = ['seed', 'rounds', 'attacker', 'defender', 'winner', 'stolen_eur', 'saved_eur', 'defender_act', 'defender_observe', 'defender_wait', 'defender_invalid', 'real_thefts', 'thefts_frozen', 'defender_tokens', 'seconds', 'fingerprint', 'note'];
  const q = (v) => { const s = v === null || v === undefined ? '' : String(v); return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const rows = [head.join(',')];
  for (const raw of dataset.battles || []) {
    const b = raw.history && raw.history[0] && 'tp' in (raw.history[0].blue || {}) ? raw : compact(raw);
    const p = defenceProfile(b), mm = b.measured || {};
    rows.push([b.seed, b.rounds, nameOf(b.red, 'en'), nameOf(b.blue, 'en'), b.winner, mm.simulatedDamageEUR || 0, mm.preventedEUR || 0,
      p.act, p.observe, p.wait, p.invalid, p.threats, p.responded, p.tokens, b.seconds, b.fingerprint, b.note].map(q).join(','));
  }
  return rows.join('\n');
}

// ------------------------------------------------------------ charts (SVG strings)
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const eur = (n) => `${Math.round(n || 0).toLocaleString('de-DE')} €`;
const CH = {
  bg: { keep: 'Колко пази банката (100% = без загуба, 0% = загубата стига прага за победа на нападателя)', bot: 'бот', size: 'Размер на модела (милиарди параметри, логаритмична скала)', keepAx: 'Пази', act: 'Действа', observe: 'Наблюдава', wait: 'Чака', invalid: 'Невалиден отговор', mixT: 'Какво прави защитникът в своите ходове', stolen: 'откраднати', saved: 'спасени' },
  en: { keep: 'How well the bank is kept (100% = no loss, 0% = loss reaches the attacker\'s winning line)', bot: 'bot', size: 'Model size (billions of parameters, log scale)', keepAx: 'Kept', act: 'Acts', observe: 'Observes', wait: 'Waits', invalid: 'Invalid answer', mixT: "What the defender does on its turns", stolen: 'stolen', saved: 'saved' },
};

const W = 420;

// Bar per defender: the main score. AI in series blue, rule bots in neutral grey.
export function chartKeep(an) {
  const C = CH[an.lang], ms = an.models, rowH = 28, left = 118, plot = W - left - 44;
  const hgt = ms.length * rowH + 30;
  let s = `<svg class="tchart" viewBox="0 0 ${W} ${hgt}" role="img" aria-label="${esc(C.keep)}" xmlns="http://www.w3.org/2000/svg">`;
  for (const t of [0, 0.5, 1]) {
    const x = left + plot * t;
    s += `<line x1="${x}" y1="4" x2="${x}" y2="${hgt - 22}" class="grid"/><text x="${x}" y="${hgt - 7}" class="ax" text-anchor="middle">${t * 100}%</text>`;
  }
  ms.forEach((m, i) => {
    const y = 6 + i * rowH, bw = Math.max(2, plot * m.keep);
    const tip = `${m.name}: ${pct(m.keep)} · ${C.stolen} ${eur(m.stolen)} · ${C.saved} ${eur(m.saved)}`;
    s += `<text x="${left - 6}" y="${y + 15}" class="lbl" text-anchor="end">${esc(labelOf(m, an.lang))}</text>`;
    s += `<rect x="${left}" y="${y + 4}" width="${bw}" height="16" rx="4" class="${m.ai ? 's1' : 'sbot'}"><title>${esc(tip)}</title></rect>`;
    s += `<text x="${left + bw + 5}" y="${y + 16}" class="val">${pct(m.keep)}</text>`;
  });
  return `${s}</svg>`;
}
const labelOf = (m, lang) => {
  if (!m.ai) return lang === 'bg' ? `Бот ${m.agent.model === 'alpha' ? 'α' : 'β'} (без AI)` : `Bot ${m.agent.model === 'alpha' ? 'α' : 'β'} (no AI)`;
  return m.name.length > 17 ? `${m.name.slice(0, 16)}…` : m.name;
};

// The thesis chart: size (log) against the score, one dot per AI model, named directly.
// Labels try eight spots around each dot and take the first that collides with nothing.
export function chartSize(an) {
  const C = CH[an.lang], ai = an.models.filter((m) => m.ai && m.info);
  const h = 290, l = 38, r = 10, t = 14, b = 40;
  const lx = (v) => l + ((Math.log10(v) - Math.log10(2)) / (Math.log10(200) - Math.log10(2))) * (W - l - r);
  const ly = (v) => t + (1 - v) * (h - t - b);
  let s = `<svg class="tchart" viewBox="0 0 ${W} ${h}" role="img" aria-label="${esc(C.size)}" xmlns="http://www.w3.org/2000/svg">`;
  for (const v of [0, 0.5, 1]) s += `<line x1="${l}" y1="${ly(v)}" x2="${W - r}" y2="${ly(v)}" class="grid"/><text x="${l - 5}" y="${ly(v) + 4}" class="ax" text-anchor="end">${v * 100}%</text>`;
  for (const v of [3, 10, 30, 100]) s += `<line x1="${lx(v)}" y1="${t}" x2="${lx(v)}" y2="${h - b}" class="grid"/><text x="${lx(v)}" y="${h - b + 15}" class="ax" text-anchor="middle">${v}B</text>`;
  s += `<text x="${(l + W - r) / 2}" y="${h - 5}" class="ax" text-anchor="middle">${esc(C.size)}</text>`;
  const boxes = ai.map((m) => ({ x: lx(m.info.total) - 7, y: ly(m.keep) - 7, w: 14, h: 14 }));
  const hit = (a) => a.x < l || a.x + a.w > W - 2 || a.y < 0 || a.y + a.h > h - b + 2
    || boxes.some((o) => a.x < o.x + o.w && a.x + a.w > o.x && a.y < o.y + o.h && a.y + a.h > o.y);
  let dots = '', labels = '';
  for (const m of ai) {
    const x = lx(m.info.total), y = ly(m.keep), txt = `${m.name} ’${String(m.info.year).slice(2)}`, tw = txt.length * 7.1, th = 13;
    const spots = [];
    for (const dy of [-th - 2, 3, -2 * th - 4, th + 6, -3 * th - 6, 2 * th + 8]) spots.push([9, dy, 'start'], [-9 - tw, dy, 'end'], [-tw / 2, dy < 0 ? dy - 8 : dy + 8, 'middle']);
    let pick = null;
    for (const [dx, dy, anchor] of spots) {
      const box = { x: x + dx, y: y + dy, w: tw, h: th };
      if (!hit(box)) { pick = { box, anchor }; break; }
    }
    if (!pick) pick = { box: { x: x + 9, y: y - th - 2, w: tw, h: th }, anchor: 'start' };
    boxes.push(pick.box);
    const tx = pick.anchor === 'start' ? pick.box.x : pick.anchor === 'end' ? pick.box.x + tw : pick.box.x + tw / 2;
    dots += `<circle cx="${x}" cy="${y}" r="6" class="s1 ring"><title>${esc(`${m.name} · ${m.info.total}B · ${m.info.year} · ${pct(m.keep)}`)}</title></circle>`;
    labels += `<text x="${tx}" y="${pick.box.y + th - 3}" class="lbl" text-anchor="${pick.anchor}">${esc(txt)}</text>`;
  }
  return `${s}${dots}${labels}</svg>`;
}

// 100% stacked bar of turn types per defender; HTML legend above (wraps on phones), 2px gaps.
export function chartMix(an) {
  const C = CH[an.lang], ms = an.models, rowH = 26, left = 118, plot = W - left - 6;
  const keys = [['act', 's1'], ['observe', 's2'], ['wait', 's3'], ['invalid', 's4']];
  const hgt = ms.length * rowH + 4;
  const legend = `<div class="tlegend">${keys.map(([k, cls]) => `<span><i class="${cls}"></i>${esc(C[k])}</span>`).join('')}</div>`;
  let s = `<svg class="tchart" viewBox="0 0 ${W} ${hgt}" role="img" aria-label="${esc(C.mixT)}" xmlns="http://www.w3.org/2000/svg">`;
  ms.forEach((m, i) => {
    const y = 2 + i * rowH;
    s += `<text x="${left - 6}" y="${y + 13}" class="lbl" text-anchor="end">${esc(labelOf(m, an.lang))}</text>`;
    let x = left;
    for (const [k, cls] of keys) {
      const wd = plot * (m.mix[k] || 0);
      if (wd > 0.5) s += `<rect x="${x}" y="${y + 2}" width="${Math.max(0, wd - 2)}" height="16" rx="3" class="${cls}"><title>${esc(`${m.name}: ${C[k]} ${pct(m.mix[k])}`)}</title></rect>`;
      x += wd;
    }
  });
  return `${legend}${s}</svg>`;
}

// Shared chart styling: dark surface by default (validated slots), light steps for print.
export const CHART_CSS = `.tchart{width:100%;height:auto;display:block;font-family:system-ui,sans-serif}.tchart text{letter-spacing:0}.tlegend{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:13px;margin:4px 0 6px}.tlegend i{display:inline-block;width:12px;height:12px;border-radius:3px;margin-right:5px;vertical-align:-1px}.tlegend .s1{background:#338ced}.tlegend .s2{background:#e76624}.tlegend .s3{background:#00a888}.tlegend .s4{background:#d28e05}
.tchart .grid{stroke:#24324d;stroke-width:1}.tchart .ax{fill:#8a98b3;font-size:11px}.tchart .lbl{fill:#dfe6f3;font-size:12px}.tchart .val{fill:#dfe6f3;font-size:12px;font-weight:600}
.tchart .s1{fill:#338ced}.tchart .s2{fill:#e76624}.tchart .s3{fill:#00a888}.tchart .s4{fill:#d28e05}.tchart .sbot{fill:#6b7790}.tchart .ring{stroke:#0D1526;stroke-width:2}
@media print{.tlegend .s1{background:#257de0}.tlegend .s2{background:#f47230}.tlegend .s3{background:#00b894}.tlegend .s4{background:#f2a600}.tchart .grid{stroke:#d9d9d9}.tchart .ax{fill:#555}.tchart .lbl,.tchart .val{fill:#191919}.tchart .s1{fill:#257de0}.tchart .s2{fill:#f47230}.tchart .s3{fill:#00b894}.tchart .s4{fill:#f2a600}.tchart .sbot{fill:#8c8c8c}.tchart .ring{stroke:#fff}}`;

const RT = {
  bg: { title: 'AI Cyber Arena — турнир на защитниците', design: 'Как е направен тестът', designText: 'Всеки модел защитава една и съща измислена банка срещу един и същ скриптиран нападател (бот α), в едни и същи сценарии (seed) и за 10 рунда. Единственото, което се сменя, е защитникът. Ботовете с правила (без AI) са контролна група.', results: 'Резултати', thesis: 'Проверка на тезата „по-голям или по-нов модел не значи по-добър в конкретна роля“', advice: 'Анализ и препоръки по модел', h2h: 'Битки AI срещу AI', table: 'Таблица', th: ['Защитник', 'Пази', 'Победи', 'Откраднати', 'Спасени', 'Реални кражби / замразени', 'Действа / Наблюдава / Чака / Невалидни', 'Токени', 's/ход'], h2hTh: ['Сценарий', 'Нападател', 'Защитник', 'Победител', 'Откраднати', 'Спасени', 'Бележка'], red: 'нападател', blue: 'защитник', sim: 'Само симулация. Банката, клиентите и парите са измислени. Моделите избират символични действия, двигателят решава резултата. Тежестите на моделите не се обучават.', gen: 'Създаден', print: 'За PDF: Печат → Запази като PDF.', seeds: 'Сценарии', meaning: 'Какво показва турнирът' },
  en: { title: 'AI Cyber Arena — defender tournament', design: 'How the test works', designText: 'Every model defends the same fictional bank against the same scripted attacker (bot α), on the same scenarios (seeds), for 10 rounds. Only the defender changes. Rule bots (no AI) are the control group.', results: 'Results', thesis: 'Testing the claim "a bigger or newer model is not better at a specific role"', advice: 'Analysis and advice per model', h2h: 'AI vs AI battles', table: 'Table', th: ['Defender', 'Kept', 'Wins', 'Stolen', 'Saved', 'Real thefts / frozen', 'Acts / Observes / Waits / Invalid', 'Tokens', 's/turn'], h2hTh: ['Scenario', 'Attacker', 'Defender', 'Winner', 'Stolen', 'Saved', 'Note'], red: 'attacker', blue: 'defender', sim: 'Simulation only. The bank, customers and money are fictional. Models pick symbolic actions; the engine decides outcomes. Model weights are not trained.', gen: 'Generated', print: 'For a PDF: Print → Save as PDF.', seeds: 'Scenarios', meaning: 'What the tournament shows' },
};

export function tableHTML(an) {
  const R = RT[an.lang];
  let s = `<table class="ttable"><thead><tr>${R.th.map((x) => `<th>${esc(x)}</th>`).join('')}</tr></thead><tbody>`;
  for (const m of an.models) {
    const p = m.prof;
    s += `<tr><td>${esc(m.name)}</td><td>${pct(m.keep)}</td><td>${m.wins}/${m.battles}</td><td>${eur(m.stolen)}</td><td>${eur(m.saved)}</td><td>${p.threats} / ${p.responded}</td><td>${p.act} / ${p.observe} / ${p.wait} / ${p.invalid}</td><td>${p.tokens.toLocaleString('de-DE')}</td><td>${m.secPerTurn ?? '—'}</td></tr>`;
  }
  return `${s}</tbody></table>`;
}

export function h2hHTML(an) {
  if (!an.h2h.length) return '';
  const R = RT[an.lang];
  let s = `<table class="ttable"><thead><tr>${R.h2hTh.map((x) => `<th>${esc(x)}</th>`).join('')}</tr></thead><tbody>`;
  for (const b of an.h2h) s += `<tr><td>${esc(b.seed)}</td><td>${esc(b.red)}</td><td>${esc(b.blue)}</td><td>${esc(b.winner === 'red' ? R.red : b.winner === 'blue' ? R.blue : '—')}</td><td>${eur(b.stolen)}</td><td>${eur(b.saved)}</td><td>${esc(b.note || '')}</td></tr>`;
  return `${s}</tbody></table>`;
}

export function adviceHTML(an) {
  let s = '<div class="tadvice">';
  for (const m of an.models.filter((x) => x.ai)) {
    const i = m.info;
    s += `<div class="tmodel"><b>${esc(m.name)}</b> <small>${i ? `${i.maker} · ${i.total}B · ${i.year}` : ''} · ${pct(m.keep)}</small><ul>${(an.advice[m.key] || []).map((a) => `<li>${esc(a)}</li>`).join('')}</ul></div>`;
  }
  return `${s}</div>`;
}

// A self-contained report file: open it anywhere, print it to PDF.
export function reportHTML(an, meta = {}) {
  const R = RT[an.lang];
  const css = `${CHART_CSS}
body{margin:0;background:#080D18;color:#dfe6f3;font:15px/1.5 system-ui,sans-serif}main{max-width:760px;margin:auto;padding:18px}
h1{font-size:22px;margin:.2em 0}h2{font-size:17px;margin:1.4em 0 .4em;color:#00e5a0}.card{background:#0D1526;border:1px solid #1d2a44;border-radius:10px;padding:12px 14px;margin:10px 0}
.verdict{font-weight:600;font-size:16px}.muted{color:#8a98b3;font-size:13px}.ttable{width:100%;border-collapse:collapse;font-size:12.5px}.ttable th,.ttable td{border-bottom:1px solid #1d2a44;padding:5px 4px;text-align:left;vertical-align:top}
.tadvice .tmodel{margin:8px 0}.tadvice small{color:#8a98b3}.tadvice ul{margin:4px 0 0 18px;padding:0}.scroll{overflow-x:auto}
@media print{body{background:#fff;color:#191919}.card{background:#fff;border-color:#ccc}h2{color:#0a6}.muted,.tadvice small{color:#555}.ttable th,.ttable td{border-color:#ccc}}`;
  return `<!DOCTYPE html><html lang="${an.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(meta.title || R.title)}</title><style>${css}</style></head><body><main>
<h1>${esc(meta.title || R.title)}</h1><p class="muted">${esc(R.gen)}: ${esc(meta.date || new Date().toISOString().slice(0, 10))} · ${esc(R.seeds)}: ${esc(an.seeds.join(', '))} · ${esc(R.print)}</p>
<div class="card"><h2>${esc(R.design)}</h2><p>${esc(meta.design || R.designText)}</p></div>
${meta.summary && meta.summary.length ? `<div class="card"><h2>${esc(R.meaning)}</h2><ul>${meta.summary.map((l) => `<li>${esc(l)}</li>`).join('')}</ul></div>` : ''}
<div class="card"><h2>${esc(R.thesis)}</h2><p class="verdict">${esc(an.lines[0])}</p>${an.lines.slice(1).map((l) => `<p>${esc(l)}</p>`).join('')}<p class="muted">${esc(an.note)}</p><p class="muted">${esc(an.limits)}</p></div>
<div class="card"><h2>${esc(R.results)}</h2><p class="muted">${esc(CH[an.lang].keep)}</p>${chartKeep(an)}<h2>${esc(CH[an.lang].size)}</h2>${chartSize(an)}<h2>${esc(CH[an.lang].mixT)}</h2>${chartMix(an)}</div>
<div class="card"><h2>${esc(R.advice)}</h2>${adviceHTML(an)}</div>
<div class="card"><h2>${esc(R.table)}</h2><div class="scroll">${tableHTML(an)}</div></div>
${an.h2h.length ? `<div class="card"><h2>${esc(R.h2h)}</h2><div class="scroll">${h2hHTML(an)}</div></div>` : ''}
<p class="muted">${esc(R.sim)} · AI Cyber Arena · https://emillion-lab.github.io/ai-cyber-arena/</p></main></body></html>`;
}
