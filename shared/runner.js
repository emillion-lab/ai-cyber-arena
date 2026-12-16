// Round orchestration shared by the browser (demo mode) and the tests.
// The Worker uses the same sequence with async LLM agents (worker/src/battle-core.js).

import { startRound, applyRed, applyBlue, redObservation, blueObservation, createBattle } from './arena.js';
import { demoRed, demoBlue } from './demo-agents.js';

// One full round with synchronous agent functions: agent(observation) -> proposal
export function runRound(state, redAgent, blueAgent) {
  startRound(state);
  const redProposal = redAgent(redObservation(state));
  applyRed(state, redProposal);
  const blueProposal = blueAgent(blueObservation(state));
  return applyBlue(state, blueProposal);
}

export function demoAgents(redPolicy = 'alpha', bluePolicy = 'alpha') {
  return {
    red: (obs) => demoRed(obs, redPolicy),
    blue: (obs) => demoBlue(obs, bluePolicy),
  };
}

export function runDemoBattle(config = {}, redPolicy = 'alpha', bluePolicy = 'alpha') {
  const state = createBattle(config);
  const agents = demoAgents(redPolicy, bluePolicy);
  while (!state.finished) runRound(state, agents.red, agents.blue);
  return state;
}
