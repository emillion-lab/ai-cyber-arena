// Strict schema + parser for agent decisions. Model output is treated as untrusted text:
// it is parsed with JSON.parse only (never eval), validated field by field, and anything
// outside the allowed catalog is rejected.

import { RED_ACTIONS, BLUE_ACTIONS, SIGNALS } from './arena.js';

export function decisionSchema(role, learn = false) {
  const actions = Object.keys(role === 'red' ? RED_ACTIONS : BLUE_ACTIONS);
  const schema = {
    type: 'object',
    additionalProperties: false,
    required: ['action', 'target', 'reasoning'],
    properties: {
      action: { type: 'string', enum: actions },
      target: role === 'red' ? { type: 'string', enum: [''] } : { type: 'string', maxLength: 80 },
      reasoning: { type: 'string', maxLength: 400 },
    },
  };
  if (learn) {
    schema.required.push('lesson');
    schema.properties.lesson = { type: 'string', maxLength: 220 };
  }
  return schema;
}

// Extract the first JSON object from model text (handles ```json fences and leading prose).
export function extractJSON(text) {
  if (typeof text !== 'string') return null;
  const t = text.trim().slice(0, 20000);
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fence ? fence[1] : t;
  const start = body.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < body.length; i++) {
    const ch = body[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        try { return JSON.parse(body.slice(start, i + 1)); } catch { return null; }
      }
    }
  }
  return null;
}

export function validateDecision(role, obj, learn = false) {
  const errors = [];
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { ok: false, errors: ['not_an_object'] };
  const schema = decisionSchema(role, learn);
  for (const k of Object.keys(obj)) if (!schema.properties[k]) errors.push(`unexpected_field:${k.slice(0, 30)}`);
  if (typeof obj.action !== 'string' || !schema.properties.action.enum.includes(obj.action)) errors.push('invalid_action');
  // Only Blue's UPDATE_DETECTION_RULE uses a target. Some open models fill the field anyway; an unused
  // target has no effect, so it is dropped instead of costing the agent its turn.
  const needsTarget = role === 'blue' && obj.action === 'UPDATE_DETECTION_RULE';
  const ids = role === 'blue' && Object.prototype.hasOwnProperty.call(BLUE_ACTIONS, obj.action) ? BLUE_ACTIONS[obj.action].idsTarget : null;
  let target = obj.target == null ? '' : Array.isArray(obj.target) ? obj.target.join(',') : obj.target;
  if (ids) {
    target = [...new Set(String(target).toUpperCase().match(/P\d{1,2}/g) || [])].slice(0, 20).join(',');
    if (!target && ids === 'required') errors.push('payment_ids_needed_in_target');
  } else if (!needsTarget) target = '';
  else if (typeof target !== 'string' || !SIGNALS.includes(target)) errors.push('invalid_target');
  if (typeof obj.reasoning !== 'string') errors.push('missing_reasoning');
  if (role === 'blue' && obj.action === 'UPDATE_DETECTION_RULE' && !SIGNALS.includes(target)) errors.push('rule_needs_signal_target');
  if (errors.length) return { ok: false, errors };
  const value = { action: obj.action, target, reasoning: sanitizeText(obj.reasoning, 400) };
  // a missing or odd lesson never costs the agent its turn
  if (learn && typeof obj.lesson === 'string') value.lesson = sanitizeText(obj.lesson, 220);
  return { ok: true, value };
}

// Remove control characters and cap length; used for anything displayed or re-fed to a model.
export function sanitizeText(s, max = 400) {
  return String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').slice(0, max);
}

export function parseDecision(role, text, learn = false) {
  const obj = extractJSON(text);
  if (!obj) return { ok: false, errors: ['no_json_object'] };
  return validateDecision(role, obj, learn);
}
