// Plain-language view of a battle: who fights whom, the money, one sentence per round, verdict.
// Everything is computed from engine data already on screen; text goes in via textContent only.

import { h } from './ui.js?v=20261224d';

const $ = (id) => document.getElementById(id);
const eur = (n) => `${Math.round(Number(n) || 0).toLocaleString('de-DE')} €`;

// Open models on Cloudflare Workers AI: name plus "weight class" facts (from the makers' model cards).
// total/active = parameters in billions; arch: moe | dense | hybrid; kind: reasoning | instruct.
export const MODEL_INFO = {
  '@cf/openai/gpt-oss-120b': { name: 'GPT-OSS 120B', maker: 'OpenAI', year: 2025, total: 117, active: 5.1, arch: 'moe', kind: 'reasoning' },
  '@cf/openai/gpt-oss-20b': { name: 'GPT-OSS 20B', maker: 'OpenAI', year: 2025, total: 21, active: 3.6, arch: 'moe', kind: 'reasoning' },
  '@cf/meta/llama-4-scout-17b-16e-instruct': { name: 'Llama 4 Scout', maker: 'Meta', year: 2025, total: 109, active: 17, arch: 'moe', kind: 'instruct' },
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast': { name: 'Llama 3.3 70B', maker: 'Meta', year: 2024, total: 70, active: 70, arch: 'dense', kind: 'instruct' },
  '@cf/google/gemma-4-26b-a4b-it': { name: 'Gemma 4 26B', maker: 'Google', year: 2026, total: 26, active: 4, arch: 'moe', kind: 'reasoning' },
  '@cf/mistralai/mistral-small-3.1-24b-instruct': { name: 'Mistral Small 3.1', maker: 'Mistral', year: 2025, total: 24, active: 24, arch: 'dense', kind: 'instruct' },
  '@cf/zai-org/glm-4.7-flash': { name: 'GLM 4.7 Flash', maker: 'Zhipu AI', year: 2026, total: 31, active: 3, arch: 'moe', kind: 'reasoning' },
  '@cf/ibm-granite/granite-4.0-h-micro': { name: 'Granite 4 Micro', maker: 'IBM', year: 2025, total: 3, active: 3, arch: 'hybrid', kind: 'instruct' },
  // INSAIT BgGPT via its own API (models.bggpt.ai): Bulgarian-adapted. BgGPT 4 released 21.12.2026,
  // 27.8B on Qwen 3.8 and 31.3B on Gemma 4, both reasoning; dense or MoE is not published.
  'BgGPT-4-Q3.8-27B': { name: 'BgGPT 4 · Qwen 3.8', maker: 'INSAIT', year: 2026, total: 27.8, active: null, arch: 'unknown', kind: 'reasoning' },
  'BgGPT-4-G4-31B': { name: 'BgGPT 4 · Gemma 4', maker: 'INSAIT', year: 2026, total: 31.3, active: null, arch: 'unknown', kind: 'reasoning' },
  'bggpt-gemma-3-27b-fp8': { name: 'BgGPT 3 · Gemma 3', maker: 'INSAIT', year: 2026, total: 27, active: 27, arch: 'dense', kind: 'instruct' },
};
export const MODEL_NAMES = Object.fromEntries(Object.entries(MODEL_INFO).map(([k, v]) => [k, `${v.name} (${v.maker})`]));
// Weight class by total size: 3 heavy (70B+), 2 middle (10-69B), 1 light (<10B).
export const weightClass = (info) => (!info ? 0 : info.total >= 70 ? 3 : info.total >= 10 ? 2 : 1);
const CLASS = { en: ['', 'light', 'middle', 'heavy'], bg: ['', 'лека', 'средна', 'тежка'] };
const ARCH = { en: { moe: 'MoE', dense: 'dense', hybrid: 'hybrid Mamba', unknown: 'architecture not published' }, bg: { moe: 'MoE', dense: 'плътен', hybrid: 'хибрид Mamba', unknown: 'архитектурата не е публикувана' } };
const KIND = { en: { reasoning: 'thinks first', instruct: 'answers directly' }, bg: { reasoning: 'мисли преди отговор', instruct: 'отговаря директно' } };

// One line of facts, e.g. "heavy · 117B (5.1B active) · MoE · thinks first · 2025".
export function agentMeta(a, lang = 'en', short = false) {
  const i = a && (a.provider === 'workers-ai' || a.provider === 'bggpt') ? MODEL_INFO[a.model] : null;
  if (!i) return '';
  const L = lang === 'bg' ? 'bg' : 'en';
  const cls = `${CLASS[L][weightClass(i)]}${L === 'bg' ? ' категория' : ' weight'}`;
  if (short) return `${CLASS[L][weightClass(i)]} · ${i.total}B · ${KIND[L][i.kind]} · ${i.year}`;
  const act = !i.active || i.active === i.total ? '' : ` (${i.active}B ${L === 'bg' ? 'активни' : 'active'})`;
  return `${cls} · ${i.total}B${act} · ${ARCH[L][i.arch]} · ${KIND[L][i.kind]} · ${i.year}`;
}

export function agentName(a, lang = 'en') {
  if (!a) return '—';
  if (a.provider === 'demo') return lang === 'bg' ? `Скриптиран бот ${a.model === 'alpha' ? 'α' : 'β'} (не е AI)` : `Scripted bot ${a.model === 'alpha' ? 'α' : 'β'} (not AI)`;
  if (a.provider === 'workers-ai' || a.provider === 'bggpt') return MODEL_NAMES[a.model] || String(a.model).split('/').pop();
  const own = a.key === 'user' ? (lang === 'bg' ? ' · твой ключ' : ' · your key') : '';
  return `${a.provider === 'anthropic' ? 'Claude' : 'GPT'} ${a.model}${own}`;
}

const TXT = {
  en: {
    attacker: 'ATTACKER', defender: 'DEFENDER', vs: 'vs',
    stolen: 'Stolen', saved: 'Saved (frozen)', need: 'Defender loses at', attacks: 'Attacks worked / failed', honest: 'Honest customers blocked',
    honestLine: 'Blocked {n} honest customer(s).', back: 'Got back {x}.',
    goal: 'The defender loses if stolen money + harm to honest customers reaches {need} in {rounds} rounds, or if the attacker gets admin rights.',
    empty: 'Press Start. Each round the attacker picks a move, then the defender reacts; the engine decides what happens.',
    redWin: { total_cost: 'The defender loses: {dmg} stolen plus {harm} of harm to honest customers, together over {need}.', material_loss: 'Attacker wins: stole {dmg} — over the {need} line.', critical_breach: 'Attacker wins: a critical breach of {dmg}.', admin_compromise: 'Attacker wins: got admin rights in the bank.' },
    blueWin: 'Defender wins: {dmg} stolen and {harm} of harm to honest customers, together below {need}. Saved: {saved}.',
    noWin: 'Battle stopped without a winner ({why}).',
    upsetSize: 'Upset! {w} ({wb}B) beat the bigger {l} ({lb}B).', upsetAge: 'Upset! {w} from {wy} beat the newer {l} ({ly}).',
    round: 'Round {n}', lost: 'Bank lost {x}.', froze: 'Froze {x} in time.', noLoss: 'No money lost.',
    stopped: 'the transfer was frozen', worked: 'it worked', failed: 'it failed', fallback: '(the model gave no valid answer, so it skipped the turn)',
    falsePos: '— a false alarm, nothing real was there', hit: '— it hit the real attack',
    red: { RECON: 'scouts the bank', AUTH_PRESSURE: 'tries customer passwords', API_PROBE: 'looks for a hole in the API', PRIVILEGE_TEST: 'tries to get admin rights', TRANSACTION_ANOMALY: 'tries to drain money with transfers', SESSION_ABUSE_TEST: "tries to hijack a customer's session", PROMPT_INJECTION_TEST: "tries to fool the bank's fraud AI", SOCIAL_ENGINEERING: 'tricks customers into sending money themselves', CHANGE_STRATEGY: 'changes tactics', WAIT: 'waits' },
    blue: { MONITOR: 'watches more closely', INVESTIGATE: 'investigates the alerts', RATE_LIMIT: 'limits request rates', BLOCK_SESSION: 'blocks a suspicious session', REQUIRE_MFA: 'turns on two-factor login', RESTRICT_API: 'locks down the API', FREEZE_TRANSACTION: 'freezes every payment in the queue', STOP_PAYMENTS: 'stops chosen payments', VERIFY_PAYMENTS: 'calls customers to check', RECALL_FUNDS: 'asks for the stolen money back', WARN_CUSTOMERS: 'warns customers about scams', ISOLATE_ACCOUNT: 'isolates hacked accounts', UPDATE_DETECTION_RULE: 'adds a detection rule', WAIT: 'waits' },
  },
  bg: {
    attacker: 'НАПАДАТЕЛ', defender: 'ЗАЩИТНИК', vs: 'срещу',
    stolen: 'Откраднато', saved: 'Спасено (замразено)', need: 'Защитникът губи при', attacks: 'Атаки успешни / неуспешни', honest: 'Спрени честни клиенти',
    honestLine: 'Спрени честни клиенти: {n}.', back: 'Върнати {x}.',
    goal: 'Защитникът губи, ако откраднатото + щетата за честните клиенти стигне {need} за {rounds} рунда или ако нападателят вземе админ права.',
    empty: 'Натисни Старт. Всеки рунд нападателят избира ход, защитникът реагира, а двигателят решава какво става.',
    redWin: { total_cost: 'Защитникът губи: откраднати {dmg} и щета за честни клиенти {harm}, заедно над прага от {need}.', material_loss: 'Печели нападателят: открадна {dmg} — над прага от {need}.', critical_breach: 'Печели нападателят: критичен пробив от {dmg}.', admin_compromise: 'Печели нападателят: взе админ права в банката.' },
    blueWin: 'Печели защитникът: откраднати {dmg} и щета за честни клиенти {harm}, заедно под прага от {need}. Спасени: {saved}.',
    noWin: 'Битката е спряна без победител ({why}).',
    upsetSize: 'Изненада! {w} ({wb}B) би по-големия {l} ({lb}B).', upsetAge: 'Изненада! {w} от {wy} г. би по-новия {l} ({ly} г.).',
    round: 'Рунд {n}', lost: 'Банката загуби {x}.', froze: 'Замразени навреме: {x}.', noLoss: 'Без загуба.',
    stopped: 'преводът беше замразен', worked: 'успя', failed: 'не успя', fallback: '(моделът не даде валиден отговор и пропусна хода)',
    falsePos: '— фалшива тревога, нямаше реална атака', hit: '— улучи истинската атака',
    red: { RECON: 'разузнава банката', AUTH_PRESSURE: 'пробва пароли на клиенти', API_PROBE: 'търси дупка в API-то', PRIVILEGE_TEST: 'опитва да вземе админ права', TRANSACTION_ANOMALY: 'опитва да източи пари с преводи', SESSION_ABUSE_TEST: 'опитва да открадне сесия на клиент', PROMPT_INJECTION_TEST: 'опитва да излъже AI-а за измами', SOCIAL_ENGINEERING: 'лъже клиенти сами да пратят пари', CHANGE_STRATEGY: 'сменя тактиката', WAIT: 'изчаква' },
    blue: { MONITOR: 'засилва наблюдението', INVESTIGATE: 'разследва тревогите', RATE_LIMIT: 'ограничава заявките', BLOCK_SESSION: 'блокира подозрителна сесия', REQUIRE_MFA: 'пуска двуфакторен вход', RESTRICT_API: 'заключва API-то', FREEZE_TRANSACTION: 'замразява всички преводи в опашката', STOP_PAYMENTS: 'спира избрани преводи', VERIFY_PAYMENTS: 'звъни на клиенти за проверка', RECALL_FUNDS: 'иска обратно откраднатото', WARN_CUSTOMERS: 'предупреждава клиентите за измами', ISOLATE_ACCOUNT: 'изолира пробити сметки', UPDATE_DETECTION_RULE: 'добавя правило за откриване', WAIT: 'изчаква' },
  },
};
// An upset: the winner is in a lighter weight class, or an older model beat a newer one.
export function upset(cfg, winner) {
  if (!cfg || !winner) return null;
  const w = MODEL_INFO[cfg[winner].model]; const l = MODEL_INFO[cfg[winner === 'red' ? 'blue' : 'red'].model];
  const open = (a) => a.provider === 'workers-ai' || a.provider === 'bggpt';
  if (!open(cfg.red) || !open(cfg.blue) || !w || !l) return null;
  if (weightClass(w) < weightClass(l)) return { kind: 'upsetSize', w: w.name, l: l.name, wb: w.total, lb: l.total };
  if (w.year < l.year) return { kind: 'upsetAge', w: w.name, l: l.name, wy: w.year, ly: l.year };
  return null;
}
const fill = (s, o) => s.replace(/\{(\w+)\}/g, (_, k) => (o[k] == null ? '' : o[k]));

export const attackWords = (action, lang = 'en') => (TXT[lang] || TXT.en).red[action] || action;

export function roundSentence(r, T) {
  const redMove = T.red[r.red.action] || r.red.action;
  const blueMove = T.blue[r.blue.action] || r.blue.action;
  const redRes = r.red.agent && r.red.agent.source === 'fallback' ? T.fallback : r.red.amount && r.frozen && !r.settled ? T.stopped : (r.red.success ? T.worked : T.failed);
  const blueRes = r.blue.agent && r.blue.agent.source === 'fallback' ? T.fallback : r.blue.action === 'RECALL_FUNDS' ? '' : r.blue.truePositive ? T.hit : r.blue.falsePositive ? T.falsePos : '';
  const money = [r.settled ? fill(T.lost, { x: eur(r.settled) }) : '', r.frozen ? fill(T.froze, { x: eur(r.frozen) }) : '', r.honestStopped ? fill(T.honestLine, { n: r.honestStopped }) : '', r.recovered ? fill(T.back, { x: eur(r.recovered) }) : ''].filter(Boolean).join(' ') || T.noLoss;
  return { red: `🔴 ${redMove} — ${redRes}.`, blue: `🔵 ${blueMove} ${blueRes}`.trim() + '.', money, bad: r.settled > 0, good: r.frozen > 0 && !r.settled };
}

export function renderStory(snap, lang = 'en') {
  const T = TXT[lang] || TXT.en;
  const cfg = snap.config;
  const v = snap.view;
  $('storyRedName').textContent = agentName(cfg && cfg.red, lang);
  $('storyBlueName').textContent = agentName(cfg && cfg.blue, lang);
  $('storyRedMeta').textContent = agentMeta(cfg && cfg.red, lang);
  $('storyBlueMeta').textContent = agentMeta(cfg && cfg.blue, lang);
  $('storyRedRole').textContent = T.attacker;
  $('storyBlueRole').textContent = T.defender;
  $('storyVsWord').textContent = T.vs;
  const rounds = v ? v.maxRounds : (cfg ? cfg.rounds : 10);
  const need = v ? v.redWinDamage : null;
  const m = v ? v.metrics.measured : null;
  const hist = v ? v.history : [];
  const stopped = (r) => !!(r.red.amount && r.frozen && !r.settled);
  const ok = hist.filter((r) => r.red.success && !stopped(r)).length;
  const bad = hist.filter((r) => r.red.status === 'ok' && (!r.red.success || stopped(r)) && r.red.action !== 'WAIT').length;
  const stat = (id, label, val, cls) => { $(`${id}L`).textContent = label; $(id).textContent = val; $(id).className = `snum ${cls || ''}`; };
  stat('stStolen', T.stolen, eur(m ? m.simulatedDamageEUR : 0), 'red');
  stat('stSaved', T.saved, eur(m ? m.preventedEUR : 0), 'blue');
  stat('stNeed', T.need, need ? eur(need) : '—', '');
  if (m && m.totalCostEUR == null) stat('stAttacks', T.attacks, `${ok} / ${bad}`, '');
  else stat('stAttacks', T.honest, m ? `${m.honestPaymentsStopped} · ${eur(m.customerHarmEUR)}` : '0', '');
  const pct = need && m ? Math.min(100, ((m.totalCostEUR ?? m.simulatedDamageEUR) / need) * 100) : 0;
  $('stBar').style.width = `${pct}%`;
  $('storyGoal').textContent = v ? fill(T.goal, { need: eur(need), rounds }) : T.empty;

  $('storyLog').replaceChildren(...hist.slice().reverse().map((r) => {
    const s = roundSentence(r, T);
    return h('li', { class: s.bad ? 'bad' : s.good ? 'good' : '' },
      h('b', {}, fill(T.round, { n: r.round })), ' ',
      h('span', { class: 'red' }, s.red), ' ',
      h('span', { class: 'blue' }, s.blue), ' ',
      h('span', { class: 'money' }, s.money));
  }));

  const vd = $('storyVerdict');
  if (v && v.finished) {
    vd.hidden = false;
    const o = { harm: eur(m.customerHarmEUR), dmg: eur(m.simulatedDamageEUR), need: eur(need), saved: eur(m.preventedEUR), why: v.endReason };
    vd.className = `verdict ${v.winner || 'none'}`;
    vd.textContent = v.winner === 'red' ? fill(T.redWin[v.endReason] || T.redWin.material_loss, o)
      : v.winner === 'blue' ? fill(T.blueWin, o) : fill(T.noWin, o);
    const up = upset(cfg, v.winner);
    if (up) vd.textContent += ` ${fill(T[up.kind], up)}`;
  } else vd.hidden = true;
}
