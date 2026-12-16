# Security

## Threat model
The arena is a public web page in front of a Worker that can spend money on two paid AI APIs.
Main risks: someone else burning the API budget, keys leaking, model output being treated as
instructions, browser-side tampering with results, and the simulation being mistaken for a
real attack tool.

## Controls

| Requirement | Implementation |
|---|---|
| No real attacks | Agents can only emit IDs from a fixed catalog. The engine maps them to state changes on synthetic data. No network, shell, filesystem or URL capability exists for agents. |
| No `eval` on model output | `shared/schema.js` uses `JSON.parse` on an extracted object, then field-by-field validation. A test asserts that model text is never executed. |
| Agents cannot call URLs | Provider hosts are constants in `providers.js`. Nothing from a model reaches `fetch`. |
| Credentials stay server-side | Keys are only read from `env` in the Worker. Responses and logs are tested not to contain them. Provider error bodies are discarded, not echoed. |
| Untrusted telemetry | Blue's alerts are wrapped in `<untrusted_telemetry>`, angle brackets in evidence are stripped so the fence cannot be closed, and the system prompt tells the model to treat it as data. The real guarantee is the schema: an injected instruction can at most produce a legal move. |
| LLMs never decide outcomes | Proposals pass through `normalizeAction`; the engine applies preconditions, costs and probabilities. Models cannot change balances or security states. |
| Browser cannot forge results | In real mode the page only sends commands. State lives in the Battle Durable Object. |
| Paid access protection | `ACCESS_CODE` required to create and to step every battle that uses a real model; compared in constant time through SHA-256 digests. Missing secret = paid AI disabled (fails closed). Each battle also has its own random token (stored hashed). |
| Rate limiting & quotas | Per-IP requests/minute, real battles/day, tokens and cost per battle and per day, max rounds, max tokens per request, max battle minutes, all enforced in the Worker before any provider call. |
| Timeouts | Every provider call has `AbortSignal.timeout`; STOP aborts in-flight calls. |
| CORS | Explicit origin allow-list; other browser origins get 403. Non-browser clients still need the access code for paid actions. |
| Safe errors | Internal errors return `internal_error` without stack traces or details. |
| Audit logging | JSON events with short battle ids, hashed IPs (salted daily), counts and action names. Field names containing key/code/token/secret/password/prompt are dropped. |
| Emergency disable | `/api/admin/kill` (ADMIN_TOKEN) or `AI_DISABLED=true`. |
| Frontend hardening | Strict Content-Security-Policy (no inline script, no eval), all model text rendered with `textContent`. |

## Known limitations
- Shared access code, not individual accounts. Rotate on suspicion.
- In-memory rate-limit window resets when the gate object restarts.
- Daily budget is check-then-commit; concurrent rounds may overshoot by at most one worst-case round each.
- Prices are operator-entered; if they are missing, cost limits cannot apply to that model (token limits still do), and the UI says "unknown".
- The `connect-src` CSP allows any HTTPS origin so you can point the page at your own Worker URL.

## Reporting
Open an issue without secrets, or contact the author through GitHub.
