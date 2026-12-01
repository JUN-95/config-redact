'use strict';

/**
 * 渲染 table / json 两种报告。
 *
 * 契约（PROMPT.md §7/§10，TECH.md §5/§8）:
 * - render(report, { format:'table'|'json', showValues:boolean }): string
 * - stdout 只输出结构化结果；警告、进度、人工提示一律走 stderr
 * - 疑似密钥值无论 showValues 一律掩码
 *
 * @decision DEC-RPT-1 报告只输出 valueHash，不输出任何原始值：
 *   密钥不泄露在结构上得到保证，而非依赖渲染层临时判断
 */
function renderTable(report) {
  const lines = [];
  lines.push('STATUS'.padEnd(12) + 'KEY'.padEnd(28) + 'ENV  CI   CLOUD  HASH');
  lines.push('-'.repeat(72));

  for (const item of report.items || []) {
    const p = item.presence || {};
    const mark = (v) => (v ? 'Y' : '-');
    const hash = (item.valueHash && (item.valueHash.env || item.valueHash.ci || item.valueHash.cloud)) || '';
    lines.push(
      String(item.status).padEnd(12) +
      String(item.key).padEnd(28) +
      `${mark(p.env)}    ${mark(p.ci)}    ${mark(p.cloud)}     ${hash}`,
    );
  }

  const counts = (report.summary && report.summary.countByStatus) || {};
  const parts = Object.entries(counts).map(([status, count]) => `${status}=${count}`);
  lines.push('-'.repeat(72));
  lines.push(`总计 ${(report.items || []).length} 项${parts.length ? '：' + parts.join(' ') : ''}`);
  return lines.join('\n');
}

/**
 * @decision DEC-RPT-2 报告中的 sources 剥离 values：
 *   上游 EnvSource 必须保留明文供哈希，报告层只保留元信息，结构上杜绝明文外泄。
 */
function sanitizeReport(report) {
  const sources = (report.sources || []).map((source) => {
    const copy = { ...source };
    delete copy.values;
    return copy;
  });
  return { ...report, sources };
}

function render(report, options = {}) {
  const safe = sanitizeReport(report || {});
  const format = options.format || 'table';
  if (format === 'json') {
    return JSON.stringify(safe, null, 2);
  }
  return renderTable(safe);
}

module.exports = { render };

