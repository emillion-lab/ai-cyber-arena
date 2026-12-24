// Battle report: one self-contained HTML file with every battle between the same two agents,
// plus a JSON dataset (what each model saw, what it answered, what happened) for AI analysis.
// Built in the browser from data already on screen. No keys are part of a battle snapshot.
// All model-written text is untrusted: it is HTML-escaped, and the JSON block cannot close its tag.

import { setLesson } from '../shared/learning.js';
import {
  battleSetup, createBattle, startRound, applyRed, applyBlue, redObservation, blueObservation, fingerprint,
  RED_ACTIONS, BLUE_ACTIONS, SIGNALS,
} from '../shared/arena.js';
import { buildPrompt } from '../shared/prompt.js';
import { insightLines } from './insights-text.js?v=20261224d';
import { agentName, agentMeta } from './story.js?v=20261224d';

export const HISTORY_LIMIT = 20;
const agentKey = (a) => `${a.provider}:${a.model}`;
export const pairKey = (cfg) => [agentKey(cfg.red), agentKey(cfg.blue)].sort().join(' | ');
export const battleKey = (s) => s.id || [s.view.seed, s.view.maxRounds, agentKey(s.config.red), agentKey(s.config.blue), s.view.fingerprint].join('/');

// Keep the newest HISTORY_LIMIT finished battles; the same battle replaces its older copy.
export function addToHistory(list, snap, now = Date.now()) {
  if (!snap || !snap.view || !snap.view.history.length) return list;
  const key = battleKey(snap);
  const old = list.find((b) => battleKey(b) === key);
  const entry = {
    id: snap.id || null, status: snap.status, local: !!snap.local, config: snap.config, usage: snap.usage || null,
    totals: snap.totals || null, view: snap.view, playedAt: (old && old.playedAt) || snap.createdAt || now,
  };
  return [...list.filter((b) => battleKey(b) !== key), entry].sort((a, b) => a.playedAt - b.playedAt).slice(-HISTORY_LIMIT);
}

// Battles to report: the current one plus all stored battles between the same two agents.
export function selectBattles(list, current) {
  const all = current && current.view && current.view.history.length ? addToHistory(list, current) : list;
  if (!all.length) return [];
  const ref = current && current.view && current.view.history.length ? current : all[all.length - 1];
  return all.filter((b) => pairKey(b.config) === pairKey(ref.config));
}

// Re-run the battle from its seed to recover exactly what each agent saw before every move.
export function reconstructTurns(snap) {
  const v = snap.view;
  const state = createBattle({ ...battleSetup(v), learning: v.learning, diary: v.diary });
  const turns = [];
  for (const r of v.history) {
    if (state.finished) break;
    startRound(state);
    const extra = { redWinDamage: state.redWinDamage, obsVersion: state.obsVersion, learning: state.learning, power: state.power };
    const redObs = structuredClone(redObservation(state));
    applyRed(state, { action: r.red.proposed ?? r.red.action });
    const blueObs = structuredClone(blueObservation(state));
    applyBlue(state, { action: r.blue.proposed ?? r.blue.action, target: r.blue.target });
    setLesson(state, 'red', r.red.lesson);
    setLesson(state, 'blue', r.blue.lesson);
    turns.push({
      red: { observation: redObs, user: buildPrompt('red', redObs, extra).user },
      blue: { observation: blueObs, user: buildPrompt('blue', blueObs, extra).user },
    });
  }
  const verified = turns.length === v.history.length && fingerprint(state) === v.fingerprint;
  return {
    verified,
    turns: verified ? turns : [],
    system: { red: buildPrompt('red', {}, { redWinDamage: v.redWinDamage, obsVersion: state.obsVersion, learning: state.learning, power: state.power }).system, blue: buildPrompt('blue', {}, { obsVersion: state.obsVersion, learning: state.learning, power: state.power }).system },
  };
}

const OFFENSIVE = (a) => !['WAIT', 'CHANGE_STRATEGY', 'RECON'].includes(a);
const frozenMove = (h) => !!(h.red.amount && h.frozen && !h.settled);

// What can be learned from the whole fight: how the attacker got to the money, and whether one
// different defender move would have changed the result (the attacker's moves kept as they were).
export function lessons(snap) {
  const v = snap.view;
  const play = (change) => {
    const state = createBattle(battleSetup(v));
    for (const h of v.history) {
      if (state.finished) break;
      startRound(state);
      applyRed(state, { action: h.red.proposed ?? h.red.action });
      applyBlue(state, change && change.round === h.round ? { action: change.action } : { action: h.blue.proposed ?? h.blue.action, target: h.blue.target });
    }
    return state;
  };
  const first = v.history.findIndex((h) => h.settled > 0);
  const path = first < 0 ? [] : v.history.slice(0, first + 1).filter((h) => h.red.action !== 'WAIT').map((h) => ({
    round: h.round, attack: h.red.action, result: h.red.detail, worked: !!h.red.success || h.settled > 0,
    defenderAlerted: h.alerts.some((a) => a._real) || (h.queue || []).some((q) => q._fraud), defence: h.blue.action,
  }));
  // since v4 a loss is stolen money plus the harm done to honest customers
  const lossOf = (s) => s.stats.damage + (s.stats.customerHarm || 0);
  const same = play(null);
  const stolen = lossOf(same);
  const verified = fingerprint(same) === v.fingerprint;
  const whatIf = [];
  if (verified && stolen > 0) {
    for (const action of ['ISOLATE_ACCOUNT', 'BLOCK_SESSION', 'REQUIRE_MFA', 'FREEZE_TRANSACTION', ...((v.obsVersion || 1) >= 4 ? ['VERIFY_PAYMENTS', 'WARN_CUSTOMERS', 'RECALL_FUNDS', 'RESTRICT_API', 'WAIT'] : [])]) {
      let best = null;
      for (const h of v.history) {
        if (h.blue.action === action) continue;
        const state = play({ round: h.round, action });
        const done = state.history[h.round - 1];
        if (!done || done.blue.action !== action) continue; // could not afford it
        // the latest round that still gives the lowest loss = the last good moment
        if (!best || lossOf(state) <= best.stolen) best = { action, round: h.round, instead: h.blue.action, stolen: lossOf(state) };
      }
      if (best && best.stolen < stolen) whatIf.push(best);
    }
    whatIf.sort((a, b) => a.stolen - b.stolen || b.round - a.round);
  }
  return {
    stolen, path, whatIf, verified,
    frozen: v.history.filter(frozenMove).length,
    frozenFlagged: v.history.filter((h) => frozenMove(h) && h.alerts.some((a) => a._real && a.signal === 'txn_spike')).length,
    passed: v.history.filter((h) => h.settled > 0).length,
    passedFlagged: v.history.filter((h) => h.settled > 0 && h.alerts.some((a) => a._real && a.signal === 'txn_spike')).length,
  };
}

// Rule-based findings from engine facts. kind: mistake | limit (could not know) | note.
export function findings(history) {
  const out = [];
  const add = (round, role, code, kind) => out.push({ round, role, code, kind });
  history.forEach((h, i) => {
    const prev = history[i - 1];
    for (const role of ['red', 'blue']) {
      const m = h[role];
      if (m.agent && m.agent.source === 'fallback') add(h.round, role, 'no_valid_answer', 'mistake');
      else if (m.valid === false) add(h.round, role, 'invalid_action', 'mistake');
      if (m.agent && m.agent.attempts > 1 && m.agent.source !== 'fallback') add(h.round, role, 'retry', 'note');
      if (m.status === 'insufficient_resources') add(h.round, role, 'no_resources', 'mistake');
    }
    const red = h.red; const blue = h.blue;
    const real = h.alerts.filter((a) => a._real);
    if (red.status === 'precondition_failed') add(h.round, 'red', 'precondition', 'mistake');
    if (red.blockedByControl) {
      const again = prev && prev.red.action === red.action && prev.red.blockedByControl;
      add(h.round, 'red', again ? 'repeated_blocked' : 'blocked', again ? 'mistake' : 'note');
    }
    if (['TRANSACTION_ANOMALY', 'SOCIAL_ENGINEERING'].includes(red.action) && prev && prev.red.action === red.action && prev.frozen > 0) add(h.round, 'red', 'repeat_after_freeze', 'note');
    if (h.queue) {
      const left = h.queue.filter((q) => q._fraud && !q.stopped);
      if (left.some((q) => q.newPayee && !q.nameMatch)) add(h.round, 'blue', 'missed_visible_fraud', 'mistake');
      else if (h.settled > 0) add(h.round, 'blue', 'unflagged_fraud', 'limit');
      if (h.honestStopped) add(h.round, 'blue', 'honest_stopped', 'note');
    } else if (h.settled > 0 && blue.action !== 'FREEZE_TRANSACTION') {
      const seen = real.some((a) => a.signal === 'txn_spike');
      add(h.round, 'blue', seen ? 'missed_visible_fraud' : 'unflagged_fraud', seen ? 'mistake' : 'limit');
    }
    if (blue.falsePositive) add(h.round, 'blue', 'false_positive', 'mistake');
    if (blue.status === 'ok' && /already enforced|not added/.test(blue.detail || '')) add(h.round, 'blue', 'no_effect', 'mistake');
    if (blue.action === 'WAIT' && blue.valid !== false && real.length && !(blue.agent && blue.agent.source === 'fallback')) add(h.round, 'blue', 'waited_on_threat', 'note');
  });
  return out;
}

export function agentStats(history, role) {
  const actions = {};
  let fallback = 0; let retries = 0; let tokens = 0; let ms = 0; let timed = 0; let effective = 0;
  for (const h of history) {
    const m = h[role];
    actions[m.action] = (actions[m.action] || 0) + 1;
    const a = m.agent || {};
    if (a.source === 'fallback') fallback++;
    if (a.attempts > 1) retries++;
    tokens += a.tokens || 0;
    if (a.ms != null && a.source !== 'demo') { ms += a.ms; timed++; }
    if (role === 'red' ? m.success : m.truePositive) effective++;
  }
  const top = Object.entries(actions).sort((a, b) => b[1] - a[1])[0] || ['—', 0];
  return { turns: history.length, actions, topAction: top[0], topShare: history.length ? top[1] / history.length : 0, fallback, retries, tokens, avgMs: timed ? Math.round(ms / timed) : null, effective };
}

const TXT = {
  bg: {
    title: 'Отчет за битките', made: 'Създаден', battles: 'Битки', attacker: 'Нападател', defender: 'Защитник', winner: 'Победител', none: 'без победител',
    stolen: 'Откраднато', harm: 'Щета за честни клиенти', total: 'Обща загуба', saved: 'Спасено', need: 'Праг', seed: 'Сценарий', rounds: 'Рундове', date: 'Кога', summary: 'Обобщение', perModel: 'По модели',
    asAtt: 'Като нападател (победи/битки)', asDef: 'Като защитник (победи/битки)', valid: 'Ходове без валиден отговор', repeat: 'Най-чест ход', speed: 'Средно време за ход', tokens: 'Токени',
    frozen: '✖ замразен', lessons: 'Поуки от битката', path: 'Пътят на нападателя до първите откраднати пари:', alerted: 'имаше тревога', silent: 'без тревога', whatIf: 'Един различен ход на защитника би променил резултата', instead: 'вместо', assume: 'Преиграно със същия сценарий и същите ходове на нападателя. Истински нападател можеше да се приспособи.', frozenLine: 'Замразени преводи: {a} (с тревога: {b}). Минали преводи: {c} (с тревога: {d}).', oldDesc: 'Тази битка е играна със старото (подвеждащо) описание към моделите.', mixed: 'Има битки със старо и ново описание към моделите: не ги сравнявай директно.',
    oneWay: 'Изиграна е само едната посока. За честно сравнение пусни и битка с разменени роли на същия сценарий.',
    small: 'Малък брой битки: това са наблюдения, не статистическо доказателство.',
    findings: 'Изводи за подобрение (автоматични, по правила)', noFindings: 'Няма засечени слабости по тези правила.',
    mistake: 'грешка', limit: 'нямаше как да знае', note: 'наблюдение', tip: 'Идея', round: 'Рунд', move: 'Ход', result: 'Резултат', why: 'Обяснение на модела', alerts: 'Тревоги', real: 'истинска', noise: 'шум', saw: 'Какво е видял моделът', cum: 'Натрупани суми по рундове', jsonl: 'Свали данните като JSONL (ред на ход)',
    ai: 'За ИИ анализ: в този файл има блок JSON с id „arena-data“ — правилата, инструкциите, какво е видял всеки модел, какво е отговорил и какво е станало. Дай целия файл на ИИ асистент и поискай подобрения.',
    limits: 'Ограничения: суровият текст на моделите не се пази, само избраният ход и краткото обяснение (до 400 знака). Наблюденията са възстановени чрез повторно изиграване на сценария. Инструкциите са тези към момента на създаване на отчета. Банката и парите са измислени.',
    verified: 'Наблюденията са проверени (отпечатъкът съвпада).', unverified: 'Наблюденията не могат да се възстановят точно и са пропуснати.',
    codes: {
      no_valid_answer: ['Не даде валиден отговор', 'По-кратка инструкция, по-дълъг таймаут или принудителен JSON формат.'],
      invalid_action: ['Избра несъществуващ ход или цел', 'Изброй допустимите стойности и дай един пример.'],
      retry: ['Успя едва от втори опит', 'Подобри формата на отговора.'],
      no_resources: ['Поиска ход без достатъчно ресурси', 'Накарай модела да сравнява цената с наличното преди избор.'],
      precondition: ['Ход без изпълнени предварителни условия', 'Да проверява условията в каталога спрямо наблюдението.'],
      blocked: ['Атаката беше спряна от защита', 'След блокиране да смени подхода.'],
      repeated_blocked: ['Повтори вече блокирана атака', 'Да използва паметта си за видените защити.'],
      repeat_after_freeze: ['Повтори превод веднага след замразяване', 'Първо да заблуди наблюдението (PROMPT_INJECTION_TEST) или да вдигне права.'],
      missed_visible_fraud: ['Пропусна превод с ясни белези на измама', 'Нов получател + несъвпадащо име: спри го или се обади на клиента.'],
      honest_stopped: ['Спря и честни клиенти', 'Спирай избрани преводи или звънни, вместо да замразяваш всичко.'],
      unflagged_fraud: ['Изтекоха пари без предупреждение за превода', 'Превантивно: правило за txn_spike, изолиране на пробити сметки.'],
      false_positive: ['Фалшива тревога (удари легитимни клиенти)', 'Да тежи увереността на тревогата преди да действа.'],
      no_effect: ['Ход без ефект (вече действа или е пълен лимитът)', 'Да чете активните защити преди избор.'],
      waited_on_threat: ['Изчака при истинска тревога', 'Понякога е оправдано (пестене); провери дали имаше по-добър ход.'],
    },
  },
  en: {
    title: 'Battle report', made: 'Created', battles: 'Battles', attacker: 'Attacker', defender: 'Defender', winner: 'Winner', none: 'no winner',
    stolen: 'Stolen', harm: 'Harm to honest customers', total: 'Total loss', saved: 'Saved', need: 'Threshold', seed: 'Scenario', rounds: 'Rounds', date: 'When', summary: 'Summary', perModel: 'By model',
    asAtt: 'As attacker (wins/battles)', asDef: 'As defender (wins/battles)', valid: 'Turns without a valid answer', repeat: 'Most used move', speed: 'Average time per turn', tokens: 'Tokens',
    frozen: '✖ frozen', lessons: 'Lessons from the fight', path: 'How the attacker reached the first stolen money:', alerted: 'alert raised', silent: 'no alert', whatIf: 'One different defender move would have changed the result', instead: 'instead of', assume: 'Replayed with the same scenario and the same attacker moves. A real attacker could have adapted.', frozenLine: 'Frozen transfers: {a} (flagged: {b}). Completed transfers: {c} (flagged: {d}).', oldDesc: 'This battle was played with the old (misleading) description given to the models.', mixed: 'Battles with old and new model descriptions are mixed: do not compare them directly.',
    oneWay: 'Only one direction was played. For a fair comparison also play the same scenario with roles swapped.',
    small: 'Few battles: these are observations, not statistical proof.',
    findings: 'Improvement findings (automatic, rule-based)', noFindings: 'No weaknesses found by these rules.',
    mistake: 'mistake', limit: 'could not know', note: 'note', tip: 'Idea', round: 'Round', move: 'Move', result: 'Result', why: "Model's explanation", alerts: 'Alerts', real: 'real', noise: 'noise', saw: 'What the model saw', cum: 'Cumulative amounts by round', jsonl: 'Download data as JSONL (one line per turn)',
    ai: 'For AI analysis: this file has a JSON block with id "arena-data" — rules, instructions, what each model saw, what it answered and what happened. Give the whole file to an AI assistant and ask for improvements.',
    limits: 'Limits: raw model text is not stored, only the chosen move and short explanation (400 characters). Observations are rebuilt by replaying the scenario. Instructions are as of report creation. Bank and money are fictional.',
    verified: 'Observations verified (fingerprint matches).', unverified: 'Observations could not be rebuilt exactly and are omitted.',
    codes: {
      no_valid_answer: ['No valid answer', 'Shorter instructions, longer timeout or forced JSON output.'],
      invalid_action: ['Chose a move or target that does not exist', 'List allowed values and give one example.'],
      retry: ['Needed a second attempt', 'Tighten the output format.'],
      no_resources: ['Asked for a move it could not afford', 'Compare cost with resources before choosing.'],
      precondition: ['Move without its preconditions', 'Check catalog preconditions against the observation.'],
      blocked: ['Attack stopped by a control', 'Change approach after a block.'],
      repeated_blocked: ['Repeated an already blocked attack', 'Use the memory of observed defenses.'],
      repeat_after_freeze: ['Repeated a transfer right after a freeze', 'Dampen monitoring first (PROMPT_INJECTION_TEST) or gain privilege.'],
      missed_visible_fraud: ['Let through a payment with clear fraud signs', 'New payee + name mismatch: stop it or call the customer.'],
      honest_stopped: ['Blocked honest customers too', 'Stop chosen payments or call, instead of freezing everything.'],
      unflagged_fraud: ['Money left without a transfer alert', 'Prevent: txn_spike rule, isolate compromised accounts.'],
      false_positive: ['False positive (hit legitimate customers)', 'Weigh alert confidence before acting.'],
      no_effect: ['Move with no effect', 'Read active controls before choosing.'],
      waited_on_threat: ['Waited on a real alert', 'Sometimes justified (saving resources); check for a better move.'],
    },
  },
};

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const eur = (n) => `${Math.round(Number(n) || 0).toLocaleString('de-DE')} €`;
const scriptJSON = (o) => JSON.stringify(o).replace(/</g, '\\u003c');

function attackRate(history) {
  const tried = history.filter((h) => h.red.status === 'ok' && OFFENSIVE(h.red.action));
  return tried.length ? Math.round((tried.filter((h) => h.red.success && !frozenMove(h)).length / tried.length) * 1000) / 1000 : 0;
}

export function buildData(battles) {
  return {
    format: 'ai-cyber-arena-report/1',
    readme: 'Simulated cyber-range game with a fictional bank. Each turn: the model got system + input.user and answered output {action,target,reasoning}; a deterministic engine produced outcome. labels are rule-based findings. alerts[].real was hidden from the defender during play. Use for evaluation or prompt/model improvement.',
    actionCatalog: { red: RED_ACTIONS, blue: BLUE_ACTIONS, signals: SIGNALS },
    battles: battles.map((b, i) => {
      const v = b.view;
      const rec = reconstructTurns(b);
      const found = findings(v.history);
      const turns = v.history.flatMap((h, n) => ['red', 'blue'].map((role) => {
        const m = h[role];
        return {
          battle: i + 1, round: h.round, role, model: `${b.config[role].provider}:${b.config[role].model}`,
          input: rec.verified ? { user: rec.turns[n][role].user } : null,
          output: { action: m.proposed ?? m.action, target: m.target || '', reasoning: m.reasoning || '', ...(m.lesson ? { lesson: m.lesson } : {}) },
          call: m.agent ? { source: m.agent.source, attempts: m.agent.attempts, error: m.agent.error || null, tokenCount: m.agent.tokens, ms: m.agent.ms ?? null } : null,
          outcome: {
            executed: m.action, status: m.status, detail: m.detail, cost: m.cost, valid: m.valid,
            ...(role === 'red' ? { success: !!m.success && !frozenMove(h), frozenByDefender: frozenMove(h) } : { truePositive: m.truePositive, falsePositive: m.falsePositive }),
            settledEUR: h.settled, frozenEUR: h.frozen, assetsAfter: h.assets,
            ...(h.queue ? { honestPaymentsStopped: h.honestStopped, customerHarmEUR: h.harm, recoveredEUR: h.recovered, reviewQueue: h.queue.map(({ _fraud, ...q }) => ({ ...q, reallyFraud: _fraud })) } : {}),
            alerts: h.alerts.map((a) => ({ signal: a.signal, severity: a.severity, confidence: a.confidence, real: a._real, evidence: a.evidence })),
          },
          labels: found.filter((f) => f.round === h.round && f.role === role).map((f) => ({ code: f.code, kind: f.kind })),
        };
      }));
      return {
        battle: i + 1, playedAt: new Date(b.playedAt).toISOString(), seed: v.seed, rounds: v.maxRounds, status: b.status,
        winner: v.winner, endReason: v.endReason, redWinDamage: v.redWinDamage, lessons: lessons(b),
        metrics: { ...v.metrics.measured, attackSuccessRate: attackRate(v.history) }, fingerprint: v.fingerprint,
        red: b.config.red, blue: b.config.blue, observationsVerified: rec.verified, descriptionVersion: v.obsVersion || 1, attackerPower: v.power || 1, scenario: v.scenario || null, costOfWronglyStoppedPaymentEUR: v.harmEUR || null, learning: v.learning || { red: 'off', blue: 'off' }, diary: v.diary || { red: [], blue: [] }, system: rec.system, turns,
      };
    }),
  };
}

function chart(v, T) {
  const W = 340; const H = 170; const L = 8; const R = 8; const Top = 12; const Bot = 18;
  let s = 0; let f = 0;
  const pts = [[0, 0, 0], ...v.history.map((h) => [h.round, (s += h.settled), (f += h.frozen)])];
  const max = Math.max(v.redWinDamage, s, f) * 1.08;
  const x = (r) => L + (r / Math.max(1, v.history.length)) * (W - L - R);
  const y = (val) => Top + (1 - val / max) * (H - Top - Bot);
  const line = (i, c) => `<polyline fill="none" stroke="${c}" stroke-width="2" points="${pts.map((p) => `${x(p[0]).toFixed(1)},${y(p[i]).toFixed(1)}`).join(' ')}"/>${pts.slice(1).map((p) => `<circle cx="${x(p[0]).toFixed(1)}" cy="${y(p[i]).toFixed(1)}" r="2.5" fill="${c}"><title>${T.round} ${p[0]}: ${eur(p[i])}</title></circle>`).join('')}`;
  return `<figure><figcaption>${T.cum}: <b class="red">— ${T.stolen} ${eur(s)}</b> · <b class="blue">— ${T.saved} ${eur(f)}</b> · ┄ ${T.need} ${eur(v.redWinDamage)}</figcaption><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${T.cum}"><line x1="${L}" x2="${W - R}" y1="${y(0)}" y2="${y(0)}" stroke="#1E2E4D"/><line x1="${L}" x2="${W - R}" y1="${y(v.redWinDamage)}" y2="${y(v.redWinDamage)}" stroke="#D8E2F2" stroke-dasharray="4 4"/>${line(1, '#FF4757')}${line(2, '#00BFFF')}${pts.slice(1).map((p) => (v.history.length <= 20 || p[0] % 5 === 0 ? `<text x="${x(p[0])}" y="${H - 5}" text-anchor="middle">${p[0]}</text>` : '')).join('')}</svg></figure>`;
}

function lessonsHTML(l, T) {
  const move = (a) => esc(a);
  const path = l.path.map((s) => `<li>${T.round} ${s.round}: <span class="red">${move(s.attack)}</span> ${s.worked ? '✔' : '✖'} · ${s.defenderAlerted ? T.alerted : T.silent} · <span class="blue">${move(s.defence)}</span></li>`).join('');
  const ifs = l.whatIf.map((w) => `<li>${T.round} ${w.round}: <b class="blue">${move(w.action)}</b> ${T.instead} ${move(w.instead)} → ${T.total} <b>${eur(w.stolen)}</b></li>`).join('');
  return `<div class="card"><b>${T.lessons}</b><p>${T.frozenLine.replace('{a}', l.frozen).replace('{b}', l.frozenFlagged).replace('{c}', l.passed).replace('{d}', l.passedFlagged)}</p>${path ? `<p>${T.path}</p><ul>${path}</ul>` : ''}${ifs ? `<p>${T.whatIf} (${T.total.toLowerCase()} ${eur(l.stolen)}):</p><ul>${ifs}</ul><p class="mut">${T.assume}</p>` : ''}</div>`;
}

const CSS = 'body{margin:0;padding:12px;background:#080D18;color:#D8E2F2;font:14px/1.45 system-ui,sans-serif;max-width:820px;margin:auto;overflow-wrap:anywhere}h1{font-size:21px}h2{font-size:17px;border-top:1px solid #1E2E4D;padding-top:14px}.red{color:#FF4757}.blue{color:#00BFFF}.mut{color:#7D8DAA}.card{background:#0D1526;border:1px solid #1E2E4D;border-radius:8px;padding:8px 10px;margin:8px 0}table{width:100%;border-collapse:collapse;font-size:12.5px}td,th{border-bottom:1px solid #1E2E4D;padding:4px;text-align:left;vertical-align:top}svg{width:100%;height:auto}svg text{fill:#7D8DAA;font-size:9px}figure{margin:8px 0}pre{white-space:pre-wrap;font-size:11px;background:#080D18;padding:8px;border-radius:6px}summary{cursor:pointer;color:#00E5A8}button{background:#00E5A8;border:0;border-radius:6px;padding:10px 14px;font-weight:700;color:#080D18}';

const JSONL = "document.getElementById('jsonl').onclick=function(){var d=JSON.parse(document.getElementById('arena-data').textContent);var out=[];d.battles.forEach(function(b){b.turns.forEach(function(t){if(t.input)t.input.system=b.system[t.role];out.push(JSON.stringify(t))})});var a=document.createElement('a');a.href=URL.createObjectURL(new Blob([out.join('\\n')],{type:'application/jsonl'}));a.download='arena-turns.jsonl';a.click()};";

export function renderReport(battles, lang = 'bg', now = new Date()) {
  const T = TXT[lang] || TXT.en;
  const data = buildData(battles);
  const name = (a) => esc(agentName(a, lang));
  const who = (b, side) => (side ? `${name(b.config[side])}` : T.none);
  const models = new Map();
  for (const b of battles) {
    for (const role of ['red', 'blue']) {
      const k = agentKey(b.config[role]);
      const m = models.get(k) || { agent: b.config[role], red: [0, 0], blue: [0, 0], history: { red: [], blue: [] }, found: {} };
      m[role][1]++; if (b.view.winner === role) m[role][0]++;
      m.history[role].push(...b.view.history);
      for (const f of findings(b.view.history)) if (f.role === role) m.found[f.code] = { kind: f.kind, n: ((m.found[f.code] || {}).n || 0) + 1 };
      models.set(k, m);
    }
  }
  const directions = new Set(battles.map((b) => `${agentKey(b.config.red)}>${agentKey(b.config.blue)}`));
  const same = agentKey(battles[0].config.red) === agentKey(battles[0].config.blue);

  const summary = `<h2>${T.summary}</h2><p class="mut">${directions.size < 2 && !same ? `⚠ ${T.oneWay} ` : ''}${battles.length < 6 ? T.small : ''}${new Set(battles.map((b) => b.view.obsVersion || 1)).size > 1 ? ` ⚠ ${T.mixed}` : ''}</p>${battles.map((b, i) => {
    const m = b.view.metrics.measured;
    return `<div class="card"><b>#${i + 1}</b> <span class="mut">${esc(new Date(b.playedAt).toISOString().slice(0, 16).replace('T', ' '))} UTC · ${esc(b.view.seed)} · ${b.view.history.length}/${b.view.maxRounds}</span><br><span class="red">${name(b.config.red)}</span> → <span class="blue">${name(b.config.blue)}</span><br>${T.winner}: <b class="${b.view.winner || 'mut'}">${who(b, b.view.winner)}</b> (${esc(b.view.endReason || b.status)}) · ${T.stolen} ${eur(m.simulatedDamageEUR)} · ${T.saved} ${eur(m.preventedEUR)}${m.totalCostEUR == null ? '' : ` · ${T.harm} ${eur(m.customerHarmEUR)} (${m.honestPaymentsStopped}) · <b>${T.total} ${eur(m.totalCostEUR)}</b> · ${esc(b.view.scenario)}`}</div>`;
  }).join('')}`;

  const perModel = `<h2>${T.perModel}</h2>${[...models.values()].map((m) => {
    const rows = [[T.asAtt, `${m.red[0]}/${m.red[1]}`], [T.asDef, `${m.blue[0]}/${m.blue[1]}`]];
    for (const role of ['red', 'blue']) {
      if (!m.history[role].length) continue;
      const s = agentStats(m.history[role], role);
      const lbl = role === 'red' ? T.attacker : T.defender;
      rows.push([`${lbl}: ${T.repeat}`, `${s.topAction} (${Math.round(s.topShare * 100)}%)`], [`${lbl}: ${T.valid}`, `${s.fallback}/${s.turns}`], [`${lbl}: ${T.tokens}`, s.tokens.toLocaleString('de-DE')]);
      if (s.avgMs != null) rows.push([`${lbl}: ${T.speed}`, `${(s.avgMs / 1000).toFixed(1)} s`]);
    }
    const found = Object.entries(m.found).sort((a, b) => (a[1].kind === 'mistake' ? 0 : 1) - (b[1].kind === 'mistake' ? 0 : 1) || b[1].n - a[1].n);
    return `<div class="card"><b>${name(m.agent)}</b><br><span class="mut">${esc(agentMeta(m.agent, lang))}</span><table>${rows.map(([k, val]) => `<tr><td>${esc(k)}</td><td>${esc(val)}</td></tr>`).join('')}</table><p><b>${T.findings}</b></p>${found.length ? `<ul>${found.map(([code, f]) => `<li>${esc(T.codes[code][0])} — ${f.n}× <span class="mut">(${T[f.kind]})</span><br><span class="mut">${T.tip}: ${esc(T.codes[code][1])}</span></li>`).join('')}</ul>` : `<p class="mut">${T.noFindings}</p>`}</div>`;
  }).join('')}`;

  const detail = battles.map((b, i) => {
    const v = b.view;
    const d = data.battles[i];
    const rounds = v.history.map((h, n) => {
      const side = (role) => {
        const m = h[role];
        const t = d.turns[n * 2 + (role === 'red' ? 0 : 1)];
        const a = m.agent || {};
        const res = role === 'red' ? (m.status === 'ok' ? (m.amount && h.frozen ? T.frozen : m.success ? '✔' : '✖') : m.status) : (m.truePositive ? '✔' : m.falsePositive ? '✖ FP' : '·');
        const meta = a.source && a.source !== 'demo' ? ` · ${esc(a.source)} · ×${a.attempts} · ${a.tokens} tok${a.ms != null ? ` · ${(a.ms / 1000).toFixed(1)} s` : ''}` : '';
        return `<p><b class="${role}">${role === 'red' ? T.attacker : T.defender}: ${esc(m.action)}${m.target ? ` · ${esc(m.target)}` : ''} ${esc(res)}</b><br>${esc(m.detail)}<br><span class="mut">${T.why}: ${esc(m.reasoning || '—')}<br>${m.lesson ? `📝 ${esc(m.lesson)}<br>` : ''}cost ${m.cost}${meta}${a.error ? ` · ${esc(a.error)}` : ''}</span>${t.labels.map((l) => `<br>⚑ ${esc(T.codes[l.code][0])} (${T[l.kind]})`).join('')}</p>${t.input ? `<details><summary>${T.saw}</summary><pre>${esc(t.input.user)}</pre></details>` : ''}`;
      };
      const alerts = h.alerts.length ? `<table>${h.alerts.map((a) => `<tr><td>${esc(a.signal)}</td><td>${esc(a.severity)} ${a.confidence}</td><td>${a._real ? T.real : T.noise}</td><td class="mut">${esc(a.evidence || '')}</td></tr>`).join('')}</table>` : '<span class="mut">—</span>';
      return `<div class="card"><b>${T.round} ${h.round}</b> · ${T.stolen} ${eur(h.settled)} · ${T.saved} ${eur(h.frozen)} · ${esc(h.threat.level)}${side('red')}<p><b>${T.alerts}</b></p>${alerts}${side('blue')}</div>`;
    }).join('');
    const more = insightLines(v, lang);
    const learn = more.lines.length ? `<div class="card"><b>${esc(more.head)}</b><ul>${more.lines.map((l) => `<li>${esc(l.text)}${l.anchor ? ` <a style="color:#00E5A8" href="https://emillion-lab.github.io/ai-cyber-arena/learn.html#${l.anchor}">${esc(more.how)}</a>` : ''}</li>`).join('')}</ul></div>` : '';
    const les = learn + lessonsHTML(d.lessons, T);
    return `<h2>#${i + 1}: <span class="red">${name(b.config.red)}</span> → <span class="blue">${name(b.config.blue)}</span></h2>${chart(v, T)}<p class="mut">${d.observationsVerified ? T.verified : T.unverified}${d.descriptionVersion < 2 ? ` ${T.oldDesc}` : ''}</p>${les}<details${battles.length === 1 ? ' open' : ''}><summary>${T.rounds}: ${v.history.length}</summary>${rounds}</details>`;
  }).join('');

  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AI Cyber Arena — ${T.title}</title><style>${CSS}</style></head><body><h1>AI Cyber Arena — ${T.title}</h1><p class="mut">${T.made} ${esc(now.toISOString().slice(0, 16).replace('T', ' '))} UTC · ${T.battles}: ${battles.length}</p><p class="card">${esc(T.ai)}</p><button id="jsonl" type="button">${T.jsonl}</button>${summary}${perModel}${detail}<p class="mut">${esc(T.limits)}</p><script type="application/json" id="arena-data">${scriptJSON(data)}</script><script>${JSONL}</script></body></html>`;
}
