// Security helpers: constant-time secret comparison, tokens, CORS, audit logging.

const enc = new TextEncoder();

export async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', enc.encode(String(text)));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Compare digests in constant time so response timing does not leak the secret.
export async function safeEqual(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string' || !expected) return false;
  const [a, b] = await Promise.all([sha256Hex(provided), sha256Hex(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Compare SHA-256(provided) with a published hex digest, in constant time.
export async function hashEqual(provided, expectedHex) {
  if (typeof provided !== 'string' || !provided || !/^[a-f0-9]{64}$/.test(String(expectedHex || ''))) return false;
  const a = await sha256Hex(provided);
  let diff = 0;
  for (let i = 0; i < 64; i++) diff |= a.charCodeAt(i) ^ expectedHex.charCodeAt(i);
  return diff === 0;
}

// A secret can be configured either as a Worker secret (plain value) or as a public
// SHA-256 digest var (*_SHA256). A digest of a long random code is safe to publish and
// lets the code be set up without passing it through any log or workflow input.
// Not configured at all = closed.
async function checkSecret(provided, plain, digest) {
  if (plain) return safeEqual(provided, plain);
  if (digest) return hashEqual(provided, digest);
  return false;
}
export const accessConfigured = (env) => !!(env.ACCESS_CODE || env.ACCESS_CODE_SHA256);

// Paid AI access requires an access code to be configured AND to match.
export async function checkAccessCode(request, env) {
  return checkSecret(request.headers.get('X-Arena-Code') || '', env.ACCESS_CODE, env.ACCESS_CODE_SHA256);
}

export async function checkAdmin(request, env) {
  return checkSecret(request.headers.get('X-Admin-Token') || '', env.ADMIN_TOKEN, env.ADMIN_TOKEN_SHA256);
}

export function randomToken(bytes = 32) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function ipHash(request, env) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const day = new Date().toISOString().slice(0, 10);
  return (await sha256Hex(`${env.AUDIT_SALT || 'arena'}|${day}|${ip}`)).slice(0, 16);
}

export function corsHeaders(request, cfg) {
  const origin = request.headers.get('Origin');
  const h = { Vary: 'Origin' };
  if (origin && cfg.allowedOrigins.includes(origin)) {
    h['Access-Control-Allow-Origin'] = origin;
    h['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    h['Access-Control-Allow-Headers'] = 'Content-Type, X-Arena-Code, X-Battle-Token, X-Admin-Token, X-User-Anthropic-Key, X-User-OpenAI-Key, X-User-BgGPT-Key';
    h['Access-Control-Max-Age'] = '600';
  }
  return h;
}

export function originAllowed(request, cfg) {
  const origin = request.headers.get('Origin');
  return !origin || cfg.allowedOrigins.includes(origin);
}

// Audit log: event names, short ids, hashed IPs, counts. Never keys, codes, tokens or prompts.
export function audit(evt, fields = {}) {
  const safe = {};
  for (const [k, v] of Object.entries(fields)) {
    if (/key|code|token|secret|password|prompt/i.test(k)) continue;
    safe[k] = typeof v === 'string' ? v.slice(0, 80) : v;
  }
  console.log(JSON.stringify({ t: new Date().toISOString(), evt, ...safe }));
}

// Bring-your-own-key: format checks only. Keys arrive per request in headers, are used for that
// request's provider calls and are never stored, logged or returned.
// BgGPT keys have no published format: any 16-300 visible key characters, no spaces.
export const USER_KEY_RE = { anthropic: /^sk-ant-[A-Za-z0-9_\-]{20,200}$/, openai: /^sk-[A-Za-z0-9_\-]{20,300}$/, bggpt: /^[A-Za-z0-9_\-.]{16,300}$/ };
export function readUserKeys(request) {
  const out = {};
  const a = (request.headers.get('X-User-Anthropic-Key') || '').trim();
  const o = (request.headers.get('X-User-OpenAI-Key') || '').trim();
  if (USER_KEY_RE.anthropic.test(a)) out.anthropic = a;
  if (USER_KEY_RE.openai.test(o) && !o.startsWith('sk-ant-')) out.openai = o;
  const b = (request.headers.get('X-User-BgGPT-Key') || '').trim();
  if (USER_KEY_RE.bggpt.test(b)) out.bggpt = b;
  return out;
}

export const MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:\-]{0,99}$/;
export const WORKERS_AI_MODEL_RE = /^@cf\/[a-z0-9._\-]{1,40}\/[a-z0-9._:\-]{1,80}$/;
