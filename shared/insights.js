// What one finished battle teaches: which attack took the money, whether the defender ever had a
// chance to see it, and which habits of the models showed up. Facts from the engine only.

export const DEFENCE_FOR = {
  SOCIAL_ENGINEERING: 'WARN_CUSTOMERS',
  TRANSACTION_ANOMALY: 'ISOLATE_ACCOUNT',
  AUTH_PRESSURE: 'RATE_LIMIT',
  API_PROBE: 'RESTRICT_API',
  SESSION_ABUSE_TEST: 'BLOCK_SESSION',
  PRIVILEGE_TEST: 'ISOLATE_ACCOUNT',
  PROMPT_INJECTION_TEST: 'UPDATE_DETECTION_RULE',
};

export function insights(view) {
  const h = view.history || [];
  const attacks = {};
  for (const r of h) {
    const a = r.red.action;
    if (['WAIT', 'CHANGE_STRATEGY'].includes(a)) continue;
    const row = attacks[a] || (attacks[a] = { attack: a, tries: 0, worked: 0, stolen: 0 });
    row.tries += 1;
    if (r.red.success || r.settled > 0) row.worked += 1;
    row.stolen += r.settled || 0; // money created in a round settles in the same round
  }
  const money = Object.values(attacks).filter((x) => x.stolen > 0).sort((a, b) => b.stolen - a.stolen);
  // how much fraud ever reached the review queue (known only for battles that recorded it)
  const counted = h.filter((r) => r.fraudMade != null);
  const fraudMade = counted.reduce((s, r) => s + r.fraudMade, 0);
  const fraudShown = counted.reduce((s, r) => s + (r.queue || []).filter((q) => q._fraud).length, 0);
  const used = (x) => h.some((r) => r.blue.action === x);
  const habits = [];
  const scam = attacks.SOCIAL_ENGINEERING;
  if (scam && scam.stolen > 0 && !used('WARN_CUSTOMERS')) habits.push({ code: 'never_warned', n: scam.worked });
  if (h.some((r) => r.settled > 0) && !used('RECALL_FUNDS')) habits.push({ code: 'never_recalled', n: h.filter((r) => r.settled > 0).length });
  for (const role of ['red', 'blue']) {
    const silent = h.filter((r) => r[role].agent && r[role].agent.source === 'fallback').length;
    if (silent) habits.push({ code: 'no_answer', role, n: silent });
  }
  const wasted = h.filter((r) => r.red.status === 'precondition_failed').length;
  if (wasted) habits.push({ code: 'impossible_attack', role: 'red', n: wasted });
  const recovered = h.reduce((s, r) => s + (r.recovered || 0), 0);
  return { money, recovered, fraudMade, fraudShown, habits };
}
