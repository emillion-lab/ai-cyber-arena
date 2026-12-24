// Tournament page: shows the official tournament, lets a visitor run their own, and exports
// the results (HTML report with charts and analysis, CSV, JSON, print → PDF).
import { analyse, toCSV, reportHTML, chartKeep, chartSize, chartMix, tableHTML, adviceHTML, h2hHTML, compact } from './tournament.js?v=20261224b';
import { ArenaAPI, RemoteRunner } from './api.js?v=20261224b';
import { MODEL_INFO, agentMeta } from './story.js?v=20261224b';

const $ = (id) => document.getElementById(id);
const DEFAULT_WORKER = 'https://ai-cyber-arena.mihov-emil.workers.dev';
const OFFICIAL = 'data/tournament-latest.json';
const SEEDS = ['cyberbank-zero-1', 'tournament-2026-12-18-b', 'tournament-2026-12-18-c'];
const ROUNDS = 10;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const T = {
  bg: {
    tag: 'ТУРНИР НА МОДЕЛИТЕ', back: '← Към битките', tabOfficial: 'Официален турнир', tabMine: 'Пусни свой',
    mineT: 'Пусни свой турнир', mineD: 'Избери модели и тест. Битките вървят една след друга през безплатния AI лимит на сайта. Сценариите са същите като в официалния турнир, така че резултатът е пряко сравним.',
    mode: 'Тест', modeDef: 'Защита срещу бот α (контролиран — сменя се само защитникът)', modeH2h: 'AI срещу AI, всеки с всеки, с размяна на ролите (до 3 модела)',
    seeds: 'Сценарии', pick: 'Модели', run: '▶ Старт на турнира', stop: 'СТОП', loading: 'Зареждам резултатите…',
    sim: 'Само симулация. Банката, клиентите и парите са измислени. Моделите избират символични действия, двигателят решава резултата. Тежестите на моделите не се обучават.',
    need: 'Нужни {n} AI рунда · остават {m} за днес (общо за целия сайт)', tooMuch: 'Не стигат за днес — избери по-малко модели или сценарии. Лимитът се нулира в 02:00 българско време.',
    pickMore: 'Избери поне {k} модела.', h2hMax: 'За „AI срещу AI“ избери до 3 модела.', noWorker: 'Worker-ът не отговаря. Официалните резултати се виждат и без него.',
    official: 'Официален турнир', mine: 'Твоят турнир', verdict: 'Извод', charts: 'Резултати', advice: 'Анализ и препоръки по модел', table: 'Всички числа', h2h: 'Битки AI срещу AI',
    keepT: 'Колко пази банката', keepD: '100% = без загуба; 0% = откраднатото + щетата за честни клиенти стига прага (25 000 € за 10 рунда). Сивите ленти са ботове с правила, без AI — контролна група.',
    sizeT: 'Размер на модела срещу защита', sizeD: 'Ако „по-голямото е по-добро“, точките вървят нагоре надясно.',
    mixT: 'Какво прави защитникът в ходовете си', mixD: '„Действа“ = замразява, блокира, изолира, ограничава, слага правило. „Наблюдава“ = следи и разследва, без да спре нищо.',
    tap: 'Докосни лента или точка за точните числа.', dl: 'Свали', dlReport: 'Отчет с графики (HTML)', dlCSV: 'Таблица (CSV)', dlJSON: 'Данни (JSON)', print: 'Печат / PDF',
    running: 'Битка {i} от {n}: {r} напада, {b} защитава…', doneOne: '{r} → {b}: {w}, откраднати {s}', fail: 'Спря: {e}', stopped: 'Спрян от теб.', allDone: 'Готово. Анализът е по-долу.',
    red: 'нападателят печели', blue: 'защитникът печели', limit: 'Безплатният AI лимит за днес свърши.', design: 'Всеки модел защитава една и съща измислена банка срещу един и същ скриптиран нападател (бот α), в едни и същи сценарии, по 10 рунда. Сменя се само защитникът.',
    date: 'Дата', battles: 'Битки', none: 'Още няма резултати. Старите са занулени на 24.12.2026, защото правилата станаха по-реалистични.', meaning: 'Какво показва турнирът', auto: 'Автоматичен анализ на числата',
  },
  en: {
    tag: 'MODEL TOURNAMENT', back: '← Back to battles', tabOfficial: 'Official tournament', tabMine: 'Run your own',
    mineT: 'Run your own tournament', mineD: 'Pick models and a test. Battles run one after another on the site\'s free AI allowance. Scenarios are the same as in the official tournament, so results compare directly.',
    mode: 'Test', modeDef: 'Defence against bot α (controlled — only the defender changes)', modeH2h: 'AI vs AI, round-robin with swapped roles (up to 3 models)',
    seeds: 'Scenarios', pick: 'Models', run: '▶ Start tournament', stop: 'STOP', loading: 'Loading results…',
    sim: 'Simulation only. The bank, customers and money are fictional. Models pick symbolic actions; the engine decides outcomes. Model weights are not trained.',
    need: 'Needs {n} AI rounds · {m} left today (shared by the whole site)', tooMuch: 'Not enough for today — pick fewer models or scenarios. The limit resets at 00:00 UTC.',
    pickMore: 'Pick at least {k} models.', h2hMax: 'For "AI vs AI" pick up to 3 models.', noWorker: 'The Worker is not answering. Official results still work.',
    official: 'Official tournament', mine: 'Your tournament', verdict: 'Conclusion', charts: 'Results', advice: 'Analysis and advice per model', table: 'All numbers', h2h: 'AI vs AI battles',
    keepT: 'How well the bank is kept', keepD: '100% = no loss; 0% = stolen money + harm to honest customers reaches the limit (25,000 € for 10 rounds). Grey bars are rule bots without AI — the control group.',
    sizeT: 'Model size vs defence', sizeD: 'If "bigger is better", the dots rise to the right.',
    mixT: 'What the defender does on its turns', mixD: '"Acts" = freeze, block, isolate, restrict, add a rule. "Observes" = monitor and investigate without stopping anything.',
    tap: 'Tap a bar or dot for exact numbers.', dl: 'Download', dlReport: 'Report with charts (HTML)', dlCSV: 'Table (CSV)', dlJSON: 'Data (JSON)', print: 'Print / PDF',
    running: 'Battle {i} of {n}: {r} attacks, {b} defends…', doneOne: '{r} → {b}: {w}, stolen {s}', fail: 'Stopped: {e}', stopped: 'Stopped by you.', allDone: 'Done. The analysis is below.',
    red: 'attacker wins', blue: 'defender wins', limit: 'The free AI allowance for today is used up.', design: 'Every model defends the same fictional bank against the same scripted attacker (bot α), on the same scenarios, for 10 rounds. Only the defender changes.',
    date: 'Date', battles: 'Battles', none: 'No results yet. Older ones were reset on 24.12.2026 because the rules became more realistic.', meaning: 'What the tournament shows', auto: 'Automatic analysis of the numbers',
  },
};
let lang = 'bg';
try { lang = localStorage.getItem('arena.lang') || ((navigator.language || '').toLowerCase().startsWith('bg') ? 'bg' : 'en'); } catch { /* ignore */ }
const t = (k, o = {}) => String((T[lang] && T[lang][k]) || T.en[k] || k).replace(/\{(\w+)\}/g, (_, x) => (o[x] ?? ''));

const state = { view: 'official', official: null, mine: { title: '', date: '', battles: [] }, models: [], status: null, running: false, stop: false };
let api = null;
try { api = new ArenaAPI(localStorage.getItem('arena.workerUrl') || DEFAULT_WORKER); } catch { api = new ArenaAPI(DEFAULT_WORKER); }

function applyLang() {
  document.documentElement.lang = lang;
  for (const el of document.querySelectorAll('[data-t]')) el.textContent = t(el.dataset.t);
  $('tLang').textContent = lang === 'bg' ? 'EN' : 'BG';
  fillModels();
  estimate();
  render();
}

// ------------------------------------------------------------ rendering
function current() { return state.view === 'official' ? state.official : state.mine; }

function render() {
  const ds = current();
  const box = $('tResult');
  if (!ds || !ds.battles || !ds.battles.length) { box.innerHTML = `<p class="hint">${esc(state.view === 'official' && !state.official ? t('loading') : t('none'))}</p>`; return; }
  const an = analyse(ds, lang);
  const cls = { supported: 'ok', rejected: 'no', unclear: 'mid' }[an.thesis.verdict];
  const hasDef = an.models.length > 0;
  box.innerHTML = `
  <div class="card"><h2>${esc(state.view === 'official' ? t('official') : t('mine'))}</h2>
    <p class="tmuted">${esc(t('date'))}: ${esc(ds.date || '—')} · ${esc(t('battles'))}: ${ds.battles.length}</p>
    ${ds.summary && ds.summary[lang] ? `<h3>${esc(t('meaning'))}</h3><ul class="tsum">${ds.summary[lang].map((l) => `<li>${esc(l)}</li>`).join('')}</ul><h3>${esc(t('auto'))}</h3>` : ''}
    ${hasDef ? `<p class="tverdict ${cls}">${esc(an.lines[0])}</p>${an.lines.slice(1).map((l) => `<p>${esc(l)}</p>`).join('')}<p class="tmuted">${esc(an.note)}</p><p class="tmuted">${esc(an.limits)}</p>` : ''}
  </div>
  ${hasDef ? `<div class="card"><h2>${esc(t('charts'))}</h2>
    <h3>${esc(t('keepT'))}</h3><p class="tmuted">${esc(t('keepD'))}</p>${chartKeep(an)}<p class="ttip">${esc(t('tap'))}</p>
    <h3>${esc(t('sizeT'))}</h3><p class="tmuted">${esc(t('sizeD'))}</p>${chartSize(an)}<p class="ttip"></p>
    <h3>${esc(t('mixT'))}</h3><p class="tmuted">${esc(t('mixD'))}</p>${chartMix(an)}<p class="ttip"></p></div>
  <div class="card"><h2>${esc(t('advice'))}</h2>${adviceHTML(an)}</div>
  <div class="card"><h2>${esc(t('table'))}</h2><div class="tscroll">${tableHTML(an)}</div></div>` : ''}
  ${an.h2h.length ? `<div class="card"><h2>${esc(t('h2h'))}</h2><div class="tscroll">${h2hHTML(an)}</div></div>` : ''}
  <div class="card"><h2>${esc(t('dl'))}</h2><div class="tdl">
    <button type="button" id="dlReport" class="primary">${esc(t('dlReport'))}</button><button type="button" id="dlCSV">${esc(t('dlCSV'))}</button>
    <button type="button" id="dlJSON">${esc(t('dlJSON'))}</button><button type="button" id="dlPrint">${esc(t('print'))}</button></div></div>`;
  const name = `ai-arena-tournament-${(ds.date || new Date().toISOString()).slice(0, 10)}`;
  $('dlReport').addEventListener('click', () => download(`${name}.html`, reportHTML(an, { title: ds.title, date: ds.date, design: ds.design && ds.design[lang], summary: ds.summary && ds.summary[lang] }), 'text/html'));
  $('dlCSV').addEventListener('click', () => download(`${name}.csv`, toCSV(ds), 'text/csv'));
  $('dlJSON').addEventListener('click', () => download(`${name}.json`, JSON.stringify(ds, null, 1), 'application/json'));
  $('dlPrint').addEventListener('click', () => window.print());
}

// exact numbers on tap (touch screens have no hover)
$('tResult').addEventListener('click', (e) => {
  const mark = e.target.closest('rect, circle');
  const title = mark && mark.querySelector('title');
  const card = mark && mark.closest('svg');
  if (!title || !card) return;
  const tip = card.nextElementSibling;
  if (tip && tip.classList.contains('ttip')) tip.textContent = title.textContent;
});

function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

// ------------------------------------------------------------ run your own
function fillModels() {
  const box = $('tModelList');
  const checked = new Set([...box.querySelectorAll('input:checked')].map((i) => i.value));
  const defaults = ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/meta/llama-4-scout-17b-16e-instruct', '@cf/ibm-granite/granite-4.0-h-micro'];
  box.innerHTML = '';
  for (const m of state.models) {
    const i = MODEL_INFO[m];
    const lab = document.createElement('label');
    const cb = document.createElement('input');
    cb.type = 'checkbox'; cb.value = m; cb.checked = checked.size ? checked.has(m) : defaults.includes(m);
    cb.addEventListener('change', estimate);
    const txt = document.createElement('span');
    txt.textContent = i ? `${i.name} (${i.maker})` : m.split('/').pop();
    const small = document.createElement('small');
    small.textContent = agentMeta({ provider: 'workers-ai', model: m }, lang, true);
    txt.append(small);
    lab.append(cb, txt);
    box.append(lab);
  }
}

function plan() {
  const picked = [...$('tModelList').querySelectorAll('input:checked')].map((i) => i.value);
  const seeds = SEEDS.slice(0, Number($('tSeeds').value) || 1);
  const wa = (model) => ({ provider: 'workers-ai', model });
  const out = [];
  if ($('tMode').value === 'defence') {
    for (const seed of seeds) {
      out.push({ seed, red: { provider: 'demo', model: 'alpha' }, blue: { provider: 'demo', model: 'beta' }, ai: false });
      for (const m of picked) out.push({ seed, red: { provider: 'demo', model: 'alpha' }, blue: wa(m), ai: true });
    }
  } else {
    for (const seed of seeds) for (const a of picked) for (const b of picked) if (a !== b) out.push({ seed, red: wa(a), blue: wa(b), ai: true });
  }
  return { picked, list: out };
}

function remaining() {
  const s = state.status;
  if (!s || !s.limits || !s.today) return null;
  return Math.max(0, s.limits.maxFreeAiRoundsPerDay - (s.today.freeAiRounds || 0));
}

function estimate() {
  if (!$('tModelList')) return;
  const { picked, list } = plan();
  const h2h = $('tMode').value === 'h2h';
  const need = list.filter((p) => p.ai).length * ROUNDS;
  const left = remaining();
  let msg = '', ok = true;
  if (left === null || !state.models.length) { msg = t('noWorker'); ok = false; }
  else if (picked.length < (h2h ? 2 : 1)) { msg = t('pickMore', { k: h2h ? 2 : 1 }); ok = false; }
  else if (h2h && picked.length > 3) { msg = t('h2hMax'); ok = false; }
  else { msg = t('need', { n: need, m: left }); if (need > left) { msg += ` ${t('tooMuch')}`; ok = false; } }
  $('tEstimate').textContent = msg;
  $('tRun').disabled = !ok || state.running;
}

function nm(a) {
  if (a.provider === 'demo') return lang === 'bg' ? `бот ${a.model === 'alpha' ? 'α' : 'β'}` : `bot ${a.model === 'alpha' ? 'α' : 'β'}`;
  return (MODEL_INFO[a.model] || {}).name || a.model;
}
function progress(text) {
  const li = document.createElement('li');
  li.textContent = text;
  $('tProgress').append(li);
  return li;
}

async function runMine() {
  const { list } = plan();
  if (!list.length) return;
  state.running = true; state.stop = false;
  $('tStop').disabled = false; estimate();
  $('tProgress').innerHTML = '';
  const date = new Date().toISOString();
  state.mine = { title: lang === 'bg' ? 'AI Cyber Arena — моят турнир' : 'AI Cyber Arena — my tournament', date, design: { bg: T.bg.design, en: T.en.design }, battles: [] };
  showView('mine');
  for (let i = 0; i < list.length; i += 1) {
    if (state.stop) { progress(t('stopped')); break; }
    const p = list[i];
    const li = progress(t('running', { i: i + 1, n: list.length, r: nm(p.red), b: nm(p.blue) }));
    const t0 = Date.now();
    try {
      const runner = new RemoteRunner(api, { rounds: ROUNDS, seed: p.seed, red: p.red, blue: p.blue });
      let snap = await runner.start();
      let guard = 0, lastRound = -1, stuck = 0;
      while (!['finished', 'stopped'].includes(snap.status) && guard < ROUNDS * 4) {
        guard += 1;
        if (state.stop) { snap = await runner.control('stop'); break; }
        snap = await runner.step();
        if (snap.status === 'paused') snap = await runner.control('resume');
        const r = snap.view ? snap.view.round : 0;
        stuck = r === lastRound ? stuck + 1 : 0;
        lastRound = r;
        if (snap.notice && stuck >= 2) throw new Error(snap.notice);
      }
      const v = snap.view || {};
      const used = (v.history || []).filter((h) => (h.blue.agent && h.blue.agent.source === 'fallback') || (h.red.agent && h.red.agent.source === 'fallback'));
      state.mine.battles.push(compact({ seed: p.seed, rounds: ROUNDS, red: p.red, blue: p.blue, winner: v.winner, endReason: v.endReason, fingerprint: v.fingerprint,
        metrics: v.metrics, history: v.history, seconds: Math.round((Date.now() - t0) / 1000), note: used.length ? `fallback x${used.length}` : undefined }));
      const stolen = ((v.metrics || {}).measured || {}).simulatedDamageEUR || 0;
      li.textContent = t('doneOne', { r: nm(p.red), b: nm(p.blue), w: v.winner === 'red' ? t('red') : t('blue'), s: `${Math.round(stolen).toLocaleString('de-DE')} €` });
      render();
    } catch (e) {
      const msg = /limit/i.test(String(e.message)) ? t('limit') : e.message;
      li.textContent = t('fail', { e: msg });
      break;
    }
  }
  if (!state.stop) progress(t('allDone'));
  state.running = false;
  $('tStop').disabled = true;
  await loadStatus();
  render();
}

function showView(v) {
  state.view = v;
  $('tabOfficial').classList.toggle('on', v === 'official');
  $('tabMine').classList.toggle('on', v === 'mine');
  $('paneMine').hidden = v !== 'mine';
  render();
}

async function loadStatus() {
  try {
    const [s, m] = await Promise.all([api.status(), state.models.length ? null : api.models()]);
    if (s.status === 200) state.status = s.data;
    if (m && m.status === 200) state.models = (m.data.models && m.data.models['workers-ai']) || [];
  } catch { state.status = null; }
  fillModels();
  estimate();
}

async function loadOfficial() {
  try {
    const r = await fetch(`${OFFICIAL}?v=${Date.now().toString(36)}`);
    state.official = r.ok ? await r.json() : { battles: [] };
  } catch { state.official = { battles: [] }; }
  if (state.view === 'official') render();
}

$('tLang').addEventListener('click', () => { lang = lang === 'bg' ? 'en' : 'bg'; try { localStorage.setItem('arena.lang', lang); } catch { /* ignore */ } applyLang(); });
$('tabOfficial').addEventListener('click', () => showView('official'));
$('tabMine').addEventListener('click', () => showView('mine'));
$('tMode').addEventListener('change', estimate);
$('tSeeds').addEventListener('change', estimate);
$('tRun').addEventListener('click', runMine);
$('tStop').addEventListener('click', () => { state.stop = true; });

applyLang();
loadOfficial();
loadStatus();
