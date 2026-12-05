'use strict';

// M0 规则集：仅键名关键词规则。
// 值特征规则（AKIA / sk- / ghp_ / 长 base64）属 TECH.md §10 M1，本阶段刻意不实现。
// 安全契约：不提供任何远程规则加载入口（loadRulesFromUrl 不导出）。

const KEY_KEYWORDS = [
  { keyword: 'password', severity: 'high' },
  { keyword: 'secret', severity: 'high' },
  { keyword: 'token', severity: 'high' },
  { keyword: 'key', severity: 'medium' },
  { keyword: 'credential', severity: 'high' },
  { keyword: 'private', severity: 'medium' }
];

function listRules() {
  return KEY_KEYWORDS.map((item) => ({
    type: 'key',
    pattern: item.keyword,
    flags: 'i',
    severity: item.severity,
    note: `键名分段命中关键词 ${item.keyword}（大小写不敏感）`
  }));
}

// 把键名切成语义分段：分隔符（- _ . 空格等）与 camelCase 边界都切开。
// 只有"完整分段"等于关键词才算命中，避免 monkey / keyring_label 这类子串误报。
function tokenizeKey(key) {
  return String(key == null ? '' : key)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((token) => token.toLowerCase());
}

// M1 Wave 1 骨架：值规则将在 Wave 2 实现。
// listRules() 保持 M0 语义（只返回键名规则），冻结测试不改。
function notImplemented(name) {
  throw new Error(`[NOT_IMPLEMENTED] ${name}`);
}

function listAllRules() { notImplemented('rules.listAllRules'); }
function matchValue() { notImplemented('rules.matchValue'); }

function matchKey(key, options = {}) {
  const rules = Array.isArray(options.rules) ? options.rules : listRules();
  const tokens = tokenizeKey(key);
  const hits = [];

  for (const rule of rules) {
    if (rule.type !== 'key') continue;
    const keyword = String(rule.pattern || '').toLowerCase();
    if (!keyword) continue;
    if (tokens.includes(keyword)) {
      hits.push({ type: 'key', pattern: keyword, severity: rule.severity || 'medium' });
    }
  }

  return {
    matched: hits.length > 0,
    matchBy: hits.length > 0 ? 'key' : null,
    hits
  };
}

module.exports = { listRules, matchKey, listAllRules, matchValue };
