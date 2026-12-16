# Architecture

```
Browser (GitHub Pages)                         Cloudflare
┌───────────────────────────┐   HTTPS/JSON   ┌──────────────────────────────────────────┐
│ index.html + js/          │ ─────────────▶ │ Worker  (worker/src/router.js)           │
│  • Demo: LocalRunner      │                │  CORS · auth · rate limit · validation   │
│    shared/arena.js +      │                │        │                     │           │
│    shared/demo-agents.js  │                │        ▼                     ▼           │
│  • Real: RemoteRunner     │                │  BattleDO (one per battle)  GateDO       │
│    sends only commands    │                │   authoritative state       ("global")   │
│    (start/step/pause/...) │                │   Red/Blue controllers      rate limits  │
└───────────────────────────┘                │   Arena Engine (shared)     daily budget │
                                             │        │                    kill switch  │
                                             │        ├──▶ api.anthropic.com/v1/messages│
                                             │        └──▶ api.openai.com/v1/responses  │
                                             └──────────────────────────────────────────┘
```

## Components

**Arena Engine — `shared/arena.js`.** Pure, dependency-free JavaScript used unchanged by the
browser, Node tests and the Worker. It owns all state transitions: synthetic bank (100
customers summing to exactly 1,000,000 EUR, auth/transaction/API/session/privilege state,
policies, audit log, fraud controls), action catalogs with target, effect, cost, preconditions,
detection signals and consequences, telemetry generation with benign noise, defensive
effectiveness (true/false positives, business impact), memory, victory and metrics.
Randomness: mulberry32 seeded from the seed string; the PRNG state is part of the battle
state, so the battle is serialisable and replayable.

**Agents — `worker/src/agents.js`, `shared/demo-agents.js`.** An agent is a function from an
observation to a proposal `{action, target, reasoning}`. Observations are built by the engine:
`redObservation` (own footholds, resources, last result, own memory) and `blueObservation`
(telemetry without ground truth, visible bank state, controls, own memory). Red's reasoning
and memory never reach Blue and vice versa. LLM agents get a system prompt with the catalog
and must return one JSON object. The text is parsed with `JSON.parse` and validated against a
strict schema; an invalid reply triggers one corrective retry, then a `WAIT` fallback that is
recorded as `source: fallback`.

**Battle Durable Object — `worker/src/battle-core.js`.** One object per battle; it holds the
authoritative state in SQLite-backed Durable Object storage. A round is computed on a copy and
committed only when both agents have decided, so STOP or a timeout never leaves half a round.
STOP aborts in-flight provider requests through an `AbortController`.

**Gate Durable Object — `worker/src/gate-core.js`.** One global object: per-IP rate limit,
daily token/cost/battle counters, kill switch. Workers KV is deliberately not used, so the
arena cannot consume the account's daily KV write/list quota used by other projects.

**Frontend — `js/`.** `LocalRunner` runs demo battles entirely in the browser.
`RemoteRunner` talks to the Worker and only sends commands; it never submits outcomes. The
battle id and per-battle token are kept in `localStorage` so a refresh can restore a running
battle. The access code is held in memory only, and API keys never reach the browser.

## Timing rule
See README → "How a round works". Containment acts immediately; prevention applies from the
next round; pending transfers settle at the end of the round.

## Championship
For every scenario seed the page plays two matches with roles swapped, same rounds and same
seed. Standings aggregate per agent and role. Only matches with identical settings are
compared. Token attribution per agent uses per-round token counts; cost per agent is an
estimate split by token share.

## Metrics (measured by the engine)
Attack success rate, defense success rate (true-positive containment / all containment),
detection rate of real signals, detection latency (rounds from first offensive action to first
detected real alert), false-positive rate, simulated damage, prevented loss, blocked
transactions, resource efficiency (EUR per resource point), business impact.
Tokens are measured from provider usage metadata; cost is an estimate from configured prices.
