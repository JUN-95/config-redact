'use strict';

const fs = require('node:fs');
const path = require('node:path');
const rules = require('./rules');
const walk = require('./walk');

// 固定长度掩码（PROMPT §8 / 冻结测试：JSON 命中值为 '********'）
const MASK = '********';

function detectIndent(text) {
  const match = /\n([ \t]+)["\w]/.exec(text);
  return match ? match[1] : '  ';
}

function redactEnv(text, options) {
  const lines = text.split(/\r?\n/);

  const out = lines.map((line) => {
    const trimmed = line.replace(/^\uFEFF/, '').trim();
    if (!trimmed || trimmed.startsWith('#')) return line;

    const eq = line.indexOf('=');
    if (eq === -1) return line;

    const key = line.slice(0, eq).trim();
    if (!key) return line;

    const match = rules.matchKey(key, { rules: options.rules });
    if (!match.matched) return line;

    const prefix = line.slice(0, eq + 1);
    const rest = line.slice(eq + 1);
    const trailingWs = /\s*$/.exec(rest)[0];
    const core = rest.slice(0, rest.length - trailingWs.length);

    const quote = core[0];
    const quoted = core.length >= 2 && (quote === '"' || quote === "'") && core[core.length - 1] === quote;
    const value = quoted ? core.slice(1, -1) : core;

    // 与 walk 的放行+标记档位一致：空值行保持原样，只由 scan 记 warning。
    if (value.trim() === '') return line;

    if (quoted) return prefix + quote + MASK + quote + trailingWs;
    return prefix + MASK + trailingWs;
  });

  return out.join('\n');
}

function redactJson(text, options) {
  let parsed;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new Error(`JSON 解析失败（parse）：${error.message}`);
  }

  // 敏感键命中且值为数组时，递归遮盖每个非对象元素；对象元素仍按自身键名判断。
  function maskArray(array) {
    return array.map((item) => {
      if (Array.isArray(item)) return maskArray(item);
      if (item !== null && typeof item === 'object') return visit(item);
      return MASK;
    });
  }

  function visit(node) {
    if (Array.isArray(node)) return node.map(visit);
    if (node === null || typeof node !== 'object') return node;

    const out = {};
    for (const key of Object.keys(node)) {
      const value = node[key];
      const match = rules.matchKey(key, { rules: options.rules });
      if (match.matched) {
        if (Array.isArray(value)) {
          out[key] = maskArray(value);
        } else if (value !== null && typeof value === 'object') {
          out[key] = visit(value);
        } else {
          out[key] = MASK;
        }
      } else if (value !== null && typeof value === 'object') {
        out[key] = visit(value);
      } else {
        out[key] = value;
      }
    }
    return out;
  }

  const redacted = visit(parsed);
  const indent = detectIndent(text);
  const suffix = text.endsWith('\n') ? '\n' : '';
  return JSON.stringify(redacted, null, indent) + suffix;
}

function redactFile(filePath, options = {}) {
  const resolved = path.resolve(String(filePath));
  const scan = walk.readAndWalk(resolved, options);
  const text = fs.readFileSync(resolved, 'utf8');

  const redactedText = scan.format === 'env'
    ? redactEnv(text, options)
    : redactJson(text, options);

  return {
    file: resolved,
    format: scan.format,
    findings: scan.findings,
    redactedText,
    warnings: scan.warnings
  };
}

module.exports = { redactFile, MASK };
