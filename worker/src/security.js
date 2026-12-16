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

// Paid AI access requires ACCESS_CODE to be configured AND to match. Not configured = closed.
export async function checkAccessCode(request, env) {
  if (!env.ACCESS_CODE) return false;
  return safeEqual(request.headers.get('X-Arena-Code') || '', env.ACCESS_CODE);
}

export async function checkAdmin(request, env) {
  if (!env.ADMIN_TOKEN) return false;
  return safeEqual(request.headers.get('X-Admin-Token') || '', env.ADMIN_TOKEN);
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
    h['Access-Control-Allow-Headers'] = 'Content-Type, X-Arena-Code, X-Battle-Token, X-Admin-Token';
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

export const MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:\-]{0,99}$/;
