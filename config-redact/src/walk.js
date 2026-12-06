'use strict';

const fs = require('node:fs');
const path = require('node:path');
const rules = require('./rules');

const SUPPORTED_FORMATS = '.env, .json, .yaml, .yml, .toml';

function detectFormat(filePath) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  if (ext === '.env') return 'env';
  if (ext === '.json') return 'json';
  if (ext === '.yaml' || ext === '.yml') return 'yaml';
  if (ext === '.toml') return 'toml';
  throw new Error(`不支持的扩展名 "${ext || '(无)'}"，M0/M1 支持 ${SUPPORTED_FORMATS}`);
}

// M1 零依赖 YAML/TOML 结构遍历：只识别常见映射/序列/表头写法。
// 锚点、别名、合并键、块标量等复杂语法原样保留，并记 comment-dropped 警告。
function splitInlineComment(rest, marker) {
  const match = new RegExp(`\\s+${marker}`).exec(rest);
  if (!match) return { value: rest, comment: '' };
  return { value: rest.slice(0, match.index), comment: rest.slice(match.index) };
}

function isComplexYamlValue(value) {
  const v = String(value || '').trim();
  return v.startsWith('&') || v.startsWith('*') || v.startsWith('|') || v.startsWith('>') || v.startsWith('<<');
}

function isComplexTomlValue(value) {
  const v = String(value || '').trim();
  return v.includes('"""') || v.includes("'''") || /\[\s*$/.test(v);
}

function joinPath(base, label) {
  if (!base) return label;
  return String(label).startsWith('[') ? `${base}${label}` : `${base}.${label}`;
}

// value/span 只供 diff 与渲染内部使用，不进入序列化输出（scan 默认零原值）。
function pushSafeFinding(findings, finding) {
  const { value, span, ...safe } = finding;
  const item = { ...safe };
  Object.defineProperty(item, 'value', { value, enumerable: false, configurable: true });
  if (span) Object.defineProperty(item, 'span', { value: span, enumerable: false, configurable: true });
  findings.push(item);
}

function appendFinding(findings, finding) {
  const { span, ...safe } = finding;
  const item = { ...safe };
  if (span) Object.defineProperty(item, 'span', { value: span, enumerable: false, configurable: true });
  findings.push(item);
}

function entryFor(key, value, options) {
  return rules.matchEntry(key, value, options);
}

// 文档结构标记：跳过且不记 no-colon（真实 rbac.yaml 有 3 条 ---）。
function isYamlDocMarker(text) {
  const trimmed = String(text || '').trim();
  return /^---\s*$/.test(trimmed) || /^\.\.\.\s*$/.test(trimmed);
}

// 取下一非空、非注释行的缩进；用于区分「嵌套块」与「key: 后为空」。
function nextYamlIndent(lines, start) {
  for (let i = start; i < lines.length; i += 1) {
    const text = lines[i];
    const trimmed = String(text || '').trim();
    if (!trimmed || trimmed.startsWith('#') || isYamlDocMarker(text)) continue;
    return /^[ \t]*/.exec(text)[0].replace(/\t/g, '  ').length;
  }
  return -1;
}

function walkYaml(text, options) {
  const findings = [];
  const warnings = [];
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const levels = [];
  const seqCounters = new Map();
  const { dataLine } = yamlSecretMap(text);

  function truncate(indent) {
    while (levels.length && levels[levels.length - 1].indent >= indent) levels.pop();
  }
  function currentPath() {
    return levels.reduce((acc, level) => joinPath(acc, level.label), '');
  }
  function record(key, value, path, line) {
    if (isComplexYamlValue(value)) {
      warnings.push({ line, code: 'comment-dropped', message: '复杂 YAML 语法原样保留，未做结构解析' });
      return;
    }
    // M2：Secret 的 data/stringData 段内字段强制命中，键名不敏感也遮盖；
    // 整值遮盖（无 span），value 非枚举不进入序列化输出。
    if (dataLine[line - 1]) {
      pushSafeFinding(findings, { path, line, key, value, matchBy: 'secret' });
      return;
    }
    const entry = entryFor(key, value, options);
    if (!entry.matched) return;
    pushSafeFinding(findings, { path, line, key, value, matchBy: entry.matchBy, span: entry.span });
  }

  lines.forEach((rawLine, index) => {
    const line = index + 1;
    if (!rawLine.trim() || rawLine.trim().startsWith('#')) return;
    // M2：--- / ... 是文档结构标记，不是无冒号的数据行。
    if (isYamlDocMarker(rawLine)) return;

    const leading = /^[ \t]*/.exec(rawLine)[0].replace(/\t/g, '  ');
    const indent = leading.length;
    let content = rawLine.slice(leading.length);

    // 序列项：`- key: value` 或 `- value`。父路径由更浅缩进决定，索引按父路径+缩进计数。
    if (content === '-' || content.startsWith('- ')) {
      truncate(indent);
      const parentPath = currentPath();
      const counterKey = `${parentPath}|${indent}`;
      const itemIndex = seqCounters.get(counterKey) || 0;
      seqCounters.set(counterKey, itemIndex + 1);
      levels.push({ indent, label: `[${itemIndex}]` });

      const itemContent = content.slice(content === '-' ? 1 : 2).trim();
      if (!itemContent || itemContent.startsWith('#')) return;

      const colon = itemContent.indexOf(':');
      if (colon === -1) {
        warnings.push({ line, code: 'scalar-item', message: '序列标量项跳过键名判断' });
        return;
      }
      const key = itemContent.slice(0, colon).trim();
      const valuePart = splitInlineComment(itemContent.slice(colon + 1), '#').value.trim();
      if (!key) return;
      levels.push({ indent: indent + 2, label: key });
      if (!valuePart) return;
      record(key, stripQuotes(valuePart), joinPath(joinPath(parentPath, `[${itemIndex}]`), key), line);
      return;
    }

    const colon = content.indexOf(':');
    if (colon === -1) {
      warnings.push({ line, code: 'no-colon', message: '跳过无 : 的 YAML 行' });
      return;
    }
    const key = content.slice(0, colon).trim();
    if (!key) return;

    const valuePart = splitInlineComment(content.slice(colon + 1), '#').value.trim();
    truncate(indent);
    const path = joinPath(currentPath(), key);
    levels.push({ indent, label: key });
    if (!valuePart) {
      // 下一行缩进更深 → 嵌套块，等子行继续；否则是空值行（与 .env 对齐：放行 + warning）。
      if (nextYamlIndent(lines, index + 1) > indent) return;
      warnings.push({ line, code: 'empty-value', message: '跳过空值行' });
      return;
    }
    if (stripQuotes(valuePart) === '') {
      warnings.push({ line, code: 'empty-value', message: '跳过空值行' });
      return;
    }
    record(key, stripQuotes(valuePart), path, line);
  });

  return { format: 'yaml', findings, warnings };
}

function walkToml(text, options) {
  const findings = [];
  const warnings = [];
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const tableCounters = new Map();
  let prefix = '';

  lines.forEach((rawLine, index) => {
    const line = index + 1;
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) return;

    const table = /^\[\[([^\]]+)\]\]$/.exec(trimmed);
    if (table) {
      const name = table[1].trim();
      const itemIndex = tableCounters.get(name) || 0;
      tableCounters.set(name, itemIndex + 1);
      prefix = `${name}[${itemIndex}]`;
      return;
    }
    const section = /^\[([^\]]+)\]$/.exec(trimmed);
    if (section) {
      prefix = section[1].trim();
      return;
    }

    const eq = trimmed.indexOf('=');
    if (eq === -1) {
      warnings.push({ line, code: 'no-equals', message: '跳过无 = 的 TOML 行' });
      return;
    }
    const key = trimmed.slice(0, eq).trim();
    if (!key) return;

    const rawValue = splitInlineComment(trimmed.slice(eq + 1), '#').value.trim();
    if (!rawValue) {
      warnings.push({ line, code: 'empty-value', message: '跳过空值行' });
      return;
    }
    if (isComplexTomlValue(rawValue)) {
      warnings.push({ line, code: 'comment-dropped', message: '复杂 TOML 语法原样保留，未做结构解析' });
      return;
    }

    const value = stripQuotes(rawValue);
    const path = joinPath(prefix, key);
    const entry = entryFor(key, value, options);
    if (!entry.matched) return;
    pushSafeFinding(findings, { path, line, key, value, matchBy: entry.matchBy, span: entry.span });
  });

  return { format: 'toml', findings, warnings };
}

function stripQuotes(value) {
  const v = String(value).trim();
  if (v.length >= 2) {
    const first = v[0];
    const last = v[v.length - 1];
    if ((first === '"' || first === "'") && last === first) {
      return v.slice(1, -1);
    }
  }
  return v;
}

function walkEnv(text, options) {
  const findings = [];
  const warnings = [];
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);

  lines.forEach((rawLine, index) => {
    const line = index + 1;
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) return;

    const eq = rawLine.indexOf('=');
    if (eq === -1) {
      warnings.push({ line, code: 'no-equals', message: '跳过无 = 的行' });
      return;
    }

    const key = rawLine.slice(0, eq).trim();
    if (!key) {
      warnings.push({ line, code: 'empty-key', message: '跳过空键名行' });
      return;
    }

    const value = stripQuotes(rawLine.slice(eq + 1));
    if (value === '') {
      warnings.push({ line, code: 'empty-value', message: '跳过空值行' });
      return;
    }

    const entry = entryFor(key, value, options);
    if (!entry.matched) return;

    appendFinding(findings, {
      path: key,
      line,
      key,
      value,
      matchBy: entry.matchBy,
      span: entry.span
    });
  });

  return { format: 'env', findings, warnings };
}

function findLineForKey(text, key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`"${escaped}"\\s*:`).exec(text);
  if (!match) return 1;
  return text.slice(0, match.index).split(/\r?\n/).length;
}

function walkJson(text, options) {
  let parsed;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new Error(`JSON 解析失败（parse）：${error.message}`);
  }

  const findings = [];
  const warnings = [];
  const isSecret = detectK8sSecret(text, 'json');

  function visit(node, currentPath, secretData) {
    if (Array.isArray(node)) {
      node.forEach((item, index) => visit(item, `${currentPath}[${index}]`, secretData));
      return;
    }
    if (node === null || typeof node !== 'object') return;

    for (const key of Object.keys(node)) {
      const childPath = currentPath ? `${currentPath}.${key}` : key;
      const value = node[key];
      const match = rules.matchKey(key, { rules: options.rules });
      const line = findLineForKey(text, key);

      // M2：根为 Secret 时，data / stringData 子树全部标量强制命中。
      const inSecretData = secretData === true
        || (isSecret && currentPath === '' && (key === 'data' || key === 'stringData'));
      if (inSecretData) {
        if (Array.isArray(value) || (value !== null && typeof value === 'object')) {
          visit(value, childPath, true);
        } else if (value !== null && value !== undefined && value !== '') {
          pushSafeFinding(findings, { path: childPath, line, key, value, matchBy: 'secret' });
        }
        continue;
      }

      // 敏感键命中且值为数组时，逐元素记录；对象元素交给 visit 按自身键名判断。
      function collectArrayElements(array, basePath, label) {
        array.forEach((item, index) => {
          const itemPath = `${basePath}[${index}]`;
          const itemLabel = `${label}[${index}]`;
          if (Array.isArray(item)) {
            collectArrayElements(item, itemPath, itemLabel);
            return;
          }
          if (item !== null && typeof item === 'object') return;
          appendFinding(findings, { path: itemPath, line, key: itemLabel, value: item, matchBy: match.matchBy });
        });
      }

      // 非敏感键的数组元素也可被值规则命中（如 token 列表）。
      function collectValueMatches(array, basePath, label) {
        array.forEach((item, index) => {
          const itemPath = `${basePath}[${index}]`;
          const itemLabel = `${label}[${index}]`;
          if (Array.isArray(item)) {
            collectValueMatches(item, itemPath, itemLabel);
            return;
          }
          if (item === null || typeof item !== 'string') return;
          const valueMatch = rules.matchValue(item);
          if (!valueMatch.matched) return;
          appendFinding(findings, {
            path: itemPath, line, key: itemLabel, value: item,
            matchBy: 'value', span: valueMatch.span
          });
        });
      }

      if (match.matched) {
        if (Array.isArray(value)) {
          collectArrayElements(value, childPath, key);
        } else {
          appendFinding(findings, {
            path: childPath,
            line,
            key,
            value: value !== null && typeof value === 'object' ? undefined : value,
            matchBy: match.matchBy
          });
        }
      } else if (Array.isArray(value)) {
        collectValueMatches(value, childPath, key);
      } else if (typeof value === 'string') {
        const valueMatch = rules.matchValue(value);
        if (valueMatch.matched) {
          appendFinding(findings, {
            path: childPath, line, key, value,
            matchBy: 'value', span: valueMatch.span
          });
        }
      }
      visit(value, childPath, false);
    }
  }

  visit(parsed, '', false);
  return { format: 'json', findings, warnings };
}

function readAndWalk(filePath, options = {}) {
  const format = detectFormat(filePath);
  const resolved = path.resolve(String(filePath));
  const text = fs.readFileSync(resolved, 'utf8');
  if (format === 'env') return walkEnv(text, options);
  if (format === 'json') return walkJson(text, options);
  if (format === 'yaml') return walkYaml(text, options);
  if (format === 'toml') return walkToml(text, options);
  throw new Error(`未知格式 ${format}`);
}

// M2：K8s Secret 语义识别。按 YAML 文档粒度判定，ConfigMap 等其他 kind 不触发强制全遮。
// 只识别常见写法：顶层 kind: Secret（可带引号/行内注释），data / stringData 块下的标量字段。
function isSecretKind(value) {
  const token = stripQuotes(String(value || '').trim());
  return token === 'Secret' || token === "'Secret'" || token === '"Secret"';
}

// 返回每个行号所属的文档是否为 Secret，以及该行是否位于 Secret 的 data/stringData 段内。
function yamlSecretMap(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const docSecret = new Array(lines.length).fill(false);
  const dataLine = new Array(lines.length).fill(false);

  let current = false;
  let inData = false;
  let dataIndent = -1;

  lines.forEach((rawLine, index) => {
    const leading = /^[ \t]*/.exec(rawLine)[0].replace(/\t/g, '  ');
    const indent = leading.length;
    const content = rawLine.slice(leading.length);
    const trimmed = content.trim();

    // 文档分隔符：重置文档状态，分隔符本身不属于任何数据段。
    if (/^---\s*$/.test(trimmed)) {
      current = false;
      inData = false;
      dataIndent = -1;
      return;
    }
    if (!trimmed || trimmed.startsWith('#')) return;

    const colon = content.indexOf(':');
    if (colon !== -1) {
      const key = content.slice(0, colon).trim();
      const value = splitInlineComment(content.slice(colon + 1), '#').value.trim();
      if (key === 'kind') {
        current = isSecretKind(value);
        inData = false;
      } else if (key === 'data' || key === 'stringData') {
        // 仅当值为空（块映射开始）时进入段；单行值不进入。
        if (current && !value) {
          inData = true;
          dataIndent = indent;
        } else {
          inData = false;
        }
      } else if (!value && inData && indent <= dataIndent) {
        inData = false;
      }
    }
    docSecret[index] = current;
    dataLine[index] = current && inData;
  });

  return { docSecret, dataLine };
}

function detectK8sSecret(text, format) {
  const fmt = String(format || '').toLowerCase();
  if (fmt !== 'yaml' && fmt !== 'yml' && fmt !== 'json') return false;
  if (fmt === 'json') {
    try {
      const parsed = JSON.parse(String(text || '').replace(/^\uFEFF/, ''));
      return !!(parsed && !Array.isArray(parsed) && isSecretKind(parsed.kind));
    } catch (error) {
      return false;
    }
  }
  return yamlSecretMap(String(text || '')).docSecret.some(Boolean);
}

module.exports = { readAndWalk, detectFormat, detectK8sSecret, yamlSecretMap };
