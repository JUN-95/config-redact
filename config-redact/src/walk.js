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

// M1 Wave 1 骨架：YAML/TOML 结构遍历在 Wave 3 实现。
function notImplemented(name) {
  throw new Error(`[NOT_IMPLEMENTED] ${name}`);
}

function walkYaml() { notImplemented('walk.readAndWalk.yaml'); }
function walkToml() { notImplemented('walk.readAndWalk.toml'); }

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

    const match = rules.matchKey(key, { rules: options.rules });
    if (!match.matched) return;

    findings.push({
      path: key,
      line,
      key,
      value,
      matchBy: match.matchBy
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

  function visit(node, currentPath) {
    if (Array.isArray(node)) {
      node.forEach((item, index) => visit(item, `${currentPath}[${index}]`));
      return;
    }
    if (node === null || typeof node !== 'object') return;

    for (const key of Object.keys(node)) {
      const childPath = currentPath ? `${currentPath}.${key}` : key;
      const value = node[key];
      const match = rules.matchKey(key, { rules: options.rules });
      const line = findLineForKey(text, key);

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
          findings.push({ path: itemPath, line, key: itemLabel, value: item, matchBy: match.matchBy });
        });
      }

      if (match.matched) {
        if (Array.isArray(value)) {
          collectArrayElements(value, childPath, key);
        } else {
          findings.push({
            path: childPath,
            line,
            key,
            value: value !== null && typeof value === 'object' ? undefined : value,
            matchBy: match.matchBy
          });
        }
      }
      visit(value, childPath);
    }
  }

  visit(parsed, '');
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

module.exports = { readAndWalk, detectFormat };
