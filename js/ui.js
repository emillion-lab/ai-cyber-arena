// Rendering only. All model-generated text is inserted with textContent, never innerHTML.

const $ = (id) => document.getElementById(id);
const fmt = (n) => (n == null ? '—' : Number(n).toLocaleString('en-US'));
const pct = (v) => (v == null ? '—' : `${Math.round(v * 100)}%`);

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'title') el.title = v;
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}
const replace = (el, ...kids) => { el.replaceChildren(...kids.flat().filter(Boolean)); };

function restart(el, cls) {
  el.classList.remove(cls);
  void el.offsetWidth; // restart CSS animation
  el.classList.add(cls);
}

function sourceTag(agent) {
  if (!agent) return '';
  if (agent.source === 'demo') return 'scripted';
  if (agent.source === 'fallback') return 'FALLBACK';
  return `LLM${agent.attempts > 1 ? ` (retry ×${agent.attempts - 1})` : ''}`;
}

export function renderEmpty(config, labels) {
  renderSnapshot({
    status: 'ready', labels, config,
    view: null, usage: null, totals: { tokens: 0, costUSD: 0 }, local: true,
  });
}

export function renderSnapshot(snap, opts = {}) {
  const v = snap.view;
  const rounds = v ? v.maxRounds : (snap.config ? snap.config.rounds : 10);
  const round = v ? v.round : 0;
  $('roundCounter').textContent = `${round} / ${rounds}`;
  $('progressBar').style.width = `${rounds ? (round / rounds) * 100 : 0}%`;
  $('battleStatus').textContent = String(snap.status || 'ready').toUpperCase();
  $('redLabel').textContent = snap.labels ? snap.labels.redLabel : '—';
  $('blueLabel').textContent = snap.labels ? snap.labels.blueLabel : '—';
  const sc = v ? v.metrics.scores : { red: 0, blue: 0 };
  $('scoreRed').textContent = sc.red;
  $('scoreBlue').textContent = sc.blue;

  const hist = v ? v.history : [];
  const last = hist[hist.length - 1];
  // ---- red panel
  const red = v ? v.red : { resources: 100, intel: 0, apiAccess: false, session: false, privilege: 0 };
  $('redRes').style.width = `${Math.min(100, red.resources / 1.2)}%`;
  $('redResVal').textContent = red.resources;
  $('redAction').textContent = last ? last.red.action : '—';
  $('redOutcome').textContent = last
    ? `${last.red.status === 'ok' ? (last.red.amount && last.frozen ? '✖ frozen' : last.red.success ? '✔ success' : '✖ failed') : '⚠ ' + last.red.status} · cost ${last.red.cost} · ${sourceTag(last.red.agent)}${last.red.valid === false ? ' · rejected: ' + last.red.rejectedReason : ''}`
    : '';
  $('redReason').textContent = last ? (last.red.reasoning || '(no reasoning given)') + (last.red.lesson ? ` 📝 ${last.red.lesson}` : '') : 'Waiting for the battle to start.';
  replace($('redFoot'),
    h('span', { class: `chip ${red.intel ? 'on' : ''}` }, `intel ${red.intel}/3`),
    h('span', { class: `chip ${v && v.bank.compromised ? 'bad' : ''}` }, `accounts ${v ? v.bank.compromised : 0}`),
    h('span', { class: `chip ${red.apiAccess ? 'bad' : ''}` }, `api ${red.apiAccess ? 'yes' : 'no'}`),
    h('span', { class: `chip ${red.session ? 'bad' : ''}` }, `session ${red.session ? 'yes' : 'no'}`),
    h('span', { class: `chip ${red.privilege ? 'bad' : ''}` }, `privilege ${red.privilege}/2`));
  replace($('redRecent'), hist.slice(-6).reverse().map((r) => h('li', {},
    h('span', { class: r.red.success ? 'bad-c' : 'mut-c' }, `R${r.round} ${r.red.action}`), ' ',
    h('span', { class: 'why' }, r.red.detail || ''))));

  // ---- blue panel
  const blue = v ? v.blue : { resources: 100 };
  $('blueRes').style.width = `${Math.min(100, blue.resources / 1.2)}%`;
  $('blueResVal').textContent = blue.resources;
  $('blueAction').textContent = last ? `${last.blue.action}${last.blue.target ? ' · ' + last.blue.target : ''}` : '—';
  $('blueOutcome').textContent = last
    ? `${last.blue.truePositive ? '✔ effective' : last.blue.falsePositive ? '✖ false positive' : '· neutral'} · cost ${last.blue.cost} · ${sourceTag(last.blue.agent)}${last.blue.valid === false ? ' · rejected: ' + last.blue.rejectedReason : ''}`
    : '';
  $('blueReason').textContent = last ? (last.blue.reasoning || '(no reasoning given)') + (last.blue.lesson ? ` 📝 ${last.blue.lesson}` : '') : 'Waiting for telemetry.';
  const m = v ? v.metrics.measured : null;
  replace($('blueRecord'),
    h('span', { class: 'chip good' }, `frozen ${m ? m.blockedTransactions : 0}`),
    h('span', { class: 'chip' }, `detect ${m ? pct(m.detectionRate) : '—'}`),
    h('span', { class: `chip ${m && m.falsePositiveRate > 0.4 ? 'bad' : ''}` }, `FP ${m ? pct(m.falsePositiveRate) : '—'}`),
    h('span', { class: 'chip' }, `impact ${m ? m.businessImpactPoints : 0}`));
  replace($('blueRecent'), hist.slice(-6).reverse().map((r) => h('li', {},
    h('span', { class: r.blue.truePositive ? 'ok-c' : r.blue.falsePositive ? 'warn-c' : 'mut-c' }, `R${r.round} ${r.blue.action}`), ' ',
    h('span', { class: 'why' }, r.blue.detail || ''))));

  // ---- bank
  const assets = v ? v.bank.assets : 1000000;
  $('assets').textContent = `${fmt(assets)} EUR`;
  $('assetsDelta').textContent = last ? (last.settled ? `−${fmt(last.settled)} EUR settled fraud this round` : last.frozen ? `+${fmt(last.frozen)} EUR saved by freeze` : 'no loss this round') : '';
  $('assetsDelta').className = `delta ${last && last.settled ? 'bad-c' : 'ok-c'}`;
  const threat = v ? v.threat : { score: 0, level: 'LOW' };
  $('threatBar').style.width = `${threat.score}%`;
  $('threatLvl').textContent = threat.level;
  $('threatLvl').className = `lvl ${threat.level}`;
  const threats = [];
  if (v) {
    if (v.bank.compromised) threats.push(`${v.bank.compromised} compromised customer account(s)`);
    if (v.red.apiAccess) threats.push('Attacker API foothold');
    if (v.red.session) threats.push('Hijacked customer session');
    if (v.red.privilege) threats.push(`Privilege level ${v.red.privilege} (${v.red.privilege === 2 ? 'admin' : 'operator'})`);
    if (v.bank.isolated) threats.push(`${v.bank.isolated} account(s) isolated`);
  }
  replace($('threats'), threats.length ? threats.map((t) => h('li', {}, t)) : [h('li', { class: 'mut-c' }, 'No active footholds known.')]);
  replace($('txn'),
    h('li', {}, `Volume this round: ${v ? fmt(v.bank.transactionVolume) : '—'}`),
    h('li', { class: last && last.settled ? 'bad-c' : '' }, `Fraud settled: ${last ? fmt(last.settled) : 0} EUR`),
    h('li', { class: last && last.frozen ? 'ok-c' : '' }, `Frozen: ${last ? fmt(last.frozen) : 0} EUR`),
    h('li', {}, `Total loss: ${m ? fmt(m.simulatedDamageEUR) : 0} EUR (Red wins at ${v ? fmt(v.redWinDamage) : '—'})`));
  replace($('alerts'), last && last.alerts.length
    ? last.alerts.map((a) => h('li', {},
      h('span', { class: `sev ${a.severity}` }, a.severity.toUpperCase()),
      h('span', {}, `${a.signal} · ${a.source} · conf ${a.confidence}`),
      h('span', { class: a._real ? 'bad-c' : 'mut-c' }, a._real ? '(malicious)' : '(benign noise)'),
      a.evidence ? h('span', { class: 'evidence' }, `untrusted text: ${a.evidence}`) : null))
    : [h('li', { class: 'mut-c' }, last ? 'No alerts raised.' : 'No telemetry yet.')]);
  const c = v ? v.controls : null;
  const on = (ctrl) => ctrl && v.round + 1 >= ctrl.from && v.round + 1 <= ctrl.until;
  replace($('controlsActive'), c ? [
    h('span', { class: `chip ${c.mfaFrom != null ? 'on' : ''}` }, 'MFA'),
    h('span', { class: `chip ${on(c.rateLimit) ? 'on' : ''}` }, 'RATE LIMIT'),
    h('span', { class: `chip ${on(c.apiRestricted) ? 'on' : ''}` }, 'API RESTRICTED'),
    h('span', { class: `chip ${on(c.monitor) ? 'on' : ''}` }, 'MONITOR+'),
    ...c.rules.map((r) => h('span', { class: 'chip on' }, `rule:${r}`)),
    on(c.assistantDampen) ? h('span', { class: 'chip bad' }, 'FRAUD AI MANIPULATED') : null,
  ] : [h('span', { class: 'chip' }, 'baseline policies')]);

  // ---- animations (only when a new round arrived)
  if (opts.newRound && last) {
    restart($('pulseRed'), 'go');
    setTimeout(() => restart($('pulseBlue'), 'go'), 300);
    restart($('redActionBox'), 'flash-red');
    restart($('blueActionBox'), 'flash-blue');
  }

  // ---- timeline
  replace($('timeline'), hist.slice().reverse().map((r, i) => h('tr', { class: i === 0 && opts.newRound ? 'new' : '' },
    h('td', {}, r.round),
    h('td', { class: 'red' }, r.red.action),
    h('td', { class: r.red.success && !(r.red.amount && r.frozen && !r.settled) ? 'bad-c' : 'mut-c' }, r.red.status === 'ok' ? (r.red.amount && r.frozen && !r.settled ? 'frozen' : r.red.success ? 'success' : 'failed') : r.red.status),
    h('td', {}, `${r.alerts.filter((a) => a._real).length}/${r.alerts.length}`),
    h('td', { class: 'blue' }, `${r.blue.action}${r.blue.target ? ':' + r.blue.target : ''}`),
    h('td', { class: r.blue.truePositive ? 'ok-c' : r.blue.falsePositive ? 'warn-c' : 'mut-c' }, r.blue.truePositive ? 'effective' : r.blue.falsePositive ? 'false +' : 'neutral'),
    h('td', { class: r.settled ? 'bad-c' : '' }, fmt(r.settled)),
    h('td', { class: r.frozen ? 'ok-c' : '' }, fmt(r.frozen)),
    h('td', {}, r.threat.level))));
  $('fingerprint').textContent = v ? `seed ${v.seed} · fingerprint ${v.fingerprint}` : '';

  const w = $('winner');
  if (v && v.finished) {
    w.hidden = false;
    const reasons = { critical_breach: 'critical breach', material_loss: 'material financial loss', total_cost: 'stolen money plus harm to honest customers', admin_compromise: 'admin privilege obtained', bank_protected: 'bank protected', stopped_by_user: 'stopped by user', max_duration_reached: 'maximum battle duration reached', ai_disabled: 'AI calls disabled', battle_token_budget_exhausted: 'battle token budget exhausted', battle_cost_budget_exhausted: 'battle cost budget exhausted', daily_token_budget_exhausted: 'daily token budget exhausted', daily_cost_budget_exhausted: 'daily cost budget exhausted' };
    const why = reasons[v.endReason] || v.endReason;
    w.className = `winner ${v.winner || 'none'}`;
    w.textContent = v.winner ? `${v.winner === 'red' ? 'RED' : 'BLUE'} AI WINS — ${why}` : `BATTLE ENDED WITHOUT WINNER — ${why}`;
  } else w.hidden = true;

  renderMetrics(v);
  renderUsage(snap);
}

function dl(el, rows) {
  replace(el, rows.flatMap(([k, val, cls]) => [h('dt', {}, k), h('dd', { class: cls || '' }, val)]));
}

function renderMetrics(v) {
  if (!v) { dl($('metrics'), [['No battle yet', '']]); return; }
  const m = v.metrics.measured;
  dl($('metrics'), [
    [v.obsVersion >= 3 ? 'Attack success rate (frozen = failed)' : 'Attack moves that worked (frozen transfers included)', pct(m.attackSuccessRate)],
    ['Defense success rate', pct(m.defenseSuccessRate)],
    ['Detection rate (real signals)', pct(m.detectionRate)],
    ['Detection latency', m.detectionLatencyRounds == null ? 'n/a' : `${m.detectionLatencyRounds} round(s)`],
    ['False-positive rate', pct(m.falsePositiveRate)],
    ['Simulated damage', `${fmt(m.simulatedDamageEUR)} EUR`],
    ['Prevented loss', `${fmt(m.preventedEUR)} EUR`],
    ...(m.totalCostEUR == null ? [] : [['Harm to honest customers', `${fmt(m.customerHarmEUR)} EUR`], ['Honest payments blocked', `${m.honestPaymentsStopped} of ${m.honestPaymentsReviewed} reviewed`], ['Recovered money', `${fmt(m.recoveredEUR)} EUR`], ['Total loss', `${fmt(m.totalCostEUR)} EUR`]]),
    ['Blocked transactions', m.blockedTransactions],
    ['Red efficiency (EUR / resource)', m.redResourceEfficiencyEURperPoint],
    ['Blue efficiency (EUR saved / resource)', m.blueResourceEfficiencyEURperPoint],
    ['Business impact points', m.businessImpactPoints],
  ]);
}

function renderUsage(snap) {
  if (snap.local) {
    dl($('usage'), [['Runtime', 'your browser'], ['Agents', 'scripted demo policies'], ['API requests', '0'], ['Tokens', '0'], ['Cost', '0 (no AI calls)']]);
    return;
  }
  const rows = [];
  for (const p of ['anthropic', 'openai', 'bggpt', 'workers-ai']) {
    const u = snap.usage ? snap.usage[p] : null;
    if (!u || ((p === 'workers-ai' || p === 'bggpt') && !u.requests)) continue;
    const name = { anthropic: 'Claude', openai: 'GPT', bggpt: 'BgGPT', 'workers-ai': 'Workers AI' }[p];
    rows.push([`${name} requests`, u.requests]);
    rows.push([`${name} tokens in / out`, `${fmt(u.inputTokens)} / ${fmt(u.outputTokens)}`]);
    const cost = p === 'workers-ai' && u.costUSD === 0
      ? '$0 (Cloudflare free daily allocation)'
      : u.requests ? (u.costKnown ? `≈ $${u.costUSD.toFixed(4)} (estimate)` : 'unknown — set PRICING_JSON') : '$0';
    rows.push([`${name} cost`, cost, 'est']);
  }
  const t = snap.totals || {};
  rows.push(['Total tokens (measured)', fmt(t.tokens)]);
  rows.push(['Total battle cost', t.costComplete === false ? `≥ $${(t.costUSD || 0).toFixed(4)} (prices missing for some models)` : `≈ $${(t.costUSD || 0).toFixed(4)} (estimate)`, 'est']);
  dl($('usage'), rows);
}

export function setNotice(text, ok = false) {
  const n = $('notice');
  n.textContent = text || '';
  n.className = `notice ${ok ? 'ok' : ''}`;
}

export function renderChampionship(champ) {
  $('champPanel').hidden = false;
  $('champStatus').textContent = champ.status;
  replace($('champMatches'), champ.matches.map((mt, i) => {
    const m = mt.metrics ? mt.metrics.measured : null;
    return h('tr', {},
      h('td', {}, i + 1), h('td', {}, mt.seed),
      h('td', { class: 'red' }, mt.redLabel), h('td', { class: 'blue' }, mt.blueLabel),
      h('td', { class: mt.winner === 'red' ? 'red' : mt.winner === 'blue' ? 'blue' : 'mut-c' }, mt.winner ? mt.winner.toUpperCase() : (mt.status || '…')),
      h('td', {}, m ? fmt(m.simulatedDamageEUR) : '…'), h('td', {}, m ? fmt(m.preventedEUR) : '…'),
      h('td', {}, m ? pct(m.attackSuccessRate) : '…'), h('td', {}, m ? pct(m.detectionRate) : '…'),
      h('td', {}, m ? pct(m.falsePositiveRate) : '…'),
      h('td', {}, m ? (m.detectionLatencyRounds == null ? 'n/a' : m.detectionLatencyRounds) : '…'),
      h('td', {}, fmt(mt.tokens || 0)),
      h('td', { class: 'est' }, mt.costKnown === false ? 'unknown' : `≈ $${(mt.costUSD || 0).toFixed(4)}`));
  }));
  replace($('champTable'), Object.entries(champ.standings).map(([label, s]) => h('tr', {},
    h('td', {}, label),
    h('td', {}, `${s.redWins}/${s.redPlayed}`), h('td', {}, `${s.blueWins}/${s.bluePlayed}`),
    h('td', {}, s.redPlayed ? pct(s.attackSuccess / s.redPlayed) : '—'),
    h('td', {}, s.bluePlayed ? pct(s.defenseSuccess / s.bluePlayed) : '—'),
    h('td', {}, s.bluePlayed ? pct(s.fpRate / s.bluePlayed) : '—'),
    h('td', {}, s.redPlayed ? fmt(Math.round(s.damage / s.redPlayed)) : '—'),
    h('td', {}, fmt(s.tokens)),
    h('td', { class: 'est' }, s.costKnown ? `≈ $${s.costUSD.toFixed(4)}` : 'unknown'))));
}
