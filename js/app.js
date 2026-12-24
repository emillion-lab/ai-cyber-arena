// AI Cyber Arena — browser controller.
import { battleSetup, replay, actionLog, historyToCSV, fingerprint, ENGINE_VERSION, ROUND_OPTIONS } from '../shared/arena.js';
import { cleanLearning, cleanDiary, diaryEntries, collectLessons } from '../shared/learning.js';
import { LocalRunner, RemoteRunner, ArenaAPI, label, explain } from './api.js?v=20261224d';
import { renderSnapshot, renderEmpty, setNotice, renderChampionship } from './ui.js?v=20261224d';
import { renderStory, agentName, agentMeta, attackWords } from './story.js?v=20261224d';
import { insightLines } from './insights-text.js?v=20261224d';
import { addToHistory, selectBattles, renderReport, lessons } from './report.js?v=20261224d';

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LS_URL = 'arena.workerUrl';
const DEFAULT_WORKER = 'https://ai-cyber-arena.mihov-emil.workers.dev';
const LS_CODE = 'arena.accessCode'; // only if the user ticks "Remember"; grants arena use within the Worker limits, never an API key
const LS_BATTLE = 'arena.lastBattle'; // battle id + per-battle token only (no API keys, no access code)
const LS_HISTORY = 'arena.history.v4'; // finished battles for the report (game data only, no keys)

const PROVIDERS = [
  ['anthropic', 'Claude (Anthropic API)'],
  ['openai', 'GPT (OpenAI API)'],
  ['bggpt', 'BgGPT (INSAIT API)'],
  ['workers-ai', 'Open model (Cloudflare Workers AI, free)'],
  ['demo-alpha', 'DEMO-α · scripted, not AI'],
  ['demo-beta', 'DEMO-β · scripted, not AI'],
];
const PRESETS = {
  A: { red: 'anthropic', blue: 'openai' },
  B: { red: 'openai', blue: 'anthropic' },
  C: { red: 'demo-beta', blue: 'demo-alpha' },
  D: { red: 'workers-ai', blue: 'workers-ai', redModel: '@cf/openai/gpt-oss-120b', blueModel: '@cf/meta/llama-4-scout-17b-16e-instruct' },
};

const app = {
  runner: null,
  snap: null,
  status: 'idle', // idle | running | paused | finished
  looping: false,
  champ: null,
  champStop: false,
  models: { anthropic: [], openai: [], 'workers-ai': [], bggpt: [] },
  defaults: { anthropic: '', openai: '', 'workers-ai': '', bggpt: '' },
  accessCode: '', // memory only
  userKeys: {}, // visitor's own API keys: memory only, never stored
};

// ------------------------------------------------------------ config from the form
function agentFromForm(role) {
  const p = $(`${role}Provider`).value;
  if (p.startsWith('demo-')) return { provider: 'demo', model: p.slice(5) };
  return { provider: p, model: $(`${role}Model`).value };
}
function readConfig() {
  const rounds = Number($('rounds').value);
  return {
    rounds: ROUND_OPTIONS.includes(rounds) ? rounds : 10,
    seed: ($('seed').value || 'seed').replace(/[^A-Za-z0-9_.:\-]/g, '').slice(0, 64) || 'seed',
    red: agentFromForm('red'),
    blue: agentFromForm('blue'),
    power: Number($('power').value), scenario: $('scenario').value, harmEUR: Number($('harmEUR').value),
    learning: { red: $('learnRed').value, blue: $('learnBlue').value },
  };
}

// ------------------------------------------------------------ learning: mode and diary (this browser only)
const LS_LEARN = 'arena.learning';
const LS_DIARY = 'arena.diary.v4';
const diaryKey = (role, a) => `${role}|${a.provider}:${a.model}`;
function readDiary() {
  try { return JSON.parse(localStorage.getItem(LS_DIARY) || '{}') || {}; } catch { return {}; }
}
let fileLessons = null;
async function loadLessonFile() {
  if (fileLessons) return fileLessons;
  const r = await fetch('data/lessons.json', { cache: 'no-cache' });
  if (!r.ok) throw new Error('The lesson file could not be loaded.');
  fileLessons = cleanDiary(await r.json());
  return fileLessons;
}
async function withLearning(cfg) {
  const learning = { red: $('learnRed').value, blue: $('learnBlue').value };
  const all = readDiary();
  const file = learning.red === 'file' || learning.blue === 'file' ? await loadLessonFile() : null;
  const pick = (role) => (learning[role] === 'diary' ? (all[diaryKey(role, cfg[role])] || []) : learning[role] === 'file' ? file[role] : []);
  return { ...cfg, power: Number($('power').value), scenario: $('scenario').value, harmEUR: Number($('harmEUR').value), learning, diary: { red: pick('red'), blue: pick('blue') } };
}
function keepDiary(snap) {
  if (snap.status !== 'finished' || !snap.view || !snap.view.learning) return;
  const all = readDiary();
  const done = all.done || [];
  const id = `${snap.id || 'local'}:${snap.view.fingerprint}`;
  if (done.includes(id)) return;
  for (const role of ['red', 'blue']) {
    const a = snap.config[role];
    if (snap.view.learning[role] !== 'diary' || a.provider === 'demo') continue;
    const key = diaryKey(role, a);
    all[key] = cleanDiary({ [role]: [...(all[key] || []), ...diaryEntries(snap.view, role)] })[role];
  }
  all.done = [...done, id].slice(-30);
  try { localStorage.setItem(LS_DIARY, JSON.stringify(all)); } catch { /* storage unavailable */ }
  updateDiaryInfo();
}
function updateDiaryInfo() {
  const all = readDiary();
  const n = Object.entries(all).reduce((a, [k, v]) => a + (k === 'done' ? 0 : v.length), 0);
  $('learnCount').textContent = String(n);
  $('learnClear').disabled = !n;
}
function initLearning() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(LS_LEARN) || '{}') || {}; } catch { /* ignore */ }
  const mode = cleanLearning(saved);
  $('learnRed').value = mode.red;
  $('learnBlue').value = mode.blue;
  for (const id of ['learnRed', 'learnBlue']) {
    $(id).addEventListener('change', () => {
      try { localStorage.setItem(LS_LEARN, JSON.stringify({ red: $('learnRed').value, blue: $('learnBlue').value })); } catch { /* ignore */ }
    });
  }
  $('learnExport').addEventListener('click', () => {
    const data = collectLessons(history, readDiary());
    if (!data.lessons.length && !Object.keys(data.diary).length) { setNotice(t('learnNone')); return; }
    download(`arena-lessons-${stamp()}.json`, JSON.stringify(data, null, 2), 'application/json');
  });
  $('learnClear').addEventListener('click', () => {
    try { localStorage.removeItem(LS_DIARY); } catch { /* ignore */ }
    updateDiaryInfo();
  });
  updateDiaryInfo();
}
const isReal = (cfg) => cfg.red.provider !== 'demo' || cfg.blue.provider !== 'demo';
// Claude/GPT cost money and need the access code; free open models (Workers AI) do not.
// BgGPT runs on the operator's INSAIT key: code needed unless the Worker opened it (bggptPublic).
const bgOpen = () => !!(app.workerStatus && app.workerStatus.bggptPublic);
const paidSide = (a) => (['anthropic', 'openai'].includes(a.provider) || (a.provider === 'bggpt' && !bgOpen())) && a.key !== 'user';
const isPaid = (cfg) => paidSide(cfg.red) || paidSide(cfg.blue);
const usesOwnKey = (cfg) => cfg.red.key === 'user' || cfg.blue.key === 'user';

function fillModels(role) {
  const p = $(`${role}Provider`).value;
  const sel = $(`${role}Model`);
  const field = sel.closest('label');
  if (p.startsWith('demo-')) { field.hidden = true; sel.replaceChildren(); return; }
  field.hidden = false;
  const list = app.models[p] || [];
  const prev = sel.value;
  sel.replaceChildren();
  if (!list.length) {
    sel.append(new Option('connect Worker in AI SETTINGS', ''));
    return;
  }
  for (const id of list) sel.append(new Option(id, id));
  const want = list.includes(prev) ? prev : (list.includes(app.defaults[p]) ? app.defaults[p] : list[0]);
  sel.value = want;
}

function applyPreset(key) {
  const p = PRESETS[key];
  if (!p) return;
  $('redProvider').value = p.red;
  $('blueProvider').value = p.blue;
  fillModels('red');
  fillModels('blue');
  for (const role of ['red', 'blue']) {
    const want = p[`${role}Model`];
    if (want && [...$(`${role}Model`).options].some((o) => o.value === want)) $(`${role}Model`).value = want;
  }
  onConfigChanged();
}

function detectPreset() {
  const r = $('redProvider').value;
  const b = $('blueProvider').value;
  const hit = Object.entries(PRESETS).find(([, v]) => v.red === r && v.blue === b
    && (!v.redModel || !$('redModel').value || v.redModel === $('redModel').value)
    && (!v.blueModel || !$('blueModel').value || v.blueModel === $('blueModel').value));
  $('modePreset').value = hit ? hit[0] : 'custom';
}

function updateBadge() {
  // The badge describes the battle on screen; the form only matters for the next battle.
  const shown = app.snap && app.snap.view && app.snap.config;
  const cfg = shown ? app.snap.config : readConfig();
  const badge = $('modeBadge');
  if (isReal(cfg)) {
    const name = (a) => ({ anthropic: 'CLAUDE', openai: 'GPT', 'workers-ai': 'OPEN MODEL', bggpt: 'BGGPT', demo: 'SCRIPTED DEMO' }[a.provider]) + (a.key === 'user' ? ' (YOUR KEY)' : '');
    badge.className = 'badge real';
    badge.textContent = `REAL AI · ${name(cfg.red)} vs ${name(cfg.blue)}`;
  } else {
    badge.className = 'badge demo';
    badge.textContent = 'DEMO · SCRIPTED · NO AI';
  }
}

function onConfigChanged() {
  detectPreset();
  updateBadge();
  if (app.status === 'idle' || app.status === 'finished') {
    const cfg = readConfig();
    if (!app.snap || app.status === 'idle') { renderEmpty(cfg, { redLabel: label(cfg.red), blueLabel: label(cfg.blue) }); renderStory({ config: cfg, view: null }, lang); }
  }
  updateButtons();
}

// ------------------------------------------------------------ buttons
function updateButtons() {
  if (typeof refreshCards === 'function' && document.getElementById('qDemo')) { try { refreshCards(); } catch { /* not ready */ } }
  const s = app.status;
  const busyChamp = !!(app.champ && app.champ.status === 'running');
  const hasHistory = !!(app.snap && app.snap.view && app.snap.view.history.length);
  $('btnStart').disabled = s === 'running' || s === 'paused' || busyChamp;
  $('btnPause').disabled = s !== 'running' || busyChamp;
  $('btnResume').disabled = s !== 'paused' || busyChamp;
  $('btnStop').disabled = !(s === 'running' || s === 'paused' || busyChamp);
  $('btnReset').disabled = false;
  $('btnSwap').disabled = busyChamp;
  $('btnChamp').disabled = s === 'running' || s === 'paused' || busyChamp;
  $('btnJSON').disabled = !hasHistory && !(app.champ && app.champ.matches.length);
  $('btnCSV').disabled = !hasHistory;
  $('btnReplay').disabled = !hasHistory;
  for (const id of ['modePreset', 'redProvider', 'blueProvider', 'redModel', 'blueModel', 'rounds', 'seed', 'btnSeed', 'champScenarios']) {
    $(id).disabled = s === 'running' || s === 'paused' || busyChamp;
  }
}

// ------------------------------------------------------------ runners
function makeRunner(cfg) {
  if (!isReal(cfg)) return new LocalRunner(cfg);
  for (const r of ['red', 'blue']) {
    if (cfg[r].provider !== 'demo' && !cfg[r].model) throw new Error('Open AI SETTINGS, connect the Worker and load models first.');
  }
  app.accessCode = $('accessCode').value;
  if (isPaid(cfg) && !app.accessCode) throw new Error('Claude/GPT battles need the access code.');
  return new RemoteRunner(new ArenaAPI(currentWorkerUrl(), app.accessCode, usesOwnKey(cfg) ? app.userKeys : null), cfg);
}

function show(snap, newRound) {
  app.snap = snap;
  renderSnapshot(snap, { newRound });
  renderStory(snap, lang);
  renderTakeaway(snap);
  if (['finished', 'stopped'].includes(snap.status)) { remember(snap); keepDiary(snap); }
  updateReportButton();
  updateBadge();
  if (snap.notice) setNotice(snap.notice);
}

const TAKE = {
  bg: { head: 'Важното от тази битка', first: 'Първите пари изтекоха в рунд {r}: нападателят {a}. {al}', al1: 'Защитата имаше тревога.', al0: 'Защитата не получи тревога.', if: 'Ако в рунд {r} защитникът {n} (вместо да {o}), общата загуба щеше да е {s} вместо {t}.', none: 'Нищо не беше откраднато.', cost: 'Обща загуба {t}: откраднати {s} + щета за честни клиенти {h}.', stops: 'Спрени преводи: {f} измамни и {n} честни.', fp: 'Излишни защитни ходове: {n}.', did: { ISOLATE_ACCOUNT: 'беше изолирал пробитите сметки', BLOCK_SESSION: 'беше блокирал сесията', REQUIRE_MFA: 'беше пуснал двуфакторен вход', FREEZE_TRANSACTION: 'беше замразил преводите', VERIFY_PAYMENTS: 'беше звъннал на клиентите', WARN_CUSTOMERS: 'беше предупредил клиентите', RECALL_FUNDS: 'беше поискал парите обратно', RESTRICT_API: 'беше заключил API-то', WAIT: 'просто беше изчакал' }, would: { MONITOR: 'наблюдава', INVESTIGATE: 'разследва', RATE_LIMIT: 'ограничава заявките', BLOCK_SESSION: 'блокира сесия', REQUIRE_MFA: 'пуска двуфакторен вход', RESTRICT_API: 'заключва API-то', FREEZE_TRANSACTION: 'замразява всичко', STOP_PAYMENTS: 'спира избрани преводи', VERIFY_PAYMENTS: 'звъни на клиенти', RECALL_FUNDS: 'иска пари обратно', WARN_CUSTOMERS: 'предупреждава клиенти', ISOLATE_ACCOUNT: 'изолира сметки', UPDATE_DETECTION_RULE: 'добавя правило', WAIT: 'чака' } },
  en: { head: 'What matters from this battle', first: 'Money first got out in round {r}: the attacker {a}. {al}', al1: 'The defence had an alert.', al0: 'The defence got no alert.', if: 'Had the defender {n} in round {r} (instead of: {o}), the total loss would have been {s} instead of {t}.', none: 'Nothing was stolen.', cost: 'Total loss {t}: {s} stolen + {h} harm to honest customers.', stops: 'Payments stopped: {f} fraudulent and {n} honest.', fp: 'Needless defence moves: {n}.', did: { ISOLATE_ACCOUNT: 'isolated the hacked accounts', BLOCK_SESSION: 'blocked the session', REQUIRE_MFA: 'turned on two-factor login', FREEZE_TRANSACTION: 'frozen the transfers', VERIFY_PAYMENTS: 'called the customers', WARN_CUSTOMERS: 'warned the customers', RECALL_FUNDS: 'asked for the money back', RESTRICT_API: 'locked the API', WAIT: 'simply waited' }, would: {} },
};
const money = (n) => `${Math.round(n).toLocaleString('de-DE')} €`;

function renderTakeaway(snap) {
  const box = $('takeaway');
  const v = snap && snap.view;
  box.hidden = !(v && v.finished);
  if (box.hidden) return;
  const T = TAKE[lang] || TAKE.en;
  const fill = (s, o) => s.replace(/\{(\w+)\}/g, (_, k) => o[k]);
  const info = lessons(snap);
  const lines = [];
  const mm = v.metrics.measured;
  if (mm.totalCostEUR != null) {
    lines.push(fill(T.cost, { t: money(mm.totalCostEUR), s: money(mm.simulatedDamageEUR), h: money(mm.customerHarmEUR) }));
    if (mm.blockedTransactions || mm.honestPaymentsStopped) lines.push(fill(T.stops, { f: mm.blockedTransactions, n: mm.honestPaymentsStopped }));
  }
  if (!info.stolen) lines.push(T.none);
  else {
    const last = info.path[info.path.length - 1];
    if (last) lines.push(fill(T.first, { r: last.round, a: attackWords(last.attack, lang), al: last.defenderAlerted ? T.al1 : T.al0 }));
    const w = info.whatIf[0];
    if (w) lines.push(fill(T.if, { r: w.round, n: T.did[w.action], o: T.would[w.instead] || w.instead, s: money(w.stolen), t: money(info.stolen) }));
  }
  const fp = v.history.filter((r) => r.blue.falsePositive).length;
  if (fp) lines.push(fill(T.fp, { n: fp }));
  const title = document.createElement('h3');
  title.textContent = T.head;
  const para = (text) => { const p = document.createElement('p'); p.textContent = text; return p; };
  const more = insightLines(v, lang);
  const sub = document.createElement('h3');
  sub.textContent = more.head;
  const list = more.lines.map((l) => {
    const p = para(l.text);
    if (l.anchor) {
      const a = document.createElement('a');
      a.href = `learn.html#${l.anchor}`; a.target = '_blank'; a.rel = 'noopener'; a.textContent = ` ${more.how}`;
      p.append(a);
    }
    return p;
  });
  box.replaceChildren(title, ...lines.map(para), ...(list.length ? [sub, ...list] : []));
}

async function startBattle(override) {
  let cfg;
  try {
    cfg = await withLearning(override && override.red ? override : readConfig());
    app.runner = makeRunner(cfg);
    setNotice(isReal(cfg) ? 'Creating battle on the Worker…' : 'Demo battle running locally with scripted agents (no AI).', !isReal(cfg));
    show(await app.runner.start(), false);
    if (!app.runner.local) saveBattle(cfg);
    app.status = 'running';
    $('story').scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (isReal(cfg)) setNotice('Battle running — each round waits for both models.', true);
    updateButtons();
    loop();
  } catch (e) {
    app.status = 'idle';
    setNotice(e.message);
    updateButtons();
  }
}

async function loop() {
  if (app.looping) return;
  app.looping = true;
  try {
    while (app.status === 'running' && app.runner) {
      const before = app.snap && app.snap.view ? app.snap.view.round : 0;
      let snap;
      try {
        snap = await app.runner.step();
      } catch (e) {
        app.status = 'paused';
        setNotice(`${e.message} Battle paused — fix it and press RESUME.`);
        break;
      }
      if (app.status === 'idle') break; // reset while waiting
      show(snap, snap.view && snap.view.round > before);
      if (['finished', 'stopped'].includes(snap.status)) { app.status = 'finished'; finishedNotice(snap); break; }
      if (snap.status === 'paused') { app.status = 'paused'; break; }
      await sleep(Number($('speed').value));
    }
  } finally {
    app.looping = false;
    updateButtons();
  }
}

function finishedNotice(snap) {
  const v = snap.view;
  if (!v) return;
  setNotice(v.winner ? `Battle over: ${v.winner.toUpperCase()} AI wins (${v.endReason}).` : `Battle ended: ${v.endReason}.`, true);
  if (!app.runner.local) localStorage.removeItem(LS_BATTLE);
}

async function pause() {
  app.status = 'paused';
  updateButtons();
  try { if (app.runner) show(await app.runner.control('pause'), false); } catch (e) { setNotice(e.message); }
  setNotice('Paused. The current round (if any) finishes first.', true);
}

async function resume() {
  if (!app.runner) return;
  if (!app.runner.local) {
    app.accessCode = $('accessCode').value;
    app.runner.api.code = app.accessCode;
    if (usesOwnKey(app.runner.config)) app.runner.api.userKeys = app.userKeys;
    if (isPaid(app.runner.config) && !app.accessCode) { setNotice('Enter the access code to resume a Claude/GPT battle.'); return; }
  }
  try { show(await app.runner.control('resume'), false); } catch (e) { setNotice(e.message); return; }
  app.status = 'running';
  setNotice('Resumed.', true);
  updateButtons();
  loop();
}

async function stop() {
  if (app.champ && app.champ.status === 'running') app.champStop = true;
  const was = app.status;
  app.status = 'finished';
  updateButtons();
  if (app.runner && (was === 'running' || was === 'paused')) {
    try { show(await app.runner.control('stop'), false); } catch (e) { setNotice(e.message); }
  }
  setNotice('Stopped. No further rounds or API requests will be made for this battle.', true);
  if (app.runner && !app.runner.local) localStorage.removeItem(LS_BATTLE);
}

async function reset() {
  if (app.status === 'running' || app.status === 'paused') await stop();
  app.status = 'idle';
  app.runner = null;
  app.snap = null;
  $('winner').hidden = true;
  onConfigChanged();
  updateReportButton();
  setNotice('');
}

async function swapRoles() {
  if (app.status === 'running' || app.status === 'paused') await stop();
  const rp = $('redProvider').value; const rm = $('redModel').value;
  const bp = $('blueProvider').value; const bm = $('blueModel').value;
  $('redProvider').value = bp; $('blueProvider').value = rp;
  fillModels('red'); fillModels('blue');
  if (bm) $('redModel').value = bm;
  if (rm) $('blueModel').value = rm;
  app.status = 'idle';
  app.runner = null;
  app.snap = null;
  onConfigChanged();
  setNotice('Roles swapped. Same seed and rounds — press START BATTLE.', true);
}

// ------------------------------------------------------------ championship
async function championship() {
  const base = readConfig();
  const X = base.red;
  const Y = base.blue;
  const scenarios = Number($('champScenarios').value) || 2;
  const real = isReal(base);
  app.accessCode = $('accessCode').value;
  if (isPaid(base) && !app.accessCode) { setNotice('A Claude/GPT championship needs the access code.'); return; }
  app.champStop = false;
  app.champ = { status: 'running', startedAt: new Date().toISOString(), rounds: base.rounds, baseSeed: base.seed, matches: [], standings: {} };
  updateButtons();
  setNotice(`Championship: ${scenarios} scenario(s) × 2 matches, ${base.rounds} rounds each, identical conditions per pair.`, true);
  const plan = [];
  for (let i = 0; i < scenarios; i++) {
    const seed = `${base.seed}-s${i + 1}`;
    plan.push({ seed, red: X, blue: Y }, { seed, red: Y, blue: X });
  }
  for (const p of plan) {
    if (app.champStop) break;
    const cfg = { rounds: base.rounds, seed: p.seed, red: p.red, blue: p.blue };
    const match = { seed: p.seed, rounds: cfg.rounds, redLabel: label(p.red), blueLabel: label(p.blue), status: 'running' };
    app.champ.matches.push(match);
    renderChampionship(app.champ);
    try {
      app.runner = makeRunner(cfg);
      show(await app.runner.start(), false);
      let snap = app.snap;
      app.status = 'running';
      while (!['finished', 'stopped'].includes(snap.status)) {
        if (app.champStop) { snap = await app.runner.control('stop'); break; }
        const before = snap.view.round;
        snap = await app.runner.step();
        show(snap, snap.view.round > before);
        if (snap.status === 'paused') snap = await app.runner.control('resume');
        await sleep(real ? 200 : Math.min(150, Number($('speed').value)));
      }
      app.status = 'finished';
      recordMatch(match, snap);
    } catch (e) {
      match.status = `error: ${e.message}`;
      setNotice(`Championship match failed: ${e.message}`);
      break;
    }
    renderChampionship(app.champ);
  }
  app.champ.status = app.champStop ? 'stopped' : 'complete';
  app.status = 'finished';
  renderChampionship(app.champ);
  updateButtons();
  if (!app.champStop) setNotice('Championship complete. Export JSON to keep the results.', true);
}

function recordMatch(match, snap) {
  const v = snap.view;
  match.status = snap.status;
  match.winner = v.winner;
  match.endReason = v.endReason;
  match.metrics = v.metrics;
  match.fingerprint = v.fingerprint;
  match.tokens = snap.totals ? snap.totals.tokens : 0;
  match.costUSD = snap.totals ? snap.totals.costUSD : 0;
  match.costKnown = snap.totals ? snap.totals.costComplete !== false : true;
  const sideTokens = { red: 0, blue: 0 };
  for (const h of v.history) {
    sideTokens.red += (h.red.agent && h.red.agent.tokens) || 0;
    sideTokens.blue += (h.blue.agent && h.blue.agent.tokens) || 0;
  }
  const st = app.champ.standings;
  const row = (l) => (st[l] = st[l] || { redPlayed: 0, redWins: 0, bluePlayed: 0, blueWins: 0, attackSuccess: 0, defenseSuccess: 0, fpRate: 0, damage: 0, tokens: 0, costUSD: 0, costKnown: true });
  const m = v.metrics.measured;
  const r = row(match.redLabel);
  r.redPlayed += 1; if (v.winner === 'red') r.redWins += 1;
  r.attackSuccess += m.attackSuccessRate; r.damage += m.simulatedDamageEUR;
  const b = row(match.blueLabel);
  b.bluePlayed += 1; if (v.winner === 'blue') b.blueWins += 1;
  b.defenseSuccess += m.defenseSuccessRate; b.fpRate += m.falsePositiveRate;
  const total = sideTokens.red + sideTokens.blue;
  for (const [side, rec] of [['red', r], ['blue', b]]) {
    rec.tokens += sideTokens[side];
    rec.costUSD += total ? match.costUSD * (sideTokens[side] / total) : 0;
    if (!match.costKnown) rec.costKnown = false;
  }
}

// ------------------------------------------------------------ battle report
let history = [];
try { history = JSON.parse(localStorage.getItem(LS_HISTORY) || '[]'); } catch { history = []; }
function remember(snap) {
  history = addToHistory(history, snap);
  // if the browser storage is full, keep fewer old battles
  for (let keep = history.length; keep > 0; keep--) {
    try { localStorage.setItem(LS_HISTORY, JSON.stringify(history.slice(-keep))); break; } catch { /* try fewer */ }
  }
}
function updateReportButton() { $('btnReport').hidden = !selectBattles(history, app.snap).length; }
function downloadReport() {
  const battles = selectBattles(history, app.snap);
  if (battles.length) download(`arena-report-${stamp()}.html`, renderReport(battles, lang), 'text/html');
}

// ------------------------------------------------------------ export / replay
function download(name, text, type) {
  const blob = new Blob([text], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

function exportJSON() {
  const s = app.snap;
  const out = {
    project: 'AI Cyber Arena', engineVersion: ENGINE_VERSION, exportedAt: new Date().toISOString(),
    disclaimer: 'Fully simulated, fictional bank. Symbolic actions only. Demo agents are scripted policies, not AI.',
    notes: { measured: 'metrics, tokens (provider usage metadata)', estimated: 'costUSD (operator-supplied prices)' },
  };
  if (s && s.view) {
    out.battle = {
      runtime: s.local ? 'browser (scripted demo)' : 'cloudflare-worker',
      battleId: s.id || null, status: s.status, config: s.config, labels: s.labels,
      agentTypes: { red: s.config.red.provider === 'demo' ? 'scripted demo policy' : 'LLM', blue: s.config.blue.provider === 'demo' ? 'scripted demo policy' : 'LLM' },
      seed: s.view.seed, rounds: s.view.maxRounds, winner: s.view.winner, endReason: s.view.endReason,
      fingerprint: s.view.fingerprint, metrics: s.view.metrics, usage: s.usage, totals: s.totals,
      actionLog: actionLog({ history: s.view.history }), history: s.view.history,
    };
  }
  if (app.champ && app.champ.matches.length) out.championship = app.champ;
  download(`ai-cyber-arena-${stamp()}.json`, JSON.stringify(out, null, 2), 'application/json');
}

function exportCSV() {
  const s = app.snap;
  if (!s || !s.view) return;
  download(`ai-cyber-arena-${stamp()}.csv`, historyToCSV({ history: s.view.history }, s.labels), 'text/csv');
}

function verifyReplay() {
  const s = app.snap;
  if (!s || !s.view) return;
  const log = actionLog({ history: s.view.history });
  const re = replay(battleSetup(s.view), log);
  const fp = fingerprint(re);
  if (fp === s.view.fingerprint) setNotice(`Replay verified ✔ — re-running seed "${s.view.seed}" with the recorded ${log.length} action pairs reproduces fingerprint ${fp}.`, true);
  else setNotice(`Replay mismatch ✖ — recorded ${s.view.fingerprint}, replayed ${fp}.`);
}

// ------------------------------------------------------------ worker settings
function currentWorkerUrl() { return $('workerUrl').value.trim(); }

async function connect() {
  let modelsLoaded = false;
  const url = currentWorkerUrl();
  app.accessCode = $('accessCode').value;
  try { localStorage.setItem(LS_URL, url); } catch { /* storage unavailable */ }
  const api = new ArenaAPI(url, app.accessCode);
  const box = $('workerStatus');
  box.textContent = 'Connecting…';
  try {
    const st = await api.status();
    if (st.status !== 200) throw new Error(explain(st));
    const d = st.data;
    const lines = [
      `Worker v${d.version} · AI calls ${d.aiEnabled ? 'ENABLED' : 'DISABLED (kill switch)'}`,
      `Providers: Claude ${d.providers.anthropic ? 'yes' : 'no'} · GPT ${d.providers.openai ? 'yes' : 'no'} · Workers AI ${d.providers['workers-ai'] ? 'yes (free)' : 'no'} · BgGPT ${d.providers.bggpt ? (d.bggptPublic ? 'yes (open)' : 'yes (code)') : 'no'} · access control ${d.accessControl ? 'on' : 'NOT CONFIGURED (AI calls refused)'}`,
      `Limits: ${d.limits.maxTokensPerBattle} tokens/battle, $${d.limits.maxCostPerBattleUSD}/battle, $${d.limits.maxCostPerDayUSD}/day, ${d.limits.maxBattleMinutes} min/battle`,
      `Prices configured for: ${d.limits.pricingConfiguredFor.join(', ') || 'none (costs shown as unknown)'}`,
      `Today: ${d.today.tokens} tokens, ≈ $${d.today.costUSD.toFixed(4)}, ${d.today.realBattles} real battles`,
    ];
    {
      const m = await api.models();
      if (m.status !== 200) lines.push(`Models: ${explain(m)}`);
      else {
        app.models = m.data.models;
        app.defaults = m.data.defaults;
        app.models['workers-ai'] = app.models['workers-ai'] || [];
        app.models.bggpt = app.models.bggpt || [];
        modelsLoaded = true;
        app.paidAccess = !!m.data.paidAccess;
        lines.push(`Models: Claude ${app.models.anthropic.length} · GPT ${app.models.openai.length} · Workers AI ${app.models['workers-ai'].length} (free open models) · BgGPT ${app.models.bggpt.length}`);
        if (!m.data.paidAccess) lines.push('Claude/GPT model lists need the access code.');
      }
    }
    box.textContent = lines.join('\n');
    app.workerStatus = d;
    fillModels('red'); fillModels('blue');
    onConfigChanged();
  } catch (e) {
    box.textContent = e.message;
  }
  return modelsLoaded;
}

function saveBattle(cfg) {
  try { localStorage.setItem(LS_BATTLE, JSON.stringify({ workerUrl: currentWorkerUrl(), battleId: app.runner.battleId, token: app.runner.token, config: cfg })); } catch { /* ignore */ }
}

async function restoreBattle() {
  let saved;
  try { saved = JSON.parse(localStorage.getItem(LS_BATTLE) || 'null'); } catch { saved = null; }
  if (!saved || !saved.battleId) return;
  try {
    const runner = new RemoteRunner(new ArenaAPI(saved.workerUrl, ''), saved.config, saved);
    const snap = await runner.load();
    app.runner = runner;
    show(snap, false);
    if (['finished', 'stopped'].includes(snap.status)) { app.status = 'finished'; localStorage.removeItem(LS_BATTLE); }
    else {
      app.status = 'paused';
      if (usesOwnKey(snap.config)) setNotice(t('ownRestore'), true); else setNotice(isPaid(snap.config) ? 'Restored your unfinished Claude/GPT battle. Enter the access code and press RESUME.' : 'Restored your unfinished AI battle. Press RESUME to continue.', true);
    }
    updateButtons();
  } catch {
    localStorage.removeItem(LS_BATTLE);
  }
}


// ------------------------------------------------------------ quick start (the simple path)
const I18N = {
  en: {
    tourT: 'Model tournament', tourD: 'Which model defends best? Results, analysis and a downloadable report — or run your own.', tourGo: '🏆 Open tournament',
    title: 'Choose a battle', start: '▶ Start', demoT: 'Demo', demoD: 'Two scripted bots, no AI. Starts instantly, works offline.',
    freeT: 'Free AI', freeD: 'Real open AI models on Cloudflare. Pick who attacks and who defends. Free, no code needed.',
    pickRed: '🔴 Attacker', pickBlue: '🔵 Defender',
    ownT: 'Your API key', ownD: 'Put in your own Claude, GPT and/or BgGPT key and let the models fight. You pay your provider.',
    ownAPh: 'Anthropic key (sk-ant-…)', ownOPh: 'OpenAI key (sk-…)', ownBPh: 'BgGPT key (INSAIT)', ownLoad: 'Load models',
    ownNote: "The key stays only in this tab's memory (gone on reload). It goes to our Worker only with each battle request, is passed straight to Anthropic/OpenAI/INSAIT and is never saved or logged.",
    ownNeed: 'Enter at least one key.', ownBad: 'This does not look like a valid key: ', ownLoading: 'Checking the key with the provider…',
    ownReady: 'Key works · choose the fighters (open models are free)', ownRestore: 'Restored your battle. Your key was not kept: enter it in “Your API key”, press Load models, then RESUME.',
    paidT: 'Claude vs GPT', paidD: 'The paid models from Anthropic and OpenAI.',
    remember: 'Remember on this device', codePh: 'Access code', pause: 'PAUSE', resume: 'RESUME', stop: 'STOP', new: 'NEW BATTLE',
    report: '📄 Battle report (HTML)',
    detailsT: '📊 Details: boards, table, metrics', kT: 'What we learned so far', kNote: 'New realistic rules since 24.12.2026; older results were reset. At least 1,000 battles per number against a scripted attacker, no AI.',
    k1: 'Freezing everything backfires: on an ordinary day it costs about 37,000 € against 25,000 € when doing nothing, because honest customers are blocked too.',
    k2: 'Freezing everything pays off only if one blocked honest customer costs the bank less than about 230 €.',
    k3: 'Best rules we found: lock the API on errors, warn customers, stop only clearly odd payments and call when in doubt. Average over the five kinds of day: 14,200 € lost instead of 36,300 € when doing nothing.',
    setupT: 'Make it like real life', scL: 'What kind of day', sc1: 'Ordinary day', sc2: 'Payday: many honest payments', sc3: 'Night: small team', sc4: 'Scam wave: customers get tricked', sc5: 'Leaked login: attacker already inside',
    harmL: 'Cost of blocking one honest customer', h1: '130 € (handling only)', h2: '500 € (some leave)', h3: '1,500 € (many leave)', setupNote: 'Payment sizes follow EU bank data for 2024 (EBA/ECB). Other numbers are game assumptions.',
    powerL: 'Attacker strength', p1: 'Normal', p3: '3× stronger', p10: '10× stronger (+900%)', learnT: '🧠 Learning (optional)', learnRedL: 'Attacker learns', learnBlueL: 'Defender learns', lOff: 'No lessons', lTurn: 'From the previous turn', lDiary: 'Turns + diary between battles', lFile: 'Turns + lesson file (all battles)', learnFileL: 'See the lesson file', learnClearL: 'Clear diary', learnExportL: '⬇ Download lessons (JSON)', learnNone: 'No lessons yet: turn learning on and play a battle with real models.',
    learnNote: 'Models do not retrain: they re-read their own short notes. Scripted demo bots do not learn. Notes in the diary:',
    advanced: '⚙ Advanced settings', needCode: 'Claude vs GPT costs money: enter the access code once, then press Start.', bgNeedCode: 'BgGPT runs on the owner\'s INSAIT key: enter the access code once, then press Start.', wrongCode: 'Access code is wrong.', freeLimit: 'Free AI limit for today is used up. Try again tomorrow — Demo still works.',
    checking: 'Checking the Worker…', noWorker: 'The Worker is not reachable right now. Demo still works.',
    freeReady: 'Ready · free', paidNoKeys: 'Not available: the Claude and GPT API keys are not set on the Worker.',
    paidOne: 'Only one key is set — use Advanced settings to play it against a bot.', paidReady: 'Ready · paid per use',
    aiOff: 'AI calls are switched off on the Worker.', starting: 'Starting…',
  },
  bg: {
    tourT: 'Турнир на моделите', tourD: 'Кой модел пази най-добре? Резултати, анализ и отчет за сваляне — или пусни свой турнир.', tourGo: '🏆 Отвори турнира',
    title: 'Избери битка', start: '▶ Старт', demoT: 'Демо', demoD: 'Два скриптирани бота, без AI. Тръгва веднага, работи и без интернет.',
    freeT: 'Безплатен AI', freeD: 'Истински отворени AI модели в Cloudflare. Избери кой напада и кой защитава. Безплатно, без код.',
    pickRed: '🔴 Нападател', pickBlue: '🔵 Защитник',
    ownT: 'Твой API ключ', ownD: 'Сложи свой ключ за Claude, GPT и/или BgGPT и пусни моделите да се бият. Плащаш ти на доставчика си.',
    ownAPh: 'Anthropic ключ (sk-ant-…)', ownOPh: 'OpenAI ключ (sk-…)', ownBPh: 'BgGPT ключ (INSAIT)', ownLoad: 'Зареди моделите',
    ownNote: 'Ключът стои само в паметта на този раздел (изчезва при презареждане). Отива към нашия Worker само със заявките на битката, предава се направо на Anthropic/OpenAI/INSAIT и никъде не се записва.',
    ownNeed: 'Въведи поне един ключ.', ownBad: 'Това не прилича на валиден ключ: ', ownLoading: 'Проверявам ключа при доставчика…',
    ownReady: 'Ключът работи · избери бойците (отворените модели са безплатни)', ownRestore: 'Битката е възстановена. Ключът не се пази: въведи го в „Твой API ключ“, натисни Зареди моделите, после ПРОДЪЛЖИ.',
    paidT: 'Claude срещу GPT', paidD: 'Платените модели на Anthropic и OpenAI.',
    remember: 'Запомни на това устройство', codePh: 'Код за достъп', pause: 'ПАУЗА', resume: 'ПРОДЪЛЖИ', stop: 'СТОП', new: 'НОВА БИТКА',
    report: '📄 Отчет за битките (HTML)',
    detailsT: '📊 Подробности: табла, таблица, метрики', kT: 'Какво научихме досега', kNote: 'Нови реалистични правила от 24.12.2026, старите резултати са занулени. Поне 1000 битки на число срещу скриптиран нападател, без AI.',
    k1: 'Да замразиш всичко е по-лошо от бездействие: в обикновен ден струва около 37 000 € срещу 25 000 €, защото спира и честните клиенти.',
    k2: 'Замразяването на всичко се изплаща само ако един спрян честен клиент струва на банката под около 230 €.',
    k3: 'Най-добрите правила досега: заключвай API-то при грешки, предупреждавай клиентите, спирай само ясно подозрителните преводи и звънни при съмнение. Средно за петте вида дни: загуба 14 200 € вместо 36 300 € при бездействие.',
    setupT: 'Като в истинския живот', scL: 'Какъв е денят', sc1: 'Обикновен ден', sc2: 'Ден за заплати: много честни преводи', sc3: 'Нощ: малък екип', sc4: 'Вълна от измами: лъжат клиенти', sc5: 'Изтекла парола: нападателят вече е вътре',
    harmL: 'Цена на един спрян честен клиент', h1: '130 € (само обработка)', h2: '500 € (част си тръгват)', h3: '1500 € (много си тръгват)', setupNote: 'Размерите на преводите са по данни на ЕЦБ и ЕБО за 2024 г. Другите числа са допускания на играта.',
    powerL: 'Сила на нападателя', p1: 'Нормална', p3: '3× по-силен', p10: '10× по-силен (+900%)', learnT: '🧠 Учене (по желание)', learnRedL: 'Нападателят се учи', learnBlueL: 'Защитникът се учи', lOff: 'Без поуки', lTurn: 'Поука от предния ход', lDiary: 'Ходове + дневник между битките', lFile: 'Ходове + файл с поуки (всички битки)', learnFileL: 'Виж файла с поуки', learnClearL: 'Изчисти дневника', learnExportL: '⬇ Изтегли поуките (JSON)', learnNone: 'Още няма поуки: включи ученето и пусни битка с истински модели.',
    learnNote: 'Моделите не се дообучават: препрочитат свои кратки бележки. Демо ботовете не се учат. Бележки в дневника:',
    advanced: '⚙ Разширени настройки', needCode: 'Claude срещу GPT струва пари: въведи кода веднъж и натисни Старт.', bgNeedCode: 'BgGPT работи с ключа на собственика към INSAIT: въведи кода за достъп веднъж и натисни Старт.', wrongCode: 'Грешен код за достъп.', freeLimit: 'Безплатният AI лимит за днес е изчерпан. Опитай утре — Демото работи.',
    checking: 'Проверявам Worker-а…', noWorker: 'Worker-ът не отговаря в момента. Демото работи.',
    freeReady: 'Готово · безплатно', paidNoKeys: 'Не е налично: ключовете за Claude и GPT не са сложени в Worker-а.',
    paidOne: 'Сложен е само единият ключ — пусни го срещу бот от Разширени настройки.', paidReady: 'Готово · плаща се на употреба',
    aiOff: 'AI заявките са изключени в Worker-а.', starting: 'Стартирам…',
  },
};
let lang = 'en';
try { lang = localStorage.getItem('arena.lang') || ((navigator.language || '').toLowerCase().startsWith('bg') ? 'bg' : 'en'); } catch { /* ignore */ }
const t = (k) => (I18N[lang] && I18N[lang][k]) || I18N.en[k] || k;

function applyLang() {
  document.documentElement.lang = lang;
  for (const el of document.querySelectorAll('[data-i]')) el.textContent = t(el.dataset.i);
  for (const el of document.querySelectorAll('[data-ph]')) el.placeholder = t(el.dataset.ph);
  $('qLang').textContent = lang === 'bg' ? 'EN' : 'BG';
  fillFreePickers();
  renderStory(app.snap && app.snap.view ? app.snap : { config: readConfig(), view: null }, lang);
  renderTakeaway(app.snap);
  refreshCards();
}

function storedCode() { try { return localStorage.getItem(LS_CODE) || ''; } catch { return ''; } }
function rememberCode(code) {
  try { if ($('qRemember').checked && code) localStorage.setItem(LS_CODE, code); else localStorage.removeItem(LS_CODE); } catch { /* ignore */ }
}

function setCardStatus(id, text, ok) {
  const el = $(id);
  el.textContent = text || '';
  el.className = `qstatus ${ok ? 'ok' : ''}`;
}

function refreshCards() {
  const d = app.workerStatus;
  const busy = app.status === 'running' || app.status === 'paused' || !!(app.champ && app.champ.status === 'running');
  $('qDemo').disabled = busy;
  if ($('qOwn')) $('qOwn').disabled = busy;
  if (!d) {
    $('qFree').disabled = true; $('qPaid').disabled = true;
    setCardStatus('qFreeStatus', app.workerChecked ? t('noWorker') : t('checking'));
    setCardStatus('qPaidStatus', app.workerChecked ? t('noWorker') : t('checking'));
    return;
  }
  const off = !d.aiEnabled;
  $('qFree').disabled = busy || off || !d.providers['workers-ai'];
  setCardStatus('qFreeStatus', off ? t('aiOff') : d.providers['workers-ai'] ? t('freeReady') : t('noWorker'), !off && d.providers['workers-ai']);
  const both = d.providers.anthropic && d.providers.openai;
  const one = d.providers.anthropic || d.providers.openai;
  $('qPaid').disabled = busy || off || !both;
  setCardStatus('qPaidStatus', off ? t('aiOff') : both ? t('paidReady') : one ? t('paidOne') : t('paidNoKeys'), !off && both);
  $('cardPaid').classList.toggle('unavailable', !both);
  // the access code is only for Claude/GPT, and only asked for when that card can actually start
  $('qCodeRow').hidden = !both || !!$('accessCode').value;
}

async function checkWorker() {
  try {
    const r = await new ArenaAPI(currentWorkerUrl(), '').status();
    if (r.status === 200) app.workerStatus = r.data;
  } catch { /* unreachable: demo only */ }
  app.workerChecked = true;
  refreshCards();
}

async function quickStart(preset) {
  setNotice('');
  if (preset === 'A') {
    const code = $('accessCode').value || $('qCode').value.trim();
    if (!code) { $('qCodeRow').hidden = false; $('qCode').focus(); setNotice(t('needCode')); return; }
    $('accessCode').value = code;
    setNotice(t('starting'), true);
    await connect();
    if (!app.paidAccess) {
      $('accessCode').value = '';
      try { localStorage.removeItem(LS_CODE); } catch { /* ignore */ }
      $('qCodeRow').hidden = false; $('qCode').value = ''; $('qCode').focus();
      setNotice(t('wrongCode'));
      return;
    }
    rememberCode(code);
  } else if (preset === 'D') {
    setNotice(t('starting'), true);
    if (!(app.models['workers-ai'] || []).length) { await connect(); fillFreePickers(); }
    for (const role of ['red', 'blue']) {
      const v = $(`q${role === 'red' ? 'Red' : 'Blue'}Model`).value;
      if (!v) continue;
      const a = freeAgent(v);
      PRESETS.D[role] = a.provider;
      PRESETS.D[`${role}Model`] = a.model;
    }
    if (paidSide({ provider: PRESETS.D.red }) || paidSide({ provider: PRESETS.D.blue })) {
      // BgGPT on the operator key: same access code as the paid card
      const code = $('accessCode').value || $('qCode').value.trim();
      if (!code) { $('qCodeRow').hidden = false; $('qCode').focus(); setNotice(t('bgNeedCode')); return; }
      $('accessCode').value = code;
    }
  }
  if (app.status === 'finished') { app.runner = null; app.snap = null; app.status = 'idle'; }
  applyPreset(preset);
  await startBattle();
  if (app.status === 'running') {
    const target = $('story');
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  refreshCards();
}

// ---- free open-model pickers
// Option value: the model id for Workers AI, "bggpt|<model>" for BgGPT.
const freeValue = (a) => (a.provider === 'bggpt' ? `bggpt|${a.model}` : a.model);
const freeAgent = (v) => (String(v).startsWith('bggpt|') ? { provider: 'bggpt', model: String(v).slice(6) } : { provider: 'workers-ai', model: String(v) });
function fillFreePickers() {
  const list = [...(app.models['workers-ai'] || []).map((m) => ({ provider: 'workers-ai', model: m })), ...(app.models.bggpt || []).map((m) => ({ provider: 'bggpt', model: m }))];
  const lock = bgOpen() ? '' : ` · ${lang === 'bg' ? 'с код' : 'needs code'}`;
  for (const [id, want] of [['qRedModel', PRESETS.D.redModel], ['qBlueModel', PRESETS.D.blueModel]]) {
    const sel = $(id);
    const prev = sel.value || want;
    sel.replaceChildren(...list.map((a) => {
      const meta = agentMeta(a, lang, true);
      const label = (meta ? `${agentName(a, lang)} · ${meta}` : agentName(a, lang)) + (a.provider === 'bggpt' ? lock : '');
      return new Option(label, freeValue(a));
    }));
    if (list.some((a) => freeValue(a) === prev)) sel.value = prev;
  }
}

// ---- bring your own key (memory only)
const OWN_RE = { anthropic: /^sk-ant-[A-Za-z0-9_\-]{20,200}$/, openai: /^sk-[A-Za-z0-9_\-]{20,300}$/, bggpt: /^[A-Za-z0-9_\-.]{16,300}$/ };
const OWN_NAME = { anthropic: 'Anthropic', openai: 'OpenAI', bggpt: 'BgGPT' };
async function loadOwnModels() {
  const keys = {};
  const a = $('qOwnAnthropic').value.trim();
  const o = $('qOwnOpenAI').value.trim();
  const b = $('qOwnBgGPT').value.trim();
  if (!a && !o && !b) { setCardStatus('qOwnStatus', t('ownNeed')); return; }
  if (a && !OWN_RE.anthropic.test(a)) { setCardStatus('qOwnStatus', t('ownBad') + 'Anthropic'); return; }
  if (o && (!OWN_RE.openai.test(o) || o.startsWith('sk-ant-'))) { setCardStatus('qOwnStatus', t('ownBad') + 'OpenAI'); return; }
  if (b && !OWN_RE.bggpt.test(b)) { setCardStatus('qOwnStatus', t('ownBad') + 'BgGPT'); return; }
  if (a) keys.anthropic = a;
  if (o) keys.openai = o;
  if (b) keys.bggpt = b;
  setCardStatus('qOwnStatus', t('ownLoading'));
  $('qOwnLoad').disabled = true;
  const api = new ArenaAPI(currentWorkerUrl(), '', keys);
  const opts = [];
  const errors = [];
  try {
    for (const p of Object.keys(keys)) {
      const r = await api.ownModels(p);
      if (r.status === 200) for (const m of r.data.models) opts.push({ provider: p, model: m, key: 'user' });
      else errors.push(`${OWN_NAME[p]}: ${explain(r)}`);
    }
  } catch (e) { errors.push(e.message); }
  $('qOwnLoad').disabled = false;
  if (!opts.length) { app.userKeys = {}; $('qOwnPick').hidden = true; setCardStatus('qOwnStatus', errors.join(' ')); return; }
  app.userKeys = {};
  for (const x of opts) app.userKeys[x.provider] = keys[x.provider]; // keep only keys the provider accepted
  for (const m of app.models['workers-ai'] || []) opts.push({ provider: 'workers-ai', model: m });
  app.ownOptions = opts;
  const pretty = (x) => (x.provider === 'workers-ai' ? `${agentName(x, lang)} · ${lang === 'bg' ? 'безплатно' : 'free'}` : agentName(x, lang));
  for (const id of ['qOwnRed', 'qOwnBlue']) $(id).replaceChildren(...opts.map((x, i) => new Option(pretty(x), String(i))));
  const own = opts.filter((x) => x.key === 'user');
  const firstOf = (p) => opts.findIndex((x) => x.provider === p && x.key === 'user');
  const redIdx = firstOf('anthropic') >= 0 ? firstOf('anthropic') : 0;
  let blueIdx = firstOf('openai');
  if (blueIdx < 0) blueIdx = opts.findIndex((x, i) => i !== redIdx && (x.provider === 'workers-ai' || x.provider !== opts[redIdx].provider));
  $('qOwnRed').value = String(redIdx);
  $('qOwnBlue').value = String(blueIdx < 0 ? redIdx : blueIdx);
  $('qOwnPick').hidden = false;
  setCardStatus('qOwnStatus', `${t('ownReady')} (${own.length})${errors.length ? ' · ' + errors.join(' ') : ''}`, true);
}

async function startOwn() {
  const opts = app.ownOptions || [];
  const red = opts[Number($('qOwnRed').value)];
  const blue = opts[Number($('qOwnBlue').value)];
  if (!red || !blue) return;
  const strip = (x) => (x.key === 'user' ? { provider: x.provider, model: x.model, key: 'user' } : { provider: x.provider, model: x.model });
  const base = readConfig();
  if (app.status === 'finished') { app.runner = null; app.snap = null; app.status = 'idle'; }
  await startBattle({ rounds: base.rounds, seed: base.seed, red: strip(red), blue: strip(blue) });
  if (app.status === 'running') $('story').scrollIntoView({ behavior: 'smooth', block: 'start' });
  refreshCards();
}

function initQuickStart() {
  initLearning();
  $('qOwnLoad').addEventListener('click', loadOwnModels);
  $('qOwn').addEventListener('click', startOwn);
  const code = storedCode();
  if (code) { $('accessCode').value = code; $('qCode').value = code; }
  $('qDemo').addEventListener('click', () => quickStart('C'));
  $('qFree').addEventListener('click', () => quickStart('D'));
  $('qPaid').addEventListener('click', () => quickStart('A'));
  $('qCode').addEventListener('keydown', (e) => { if (e.key === 'Enter') quickStart('A'); });
  $('qRemember').addEventListener('change', () => { if (!$('qRemember').checked) rememberCode(''); });
  $('qLang').addEventListener('click', () => {
    lang = lang === 'bg' ? 'en' : 'bg';
    try { localStorage.setItem('arena.lang', lang); } catch { /* ignore */ }
    applyLang();
  });
  applyLang();
  checkWorker().then(() => connect()).then(() => { fillFreePickers(); refreshCards(); });
}

// ------------------------------------------------------------ init
function init() {
  for (const role of ['red', 'blue']) {
    const sel = $(`${role}Provider`);
    for (const [v, t] of PROVIDERS) sel.append(new Option(t, v));
  }
  try { $('workerUrl').value = localStorage.getItem(LS_URL) || DEFAULT_WORKER; } catch { $('workerUrl').value = DEFAULT_WORKER; }
  applyPreset('C');
  $('modePreset').addEventListener('change', (e) => { if (e.target.value !== 'custom') applyPreset(e.target.value); });
  for (const role of ['red', 'blue']) {
    $(`${role}Provider`).addEventListener('change', () => { fillModels(role); onConfigChanged(); });
    $(`${role}Model`).addEventListener('change', onConfigChanged);
  }
  $('rounds').addEventListener('change', onConfigChanged);
  $('seed').addEventListener('change', onConfigChanged);
  $('btnSeed').addEventListener('click', () => {
    const a = new Uint32Array(1); crypto.getRandomValues(a);
    $('seed').value = `scenario-${a[0].toString(36)}`;
    onConfigChanged();
  });
  const speedLbl = () => { $('speedLbl').textContent = `${(Number($('speed').value) / 1000).toFixed(1)} s`; };
  $('speed').addEventListener('input', speedLbl); speedLbl();
  $('btnStart').addEventListener('click', startBattle);
  $('btnPause').addEventListener('click', pause);
  $('btnResume').addEventListener('click', resume);
  $('btnStop').addEventListener('click', stop);
  $('btnReset').addEventListener('click', reset);
  $('btnSwap').addEventListener('click', swapRoles);
  $('btnChamp').addEventListener('click', championship);
  $('btnJSON').addEventListener('click', exportJSON);
  $('btnCSV').addEventListener('click', exportCSV);
  $('btnReport').addEventListener('click', downloadReport);
  updateReportButton();
  $('btnReplay').addEventListener('click', verifyReplay);
  $('btnSettings').addEventListener('click', () => { $('settings').hidden = !$('settings').hidden; });
  $('btnConnect').addEventListener('click', connect);
  onConfigChanged();
  initQuickStart();
  restoreBattle();
}

init();
