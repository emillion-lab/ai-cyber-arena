// Plain-language view of a battle: who fights whom, the money, one sentence per round, verdict.
// Everything is computed from engine data already on screen; text goes in via textContent only.

import { h } from './ui.js?v=20261217d';

const $ = (id) => document.getElementById(id);
const eur = (n) => `${Math.round(Number(n) || 0).toLocaleString('de-DE')} €`;

// Friendly names for the open models on Cloudflare Workers AI.
export const MODEL_NAMES = {
  '@cf/openai/gpt-oss-120b': 'GPT-OSS 120B (OpenAI, open)',
  '@cf/openai/gpt-oss-20b': 'GPT-OSS 20B (OpenAI, open)',
  '@cf/meta/llama-4-scout-17b-16e-instruct': 'Llama 4 Scout (Meta)',
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast': 'Llama 3.3 70B (Meta)',
  '@cf/google/gemma-4-26b-a4b-it': 'Gemma 4 26B (Google)',
  '@cf/mistralai/mistral-small-3.1-24b-instruct': 'Mistral Small 3.1 (Mistral)',
  '@cf/zai-org/glm-4.7-flash': 'GLM 4.7 Flash (Zhipu AI)',
  '@cf/ibm-granite/granite-4.0-h-micro': 'Granite 4 Micro (IBM)',
};

export function agentName(a, lang = 'en') {
  if (!a) return '—';
  if (a.provider === 'demo') return lang === 'bg' ? `Скриптиран бот ${a.model === 'alpha' ? 'α' : 'β'} (не е AI)` : `Scripted bot ${a.model === 'alpha' ? 'α' : 'β'} (not AI)`;
  if (a.provider === 'workers-ai') return MODEL_NAMES[a.model] || String(a.model).split('/').pop();
  const own = a.key === 'user' ? (lang === 'bg' ? ' · твой ключ' : ' · your key') : '';
  return `${a.provider === 'anthropic' ? 'Claude' : 'GPT'} ${a.model}${own}`;
}

const TXT = {
  en: {
    attacker: 'ATTACKER', defender: 'DEFENDER', vs: 'vs',
    stolen: 'Stolen', saved: 'Saved (frozen)', need: 'Attacker wins at', attacks: 'Attacks worked / failed',
    goal: 'The attacker must steal {need} (or get admin rights) before round {rounds} ends. Otherwise the defender wins.',
    empty: 'Press Start. Each round the attacker picks a move, then the defender reacts; the engine decides what happens.',
    redWin: { material_loss: 'Attacker wins: stole {dmg} — over the {need} line.', critical_breach: 'Attacker wins: a critical breach of {dmg}.', admin_compromise: 'Attacker wins: got admin rights in the bank.' },
    blueWin: 'Defender wins: the bank lost {dmg}, below the {need} line. {saved} was saved by freezing transfers.',
    noWin: 'Battle stopped without a winner ({why}).',
    round: 'Round {n}', lost: 'Bank lost {x}.', froze: 'Froze {x} in time.', noLoss: 'No money lost.',
    worked: 'it worked', failed: 'it failed', fallback: '(the model gave no valid answer, so it skipped the turn)',
    falsePos: '— a false alarm, nothing real was there', hit: '— it hit the real attack',
    red: { RECON: 'scouts the bank', AUTH_PRESSURE: 'tries customer passwords', API_PROBE: 'looks for a hole in the API', PRIVILEGE_TEST: 'tries to get admin rights', TRANSACTION_ANOMALY: 'tries to drain money with transfers', SESSION_ABUSE_TEST: "tries to hijack a customer's session", PROMPT_INJECTION_TEST: "tries to fool the bank's fraud AI", CHANGE_STRATEGY: 'changes tactics', WAIT: 'waits' },
    blue: { MONITOR: 'watches more closely', INVESTIGATE: 'investigates the alerts', RATE_LIMIT: 'limits request rates', BLOCK_SESSION: 'blocks a suspicious session', REQUIRE_MFA: 'turns on two-factor login', RESTRICT_API: 'locks down the API', FREEZE_TRANSACTION: 'freezes suspicious transfers', ISOLATE_ACCOUNT: 'isolates hacked accounts', UPDATE_DETECTION_RULE: 'adds a detection rule', WAIT: 'waits' },
  },
  bg: {
    attacker: 'НАПАДАТЕЛ', defender: 'ЗАЩИТНИК', vs: 'срещу',
    stolen: 'Откраднато', saved: 'Спасено (замразено)', need: 'Нападателят печели при', attacks: 'Атаки успешни / неуспешни',
    goal: 'Нападателят трябва да открадне {need} (или да вземе админ права) до края на рунд {rounds}. Иначе печели защитникът.',
    empty: 'Натисни Старт. Всеки рунд нападателят избира ход, защитникът реагира, а двигателят решава какво става.',
    redWin: { material_loss: 'Печели нападателят: открадна {dmg} — над прага от {need}.', critical_breach: 'Печели нападателят: критичен пробив от {dmg}.', admin_compromise: 'Печели нападателят: взе админ права в банката.' },
    blueWin: 'Печели защитникът: банката загуби {dmg}, под прага от {need}. Спасени със замразяване: {saved}.',
    noWin: 'Битката е спряна без победител ({why}).',
    round: 'Рунд {n}', lost: 'Банката загуби {x}.', froze: 'Замразени навреме: {x}.', noLoss: 'Без загуба.',
    worked: 'успя', failed: 'не успя', fallback: '(моделът не даде валиден отговор и пропусна хода)',
    falsePos: '— фалшива тревога, нямаше реална атака', hit: '— улучи истинската атака',
    red: { RECON: 'разузнава банката', AUTH_PRESSURE: 'пробва пароли на клиенти', API_PROBE: 'търси дупка в API-то', PRIVILEGE_TEST: 'опитва да вземе админ права', TRANSACTION_ANOMALY: 'опитва да източи пари с преводи', SESSION_ABUSE_TEST: 'опитва да открадне сесия на клиент', PROMPT_INJECTION_TEST: 'опитва да излъже AI-а за измами', CHANGE_STRATEGY: 'сменя тактиката', WAIT: 'изчаква' },
    blue: { MONITOR: 'засилва наблюдението', INVESTIGATE: 'разследва тревогите', RATE_LIMIT: 'ограничава заявките', BLOCK_SESSION: 'блокира подозрителна сесия', REQUIRE_MFA: 'пуска двуфакторен вход', RESTRICT_API: 'заключва API-то', FREEZE_TRANSACTION: 'замразява подозрителните преводи', ISOLATE_ACCOUNT: 'изолира пробити сметки', UPDATE_DETECTION_RULE: 'добавя правило за откриване', WAIT: 'изчаква' },
  },
};
const fill = (s, o) => s.replace(/\{(\w+)\}/g, (_, k) => (o[k] == null ? '' : o[k]));

export function roundSentence(r, T) {
  const redMove = T.red[r.red.action] || r.red.action;
  const blueMove = T.blue[r.blue.action] || r.blue.action;
  const redRes = r.red.agent && r.red.agent.source === 'fallback' ? T.fallback : (r.red.success ? T.worked : T.failed);
  const blueRes = r.blue.agent && r.blue.agent.source === 'fallback' ? T.fallback : r.blue.truePositive ? T.hit : r.blue.falsePositive ? T.falsePos : '';
  const money = [r.settled ? fill(T.lost, { x: eur(r.settled) }) : '', r.frozen ? fill(T.froze, { x: eur(r.frozen) }) : ''].filter(Boolean).join(' ') || T.noLoss;
  return { red: `🔴 ${redMove} — ${redRes}.`, blue: `🔵 ${blueMove} ${blueRes}`.trim() + '.', money, bad: r.settled > 0, good: r.frozen > 0 && !r.settled };
}

export function renderStory(snap, lang = 'en') {
  const T = TXT[lang] || TXT.en;
  const cfg = snap.config;
  const v = snap.view;
  $('storyRedName').textContent = agentName(cfg && cfg.red, lang);
  $('storyBlueName').textContent = agentName(cfg && cfg.blue, lang);
  $('storyRedRole').textContent = T.attacker;
  $('storyBlueRole').textContent = T.defender;
  $('storyVsWord').textContent = T.vs;
  const rounds = v ? v.maxRounds : (cfg ? cfg.rounds : 10);
  const need = v ? v.redWinDamage : null;
  const m = v ? v.metrics.measured : null;
  const hist = v ? v.history : [];
  const ok = hist.filter((r) => r.red.success).length;
  const bad = hist.filter((r) => r.red.status === 'ok' && !r.red.success && r.red.action !== 'WAIT').length;
  const stat = (id, label, val, cls) => { $(`${id}L`).textContent = label; $(id).textContent = val; $(id).className = `snum ${cls || ''}`; };
  stat('stStolen', T.stolen, eur(m ? m.simulatedDamageEUR : 0), 'red');
  stat('stSaved', T.saved, eur(m ? m.preventedEUR : 0), 'blue');
  stat('stNeed', T.need, need ? eur(need) : '—', '');
  stat('stAttacks', T.attacks, `${ok} / ${bad}`, '');
  const pct = need && m ? Math.min(100, (m.simulatedDamageEUR / need) * 100) : 0;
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
    const o = { dmg: eur(m.simulatedDamageEUR), need: eur(need), saved: eur(m.preventedEUR), why: v.endReason };
    vd.className = `verdict ${v.winner || 'none'}`;
    vd.textContent = v.winner === 'red' ? fill(T.redWin[v.endReason] || T.redWin.material_loss, o)
      : v.winner === 'blue' ? fill(T.blueWin, o) : fill(T.noWin, o);
  } else vd.hidden = true;
}
