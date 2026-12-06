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

// M1 值特征规则。与键名规则并列，但 listRules() 保持 M0 键名-only 语义。
// matcher 为内部实现，不随 listAllRules() 暴露；span 用于 URI 口令等片段遮盖。
const VALUE_RULES = [
  {
    type: 'value',
    pattern: 'AKIA',
    flags: 'i',
    severity: 'high',
    note: 'AWS Access Key ID（AKIA + 16 位大写字母数字）',
    matcher: /\bAKIA[0-9A-Z]{16}\b/
  },
  {
    type: 'value',
    pattern: 'sk-',
    flags: 'i',
    severity: 'high',
    note: 'sk- 型 API 密钥',
    matcher: /\bsk-[A-Za-z0-9_-]{16,}\b/
  },
  {
    type: 'value',
    pattern: 'ghp_',
    flags: 'i',
    severity: 'high',
    note: 'GitHub Personal Access Token',
    matcher: /\bghp_[A-Za-z0-9]{20,}\b/
  },
  {
    type: 'value',
    pattern: 'uri-userinfo-password',
    flags: 'i',
    severity: 'high',
    note: 'URI 连接串 userinfo 口令片段（只遮口令，保留 scheme/user/host）',
    matcher: /^([a-z][a-z0-9+.-]*:\/\/)([^@\s:]+):([^@\s]+)@/i,
    spanGroup: 3
  },
  {
    type: 'value',
    pattern: 'base64',
    flags: 'i',
    severity: 'medium',
    note: '长 base64 串（至少 32 字符，可选 = 填充）',
    matcher: /^[A-Za-z0-9+/]{32,}={0,2}$/
  }
];

function listAllRules() {
  const publicView = ({ type, pattern, flags, severity, note }) => ({ type, pattern, flags, severity, note });
  return [...listRules().map(publicView), ...VALUE_RULES.map(publicView)];
}

// 值规则命中返回 { matched, matchBy, pattern, severity, span, hits }。
// span 记录命中片段在原文中的 [start,end)；整值规则的 span 覆盖整段匹配。
// 未命中时 span 不返回，避免调用方误用。
function matchValue(value) {
  const text = value === null || value === undefined ? '' : String(value);

  for (const rule of VALUE_RULES) {
    // 用 d 标志取捕获组的精确偏移；不能用 match[0].indexOf(token)，
    // 否则口令与用户名相同/互为子串时会定位到用户名，导致口令原样泄漏。
    const flags = rule.matcher.flags.includes('d') ? rule.matcher.flags : `${rule.matcher.flags}d`;
    const match = new RegExp(rule.matcher.source, flags).exec(text);
    if (!match) continue;

    const groupIndex = rule.spanGroup || 0;
    const token = String(match[groupIndex] || '');
    if (!token) continue;

    const indices = match.indices && match.indices[groupIndex];
    if (!indices) continue;
    const span = { start: indices[0], end: indices[1] };
    const hit = { type: 'value', pattern: rule.pattern, severity: rule.severity, span };
    return {
      matched: true,
      matchBy: 'value',
      pattern: rule.pattern,
      flags: rule.flags,
      severity: rule.severity,
      span,
      hits: [hit]
    };
  }

  return { matched: false, matchBy: null, hits: [] };
}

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

// 键名与值规则的组合入口。键名命中时整值遮盖优先，span 不生效（matchBy='both'）。
// 仅值规则命中时返回 span，供渲染只遮口令片段；span 由调用方设为非枚举，不进 scan 输出。
function matchEntry(key, value, options = {}) {
  const keyMatch = matchKey(key, { rules: options.rules });
  const valueMatch = typeof value === 'string' ? matchValue(value) : { matched: false, span: null };

  let matchBy = null;
  if (keyMatch.matched && valueMatch.matched) matchBy = 'both';
  else if (keyMatch.matched) matchBy = 'key';
  else if (valueMatch.matched) matchBy = 'value';

  return {
    matched: Boolean(matchBy),
    matchBy,
    keyMatched: keyMatch.matched,
    valueMatched: valueMatch.matched,
    span: keyMatch.matched ? null : (valueMatch.span || null)
  };
}

// M3 内部片段扫描：规则定义仍以 VALUE_RULES 为单一来源，matcher 不随公开 API 外泄。
// 与 matchValue 的整值锚定不同，这里在长文本中全局扫描，返回每处命中的绝对 span。
function scanRulesText(text) {
  const source = text === null || text === undefined ? '' : String(text);
  const hits = [];

  for (const rule of VALUE_RULES) {
    const groupIndex = rule.spanGroup || 0;
    // 整值锚定规则（如 URI 的 ^...）在长文本片段扫描下去掉首尾锚点；
    // 规则定义仍取自 VALUE_RULES，不复制 pattern，只调整锚定方式。
    const patternSource = rule.pattern === 'uri-userinfo-password'
      ? rule.matcher.source.replace(/^\^/, '').replace(/\$$/, '')
      : rule.matcher.source;
    // 片段扫描同样需要 d 标志：捕获组偏移必须来自 indices，不能靠字符串首次出现位置。
    const flags = new Set(rule.matcher.flags.split(''));
    flags.add('g');
    flags.add('d');
    const scanner = new RegExp(patternSource, [...flags].join(''));
    for (const match of source.matchAll(scanner)) {
      const token = String(match[groupIndex] || '');
      if (!token) continue;
      const indices = match.indices && match.indices[groupIndex];
      if (!indices) continue;
      hits.push({
        type: rule.type,
        pattern: rule.pattern,
        severity: rule.severity,
        span: { start: indices[0], end: indices[1] }
      });
    }
  }

  // 按起点升序；同起点按 severity（high > medium > low）与更精确（更短）span 取优。
  const rank = { high: 3, medium: 2, low: 1 };
  hits.sort((a, b) => a.span.start - b.span.start || (rank[b.severity] || 0) - (rank[a.severity] || 0));
  const unique = [];
  for (const hit of hits) {
    const prev = unique[unique.length - 1];
    if (prev && prev.span.start === hit.span.start) continue;
    unique.push(hit);
  }
  return unique;
}

module.exports = { listRules, matchKey, listAllRules, matchValue, matchEntry, scanRulesText };
