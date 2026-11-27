import { createHash, randomUUID } from 'node:crypto';

export class HubError extends Error {
  constructor(code, message, details = {}) {
    super(message); this.code = code; this.details = details;
  }
}
export function requireThat(condition, code, message, details) {
  if (!condition) throw new HubError(code, message, details);
}
export const uuid = () => randomUUID();
export const sha256 = value => createHash('sha256').update(value).digest('hex');
export function canonical(value) {
  if (Array.isArray(value)) return '[' + Array.from(value, canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    requireThat(Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null,
      'INVALID_INPUT', 'Only JSON objects are supported');
    return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
  }
  requireThat(value === null || typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)),
    'INVALID_INPUT', 'Only finite JSON values are supported');
  return JSON.stringify(value);
}
export function text(value, label, max = 100_000) {
  requireThat(typeof value === 'string' && value.trim() && value.length <= max,
    'INVALID_INPUT', `${label} must be nonempty text, at most ${max} characters`);
  return value;
}
export function id(value) {
  requireThat(typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value),
    'INVALID_ID', 'Expected a Hub UUID (not a provider-native session ID)');
  return value;
}
export function revision(entity, expected) {
  requireThat(entity && entity.revision === expected, 'REVISION_CONFLICT', 'State changed; read it again before updating',
    { expected, actual: entity?.revision ?? null });
}
