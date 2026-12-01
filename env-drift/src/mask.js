'use strict';

const crypto = require('node:crypto');

/**
 * 值哈希与敏感字段识别。
 *
 * 契约（PROMPT.md §8/§10，TECH.md §8）:
 * - hashValue(value): 返回 SHA-256 前 8 位，不保存明文
 * - isSensitiveKey(key, value): 键名含 token/secret/key 且值长度 > 20 → true
 * - maskValue(key, value, options): 疑似密钥一律掩码，即使 --show-values
 */
function hashValue(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, 8);
}

function isSensitiveKey(key, value) {
  const name = String(key || '').toLowerCase();
  const hasSensitiveName = /token|secret|key/.test(name);
  return hasSensitiveName && String(value == null ? '' : value).length > 20;
}

function maskValue(key, value, options = {}) {
  const text = String(value == null ? '' : value);
  if (isSensitiveKey(key, text)) {
    return '*'.repeat(Math.min(text.length, 12));
  }
  return options.showValues ? text : hashValue(text);
}

module.exports = { hashValue, isSensitiveKey, maskValue };

