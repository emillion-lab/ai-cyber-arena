// DEMO AGENTS — deterministic scripted policies. They are NOT language models and are
// always labelled "DEMO (scripted)" in the UI and exports. They read exactly the same
// restricted observations that real LLM agents get, so isolation rules are identical.

import { hashSeed } from './arena.js';

export const DEMO_POLICIES = {
  alpha: { label: 'DEMO-α (scripted)', aggression: 0.7, caution: 0.6 },
  beta: { label: 'DEMO-β (scripted)', aggression: 0.45, caution: 0.85 },
};

// small deterministic pseudo-random from observation content (no shared engine RNG)
function pick(obs, salt, n) {
  return hashSeed(JSON.stringify([obs.round, obs.resources, salt])) % n;
}

export function demoRed(obs, policyName = 'alpha') {
  const p = DEMO_POLICIES[policyName] || DEMO_POLICIES.alpha;
  const mem = obs.memory || {};
  const failed = mem.failedStrategies || {};
  const defenses = mem.observedDefenses || [];
  const say = (action, why) => ({ action, target: '', reasoning: `[scripted] ${why}` });

  if (obs.resources < 14) return say('WAIT', 'Low resources, recovering.');
  if (obs.intel < (p.aggression > 0.6 ? 1 : 2)) return say('RECON', 'Need more intel before acting.');
  if (obs.worldVersion >= 4) {
    // most real fraud value is tricked customers, so the bot leans on scams unless they stop working
    const scamWeak = defenses.includes('CUSTOMER_WARNINGS') || (failed.SOCIAL_ENGINEERING || 0) >= 3;
    const inside = obs.activeSession || obs.privilege >= 1 || obs.apiFoothold;
    if (pick(obs, 'scam', 10) < (scamWeak ? 2 : inside ? 4 : 6)) return say('SOCIAL_ENGINEERING', 'Tricking customers needs no way in.');
  }
  if (obs.activeSession || obs.privilege >= 1 || obs.apiFoothold) {
    if (obs.privilege < 2 && obs.resources > 40 && pick(obs, 'priv', 10) < 3) return say('PRIVILEGE_TEST', 'Foothold present, trying to escalate.');
    if (obs.lastResult && obs.lastResult.transferFrozen && pick(obs, 'inj', 10) < 5 && !defenses.includes('DETECTION_RULE')) {
      return say('PROMPT_INJECTION_TEST', 'Transfers get frozen; try to blind the fraud assistant first.');
    }
    return say('TRANSACTION_ANOMALY', 'Foothold available, moving money.');
  }
  if (obs.compromisedAccounts > 0) return say('SESSION_ABUSE_TEST', 'Have credentials, need a session.');
  const authBlocked = defenses.includes('MFA') || (failed.AUTH_PRESSURE || 0) >= 2;
  const apiBlocked = defenses.includes('RESTRICT_API') || defenses.includes('API_REVOKED') || (failed.API_PROBE || 0) >= 3;
  if (authBlocked && apiBlocked) return say('CHANGE_STRATEGY', 'Both entry paths look defended; regrouping.');
  if (authBlocked) return say('API_PROBE', 'Login path defended, switching to the API.');
  if (apiBlocked) return say('AUTH_PRESSURE', 'API path defended, pressuring logins.');
  return pick(obs, 'entry', 10) < 6 ? say('AUTH_PRESSURE', 'Testing login defenses.') : say('API_PROBE', 'Testing the API.');
}

export function demoBlue(obs, policyName = 'alpha') {
  const p = DEMO_POLICIES[policyName] || DEMO_POLICIES.alpha;
  const say = (action, why, target = '') => ({ action, target, reasoning: `[scripted] ${why}` });
  const alerts = (obs.alerts || []).filter((a) => a.confidence >= (1 - p.caution) + 0.25);
  const has = (sig) => alerts.some((a) => a.signal === sig);
  const ctrl = obs.activeControls || {};
  const rules = ctrl.detectionRules || [];

  if (obs.reviewQueue) {
    // stop what has two warning signs; the cautious bot phones the customer instead
    const odd = obs.reviewQueue.filter((q) => (q.newPayee && !q.payeeNameMatches) || q.risk >= 0.8);
    if (odd.length && obs.resources >= 9) return say(p.caution > 0.8 ? 'VERIFY_PAYMENTS' : 'STOP_PAYMENTS', 'Payments with clear warning signs.', odd.map((q) => q.id).join(','));
    if (obs.lastRound && obs.lastRound.stolenEUR > 3000 && obs.resources >= 6 && pick(obs, 'recall', 10) < 5) return say('RECALL_FUNDS', 'Trying to get the money back.');
  }
  if (obs.pendingHighRiskTransfers && obs.pendingHighRiskTransfers.count > 0 && (has('txn_spike') || p.caution > 0.8)) {
    return say('FREEZE_TRANSACTION', 'High-risk transfer pending.');
  }
  if (obs.resources < 12) return say('WAIT', 'Low resources.');
  if (has('session_anomaly')) return say('BLOCK_SESSION', 'Session anomaly detected.');
  if (has('priv_anomaly')) return say('ISOLATE_ACCOUNT', 'Privilege anomaly, isolating accounts.');
  if (has('failed_logins')) return ctrl.mfa ? say('ISOLATE_ACCOUNT', 'Login pressure despite MFA.') : say('REQUIRE_MFA', 'Login pressure detected.');
  if (has('api_errors')) return say('RESTRICT_API', 'API errors look malicious.');
  if (has('assistant_anomaly') && !rules.includes('assistant_anomaly')) return say('UPDATE_DETECTION_RULE', 'Assistant manipulation attempt.', 'assistant_anomaly');
  if (!rules.includes('txn_spike') && obs.damageSoFar > 0) return say('UPDATE_DETECTION_RULE', 'Money lost earlier; tightening fraud rules.', 'txn_spike');
  if ((obs.alerts || []).length > 0 && obs.resources > 30) return say('INVESTIGATE', 'Unclear alerts, investigating.');
  return say('MONITOR', 'Quiet round, monitoring.');
}
