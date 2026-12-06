'use strict';

// M3 规则集抽取：可复用的规则元数据视图与长文本片段扫描 API。
// 零依赖 CommonJS；规则定义单一来源为 rules.js，本模块不复制规则。
// 安全契约：hits 不含原值字段，span 非枚举；不提供远程规则加载入口。

const rules = require('./rules');

const MASK = '********';

function listRuleMeta() {
  return rules.listAllRules();
}

// span 设为非枚举：JSON.stringify 只输出元数据与纯对象，不含任何原值内容。
function safeHit(hit) {
  const item = { type: hit.type, pattern: hit.pattern, severity: hit.severity };
  Object.defineProperty(item, 'span', {
    value: { start: hit.span.start, end: hit.span.end },
    enumerable: false,
    configurable: true
  });
  return item;
}

function scanText(text, options = {}) {
  const raw = rules.scanRulesText(text);
  const hits = raw.map(safeHit);
  return { matched: hits.length > 0, hits };
}

function maskText(text, options = {}) {
  const source = text === null || text === undefined ? '' : String(text);
  const hits = rules.scanRulesText(source);
  let masked = source;
  // 从后往前替换，避免前面的替换改变后面 span 的偏移。
  for (let i = hits.length - 1; i >= 0; i -= 1) {
    const { start, end } = hits[i].span;
    masked = masked.slice(0, start) + MASK + masked.slice(end);
  }
  return { text: masked, hits: hits.map(safeHit) };
}

module.exports = { listRuleMeta, scanText, maskText };
