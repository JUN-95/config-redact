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

// 值规则命中片段时只遮 span，键名命中或无 span 时整值遮盖。
function maskValue(value, entry) {
  if (!entry.matched) return value;
  if (entry.span && entry.span.start >= 0 && entry.span.end <= value.length) {
    return value.slice(0, entry.span.start) + MASK + value.slice(entry.span.end);
  }
  return MASK;
}

function entryFor(key, value, options) {
  return rules.matchEntry(key, value, options);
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

    const prefix = line.slice(0, eq + 1);
    const rest = line.slice(eq + 1);
    const trailingWs = /\s*$/.exec(rest)[0];
    const core = rest.slice(0, rest.length - trailingWs.length);

    const quote = core[0];
    const quoted = core.length >= 2 && (quote === '"' || quote === "'") && core[core.length - 1] === quote;
    const value = quoted ? core.slice(1, -1) : core;

    // 与 walk 的放行+标记档位一致：空值行保持原样，只由 scan 记 warning。
    if (value.trim() === '') return line;

    const entry = entryFor(key, value, options);
    if (!entry.matched) return line;
    const masked = maskValue(value, entry);
    if (quoted) return prefix + quote + masked + quote + trailingWs;
    return prefix + masked + trailingWs;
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

  // 非敏感键的数组元素：只遮盖值规则命中的字符串片段。
  function maskArrayByValue(array) {
    return array.map((item) => {
      if (Array.isArray(item)) return maskArrayByValue(item);
      if (item !== null && typeof item === 'object') return visit(item);
      if (typeof item !== 'string') return item;
      return maskValue(item, entryFor('', item, options));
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
      } else if (Array.isArray(value)) {
        out[key] = maskArrayByValue(value);
      } else if (typeof value === 'string') {
        out[key] = maskValue(value, entryFor(key, value, options));
      } else if (value !== null && typeof value === 'object') {
        out[key] = visit(value);
      } else {
        out[key] = value;
      }
    }
    return out;
  }

  // M2：Secret 的 data / stringData 子树整值遮盖，与 walk 的强制命中口径一致。
  function maskSecretData(node) {
    if (Array.isArray(node)) return node.map(maskSecretData);
    if (node === null || typeof node !== 'object') return node;
    const out = {};
    for (const key of Object.keys(node)) {
      const value = node[key];
      if (Array.isArray(value) || (value !== null && typeof value === 'object')) {
        out[key] = maskSecretData(value);
      } else {
        out[key] = MASK;
      }
    }
    return out;
  }

  const redacted = visit(parsed);
  if (walk.detectK8sSecret(text, 'json')) {
    for (const section of ['data', 'stringData']) {
      if (Object.prototype.hasOwnProperty.call(redacted, section)) {
        redacted[section] = maskSecretData(parsed[section]);
      }
    }
  }
  const indent = detectIndent(text);
  const suffix = text.endsWith('\n') ? '\n' : '';
  return JSON.stringify(redacted, null, indent) + suffix;
}

// M1 YAML/TOML 渲染：逐行保留缩进、键序、引号与行内注释，只替换命中键的值。
function splitInlineComment(rest, marker) {
  const match = new RegExp(`\\s+${marker}`).exec(rest);
  if (!match) return { value: rest, comment: '' };
  return { value: rest.slice(0, match.index), comment: rest.slice(match.index) };
}

function maskCore(core) {
  const quote = core[0];
  if (core.length >= 2 && (quote === '"' || quote === "'") && core[core.length - 1] === quote) {
    return quote + MASK + quote;
  }
  // 行内数组：逐个遮蔽字符串元素，未加引号的元素保持原样。
  if (core.startsWith('[') && core.endsWith(']')) {
    return `[${core.slice(1, -1).replace(/"[^"]*"|'[^']*'/g, (token) => maskCore(token))}]`;
  }
  return MASK;
}

function replaceValuePart(value, masked) {
  const core = value.trim();
  const index = value.indexOf(core);
  return value.slice(0, index) + masked + value.slice(index + core.length);
}

function unquoteCore(core) {
  const quote = core[0];
  if (core.length >= 2 && (quote === '"' || quote === "'") && core[core.length - 1] === quote) {
    return { inner: core.slice(1, -1), quote };
  }
  return { inner: core, quote: '' };
}

// 仅值规则命中片段时保留引号只遮片段；其余沿用原 maskCore（键名命中整值/数组逐元素）。
function maskCoreWithEntry(core, entry) {
  const { inner, quote } = unquoteCore(core);
  if (entry.span && inner.length) {
    const maskedInner = maskValue(inner, entry);
    return quote ? `${quote}${maskedInner}${quote}` : maskedInner;
  }
  return maskCore(core);
}

function redactYaml(text, options) {
  const { dataLine } = walk.yamlSecretMap(text);
  return text.split(/\r?\n/).map((line, index) => {
    const trimmed = line.replace(/^\uFEFF/, '').trim();
    if (!trimmed || trimmed.startsWith('#')) return line;

    const leading = /^[ \t]*/.exec(line)[0];
    let content = line.slice(leading.length);
    let itemPrefix = '';
    if (content === '-' || content.startsWith('- ')) {
      itemPrefix = '- ';
      content = content.slice(content === '-' ? 1 : 2);
    }

    const colon = content.indexOf(':');
    if (colon === -1) return line;
    const key = content.slice(0, colon).trim();
    if (!key) return line;

    const { value, comment } = splitInlineComment(content.slice(colon + 1), '#');
    if (!value.trim()) return line;
    const core = value.trim();
    // M2：空值行（key: "" / key: ''）与 .env 口径对齐，原样保留不遮盖。
    if (unquoteCore(core).inner.trim() === '') return line;

    // M2：Secret 段强制整值遮盖（不解码 base64），保留引号/注释/缩进。
    // maskCore 对已遮盖的 "********" 再跑一次结果相同，保证幂等。
    let masked;
    if (dataLine[index]) {
      masked = replaceValuePart(value, maskCore(core));
    } else {
      const entry = entryFor(key, unquoteCore(core).inner, options);
      if (!entry.matched) return line;
      masked = replaceValuePart(value, maskCoreWithEntry(core, entry));
    }
    if (masked === value) return line;
    return `${leading}${itemPrefix}${content.slice(0, colon)}:${masked}${comment}`;
  }).join('\n');
}

function redactToml(text, options) {
  return text.split(/\r?\n/).map((line) => {
    const trimmed = line.replace(/^\uFEFF/, '').trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('[')) return line;

    const eq = line.indexOf('=');
    if (eq === -1) return line;
    const key = line.slice(0, eq).trim();
    if (!key) return line;

    const { value, comment } = splitInlineComment(line.slice(eq + 1), '#');
    if (!value.trim()) return line;
    const core = value.trim();
    const { inner } = unquoteCore(core);
    const entry = entryFor(key, inner, options);
    if (!entry.matched) return line;
    const masked = replaceValuePart(value, maskCoreWithEntry(core, entry));
    return `${line.slice(0, eq + 1)}${masked}${comment}`;
  }).join('\n');
}

function redactFile(filePath, options = {}) {
  const resolved = path.resolve(String(filePath));
  const scan = walk.readAndWalk(resolved, options);
  const text = fs.readFileSync(resolved, 'utf8');

  const redactedText = scan.format === 'env'
    ? redactEnv(text, options)
    : scan.format === 'json'
      ? redactJson(text, options)
      : scan.format === 'yaml'
        ? redactYaml(text, options)
        : redactToml(text, options);

  return {
    file: resolved,
    format: scan.format,
    findings: scan.findings,
    redactedText,
    warnings: scan.warnings
  };
}

module.exports = { redactFile, MASK };
