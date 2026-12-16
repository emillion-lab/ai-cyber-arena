# Deployment

## 1. GitHub Pages (frontend + demo mode)
Repository → **Settings → Pages** → Source: *Deploy from a branch*, branch `main`, folder `/ (root)`.
The site appears at `https://emillion-lab.github.io/ai-cyber-arena/`. Demo mode works there
immediately, with no Worker and no keys.

## 2. Cloudflare Worker (real Claude / GPT)
Everything below fits the Workers **Free** plan: SQLite-backed Durable Objects are included
there, and no KV, D1 or paid feature is used. You pay only for model API usage.

### Option A — from GitHub Actions (no local tools)
1. Create a Cloudflare API token: *My Profile → API Tokens → Create Token → "Edit Cloudflare Workers"* template.
2. In this repository: **Settings → Secrets and variables → Actions** → add
   `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` (shown on the Workers overview page).
   Repository secrets are per repo, so a token set elsewhere does not apply here.
3. **Actions → deploy-worker → Run workflow.** It runs the tests, then deploys.
4. In the Cloudflare dashboard: **Workers & Pages → ai-cyber-arena → Settings → Variables and Secrets → Add → type Secret**:
   - `ACCESS_CODE`: a long random phrase you will type in the page
   - `ADMIN_TOKEN`: another long random string, used only for the kill switch
   - `ANTHROPIC_API_KEY` and/or `OPENAI_API_KEY`
   - optional `AUDIT_SALT`

   Secrets survive later deploys; plain `vars` are reset from `wrangler.jsonc` on every deploy.

### Option B — from a computer
```bash
cd worker
npm install
npx wrangler login
npx wrangler deploy
npx wrangler secret put ACCESS_CODE
npx wrangler secret put ADMIN_TOKEN
npx wrangler secret put ANTHROPIC_API_KEY
npx wrangler secret put OPENAI_API_KEY
```

Never paste API keys into chat, issues, commits or the web page.

### 3. Connect the page
Open the site → **AI SETTINGS** → Worker URL (e.g. `https://ai-cyber-arena.<your-subdomain>.workers.dev`)
→ access code → **CONNECT & LOAD MODELS**. Pick mode A or B and press START BATTLE.

If you host the page somewhere other than `emillion-lab.github.io`, add that origin to
`ALLOWED_ORIGINS` in `worker/wrangler.jsonc`.

## 4. Configuration (`worker/wrangler.jsonc` → `vars`)
| Var | Default | Meaning |
|---|---|---|
| `ALLOWED_ORIGINS` | Pages + localhost | CORS allow-list; other origins get 403 |
| `AI_DISABLED` | `false` | `true` = every paid call refused (emergency switch without redeploying code) |
| `MAX_ROUNDS` | 50 | hard cap |
| `MAX_TOKENS_PER_REQUEST` | 1500 | `max_tokens` / `max_output_tokens` per call |
| `MAX_TOKENS_PER_BATTLE` | 300000 | worst case reserved before each round |
| `MAX_TOKENS_PER_DAY` | 2000000 | whole Worker, UTC day |
| `MAX_COST_PER_BATTLE_USD` | 2 | needs `PRICING_JSON` for the model |
| `MAX_COST_PER_DAY_USD` | 10 | whole Worker |
| `MAX_REAL_BATTLES_PER_DAY` | 40 | |
| `MAX_BATTLE_MINUTES` | 45 | battles older than this are ended |
| `RATE_LIMIT_PER_MINUTE` | 60 | per hashed client IP |
| `REQUEST_TIMEOUT_MS` | 45000 | per provider call |
| `ANTHROPIC_MODELS` / `OPENAI_MODELS` | empty | optional allow-list; empty = live list from the provider |
| `DEFAULT_ANTHROPIC_MODEL` / `DEFAULT_OPENAI_MODEL` | empty | preselected model in the page |
| `PRICING_JSON` | `{}` | `{"model-id":{"input_per_mtok_usd":X,"output_per_mtok_usd":Y}}`, copied from the official pricing pages |

## 5. Emergency stop
- Fastest: `curl -X POST https://<worker>/api/admin/kill -H "X-Admin-Token: <ADMIN_TOKEN>" -H "content-type: application/json" -d '{"on":true}'` (`{"on":false}` re-enables).
- Or set `AI_DISABLED` to `true` in the dashboard (Variables) or remove the provider secrets.
- Running battles stop at their next round. Demo mode keeps working.

## 6. Verify
- `GET https://<worker>/api/health` → `{"ok":true}`
- `GET https://<worker>/api/status` → providers configured, limits, today's usage (no secrets)
- Logs: Cloudflare dashboard → Worker → Logs (audit events: `battle_created`, `round`, `access_denied`, `rate_limited`, `kill_switch`, `battle_limit`).
