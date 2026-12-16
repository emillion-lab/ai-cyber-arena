// Cloudflare Worker entry point. Thin wrappers around platform-independent modules.
import { DurableObject } from 'cloudflare:workers';
import { handle } from './router.js';
import { BattleCore } from './battle-core.js';
import { GateCore } from './gate-core.js';

export class BattleDO extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.core = new BattleCore(ctx, env);
  }
  fetch(request) { return this.core.fetch(request); }
}

export class GateDO extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.core = new GateCore(ctx, env);
  }
  fetch(request) { return this.core.fetch(request); }
}

export default {
  fetch(request, env) {
    return handle(request, env);
  },
};
