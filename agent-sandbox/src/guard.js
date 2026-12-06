'use strict';

const DEFAULT_MAX_DURATION = '12h';
const HARD_MAX_SECONDS = 24 * 3600;

function guardError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function toSeconds(value) {
  const match = String(value || '').match(/^(\d+)(h|m)$/);
  if (!match || Number(match[1]) <= 0) return null;
  const amount = Number(match[1]);
  return match[2] === 'h' ? amount * 3600 : amount * 60;
}

function parseDuration(value = '1h', maxDuration = DEFAULT_MAX_DURATION) {
  const seconds = toSeconds(value);
  if (seconds === null) throw guardError('DURATION_INVALID', `duration 必须是正整数加 h/m，例如 1h、30m；收到：${value}`);
  const max = toSeconds(maxDuration);
  if (max === null || max > HARD_MAX_SECONDS) {
    throw guardError('DURATION_INVALID', `--max-duration 必须在 1m~24h 之间；收到：${maxDuration}`);
  }
  if (seconds > max) {
    throw guardError('DURATION_EXCEEDED', `duration ${value} 超过上限 ${maxDuration}；请使用更短期凭证`);
  }
  return { value, seconds, maxSeconds: max };
}

function resourceAllowed(resource) {
  const value = String(resource || '');
  if (!value.includes('*')) return value.length > 0;
  const match = value.match(/^(.*)\/\*$/);
  if (!match) return false;
  return match[1].length > 0 && !match[1].includes('*');
}

function checkPolicy(doc) {
  const violations = [];
  if (!doc || doc.Version !== '2012-10-17' || !Array.isArray(doc.Statement) || !doc.Statement.length) {
    violations.push('policy-structure');
    return { ok: false, violations };
  }
  for (const statement of doc.Statement) {
    if (statement.Effect !== 'Allow') violations.push('unexpected-effect');
    const actions = Array.isArray(statement.Action) ? statement.Action : [statement.Action];
    const resources = Array.isArray(statement.Resource) ? statement.Resource : [statement.Resource];
    for (const action of actions) {
      if (!action || String(action).includes('*')) violations.push('wildcard-action');
    }
    for (const resource of resources) {
      if (!resourceAllowed(resource)) violations.push('wildcard-resource');
    }
  }
  return { ok: violations.length === 0, violations };
}

function scanSecretPatterns(text) {
  const found = String(text || '').match(/AKIA[0-9A-Z]{16}|sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}/g);
  return found || [];
}

module.exports = {
  DEFAULT_MAX_DURATION,
  HARD_MAX_SECONDS,
  guardError,
  toSeconds,
  parseDuration,
  resourceAllowed,
  checkPolicy,
  scanSecretPatterns
};
