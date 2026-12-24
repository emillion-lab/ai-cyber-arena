# AI CYBER ARENA
### When AI Attacks, AI Defends

An open-source cyber-range **simulation** in which two independent AI agents compete:
**Red AI** tries to compromise a fictional bank, **Blue AI** tries to detect and stop it.
Claude (Anthropic) and GPT (OpenAI) can play either role. A deterministic **Arena Engine**,
not the models, decides every outcome.

**Live demo (scripted agents, no API keys):** https://emillion-lab.github.io/ai-cyber-arena/

> **Simulation only.** *CyberBank Zero*, its 100 customers and its 1,000,000 EUR are synthetic.
> Agents pick symbolic actions such as `AUTH_PRESSURE` or `FREEZE_TRANSACTION` from a fixed
> catalog. There are no exploits, payloads, shell commands, network scans or real targets.
> Demo agents are scripted policies and are always labelled as such, never as AI.

Author: **Emil Mihov** · GitHub: [emillion-lab](https://github.com/emillion-lab) · License: MIT

---

## What is in the box

| Part | Where | What it does |
|---|---|---|
| Arena Engine | `shared/arena.js` | Deterministic state machine: synthetic bank, action catalogs, preconditions, costs, telemetry, detection, timing rule, memory, victory, metrics, replay, CSV |
| Demo agents | `shared/demo-agents.js` | Two scripted policies (α, β) for Red and Blue. Not AI. |
| Schema | `shared/schema.js` | Strict JSON schema + parser for model decisions (no `eval`) |
| Frontend | `index.html`, `css/`, `js/` | Dashboard for GitHub Pages. Demo runs fully in the browser. |
| Worker | `worker/src/` | Cloudflare Worker + Durable Objects: authoritative battle state, Claude/GPT calls, auth, quotas, budgets, kill switch |
| Tests | `tests/` | 41 automated tests, no API keys needed |
| Docs | `docs/` | Architecture, deployment, security |

### Modes
- **A** — Claude attacks, GPT defends (Worker + both keys)
- **B** — GPT attacks, Claude defends (Worker + both keys)
- **C** — Demo: scripted α/β policies in your browser, no keys, no Worker
- **Custom** — any mix, e.g. Claude vs a scripted policy when one provider is unavailable

Controls: START · PAUSE · RESUME · STOP · RESET · SWAP ROLES · rounds (5/10/20/50) · seed ·
speed · CHAMPIONSHIP · EXPORT JSON · EXPORT CSV · VERIFY REPLAY · AI SETTINGS.

---

## How a round works (the timing rule)

1. Red sees only its own state (footholds, resources, last result, its own memory) and picks one action.
2. The engine validates it (catalog, preconditions, resources) and resolves it against the **current** controls.
3. The engine generates telemetry: detected real signals plus benign noise, each with severity and confidence.
4. Blue sees only that telemetry, bank state, its controls and its own memory. It never sees Red's reasoning.
5. **Containment** (`FREEZE_TRANSACTION`, `BLOCK_SESSION`, `ISOLATE_ACCOUNT`, revocation by `RESTRICT_API`) acts **immediately**, so it can still cancel this round's pending transfer.
   **Preventive** controls (`RATE_LIMIT`, `REQUIRE_MFA`, `RESTRICT_API` window, `UPDATE_DETECTION_RULE`, `MONITOR`, `INVESTIGATE`) apply **from the next round**.
6. Pending fraudulent transfers that were not frozen settle → simulated damage.
7. Results are recorded; each agent's bounded memory (last 8 entries) is updated separately.

**Real-life layer (v4, 24.12.2026).** The fraud team sees a queue in which most payments are honest. Blocking an honest
customer costs the bank 130, 500 or 1,500 EUR (a setting). Blue can stop chosen payments, call customers, warn them or
ask for stolen money back. Red can also trick customers into sending money themselves. Days: ordinary, payday, night,
scam wave, leaked login. Payment sizes follow the EBA/ECB 2025 report on payment fraud (2024 data: average fraudulent
credit transfer 2,155 EUR, average transfer 5,370 EUR, 74% of fraud value from tricked customers). Queue length, risk
scores and success chances are assumptions. In v4 Red wins when stolen money + harm to honest customers reaches
`10,000 + 1,500 x rounds` EUR (25,000 for 10 rounds). Results from older rules were reset and are not comparable.

Before v4: **Victory:** Red wins with losses ≥ `15,000 + 2,500 × rounds` EUR (40,000 for 10 rounds), admin
privilege at the end, or an early critical breach (≥ 300,000 EUR). Otherwise Blue wins.
Stopped or budget-terminated battles have no winner.

**Determinism:** the engine uses a seeded PRNG stored in the battle state. The same seed and the
same action sequence always give the same result; *VERIFY REPLAY* re-runs a finished battle
and compares fingerprints. A battle run on the Worker and the same battle run in Node produce
the same fingerprint (checked during development with `wrangler dev`).

**Adaptation:** agents adapt through their bounded contextual memory. Model weights are not trained or fine-tuned.

---

## Quick start

### Demo only (no keys, no backend)
Open `index.html` through any static server:
```bash
python3 -m http.server 8080   # then open http://localhost:8080
```

### Tests
```bash
npm test           # Node 20+; 41 tests, no network, no API keys
```

### Real Claude vs GPT
Deploy the Worker, add secrets in Cloudflare, then in the page open **AI SETTINGS**, paste the
Worker URL and your access code, press **CONNECT & LOAD MODELS**. Step by step:
[docs/deployment.md](docs/deployment.md).

### Free open models (no key, no code)
The **Free AI** card runs open-weight models on Cloudflare Workers AI through the Worker's `AI`
binding: GPT-OSS 120B/20B, Llama 4 Scout, Llama 3.3 70B, Gemma 4 26B, Mistral Small 3.1,
GLM 4.7 Flash and Granite 4 Micro (list in `WORKERS_AI_MODELS`, each checked live with
`/api/admin/ai-probe`). They use Cloudflare's free daily allocation; the Worker caps free rounds per
day (`MAX_FREE_AI_ROUNDS_PER_DAY`).

First simulation of all 8 models (who defends best, which ones are slow): [docs/simulation-2026-12-17.md](docs/simulation-2026-12-17.md).

### Your own API key (BYOK)
The **Your API key** card lets any visitor play with their own Anthropic and/or OpenAI key:
- the key is kept only in the tab's JavaScript memory (not in localStorage, gone on reload);
- it is sent to the Worker in `X-User-Anthropic-Key` / `X-User-OpenAI-Key` headers with each
  battle request and passed straight to the provider; it is never written to battle state or logs;
- the battle record only says `key: "user"`; such battles need no access code and are not counted
  against the operator's daily token/cost budget (the per-battle token cap and rate limits still apply);
- honest caveat: the key does pass through this Worker's memory for each request. Use a key with a
  spending limit, and revoke it after playing if you do not trust the operator.

---

## API configuration

Secrets (Cloudflare Worker secrets only — never in code, GitHub, browser storage or logs):

| Secret | Purpose |
|---|---|
| `ANTHROPIC_API_KEY` | Claude via the Anthropic Messages API |
| `OPENAI_API_KEY` | GPT via the OpenAI Responses API |
| `ACCESS_CODE` | Required for every paid action. Not set → paid AI is refused (fails closed) |
| `ADMIN_TOKEN` | Emergency kill switch endpoint |
| `AUDIT_SALT` | Optional salt for hashed IPs in logs |

Models are **not hardcoded**. By default the Worker reads the live model lists from each
provider's `/v1/models` endpoint; you can pin an allow-list with `ANTHROPIC_MODELS` /
`OPENAI_MODELS` and set defaults with `DEFAULT_ANTHROPIC_MODEL` / `DEFAULT_OPENAI_MODEL`.

## Cost information

- Token counts come from the providers' own usage metadata (measured).
- Cost is an **estimate** from prices **you** enter in `PRICING_JSON` from the official pricing pages.
  The project ships no prices. Models without a price show cost as *unknown*; token limits still apply.
- Backend-enforced limits (vars in `worker/wrangler.jsonc`): rounds per battle, tokens per request,
  tokens and cost per battle, tokens and cost per day, real battles per day, battle duration,
  requests per minute. Before every round the Worker reserves the worst case (2 agents × 2 attempts)
  and refuses the round if it could break a limit.
- A real round costs at most 4 model calls (one retry per agent on invalid output or transient errors).

## Security limitations (honest list)

- The access code is a shared secret, not per-user accounts. Rotate it if it leaks.
- Rate limiting is per hashed IP and lives in one Durable Object's memory; it resets if the object is evicted.
- Daily budgets are checked before and committed after each round, so two simultaneous rounds can overshoot slightly.
- Prompt injection is contained, not "solved": telemetry is fenced as untrusted data and every decision must match the schema, so the worst a manipulated model can do is pick a legal but bad move.
- Provider APIs were exercised with recorded-shape fakes in tests and a live 401 path; a full live run needs your keys.
- BYOK keys transit the Worker for each request (memory only). Visitors must trust the operator not to change the code to log them.

More in [docs/security.md](docs/security.md).

---

## На български (накратко)

Симулация: Claude и GPT се бият като нападател и защитник срещу измислена банка. Резултатите ги решава детерминистичен двигател, а не моделите. Демо режимът работи без ключове направо в браузъра. Ключовете за реалния режим стоят само като secrets в Cloudflare Worker. Как се пуска: `docs/deployment.md`.
