'use strict';

/**
 * 渲染 table / json 两种报告。
 *
 * 契约（PROMPT.md §7/§10，TECH.md §5/§8）:
 * - render(report, { format:'table'|'json'|'markdown', showValues:boolean, safeErrors:boolean }): string
 * - stdout 只输出结构化结果；警告、进度、人工提示一律走 stderr
 * - 疑似密钥值无论 showValues 一律掩码
 *
 * @decision DEC-RPT-1 报告只输出 valueHash，不输出任何原始值：
 *   密钥不泄露在结构上得到保证，而非依赖渲染层临时判断
 */
const BUILTIN_TYPES = ['env', 'ci', 'cloud'];

/**
 * @decision DEC-M3-4 渲染列按来源动态扩展：内置三列排前保证默认输出逐字不变；
 *   插件来源类型按出现顺序追加，避免为新来源改渲染分支。
 */
function sourceTypes(report) {
  const seen = new Set((report.sources || []).map((s) => s.type).filter(Boolean));
  return [...BUILTIN_TYPES.filter((t) => seen.has(t)), ...[...seen].filter((t) => !BUILTIN_TYPES.includes(t))];
}

function renderTable(report) {
  const lines = [];
  const types = sourceTypes(report);
  const extra = types.filter((t) => !BUILTIN_TYPES.includes(t));
  const head = 'STATUS'.padEnd(12) + 'KEY'.padEnd(28) + 'ENV  CI   CLOUD  HASH' +
    extra.map((t) => '  ' + t.toUpperCase()).join('');
  lines.push(head);
  lines.push('-'.repeat(72));

  for (const item of report.items || []) {
    const p = item.presence || {};
    const mark = (v) => (v ? 'Y' : '-');
    const hashes = item.valueHash || {};
    const hash = hashes.env || hashes.cloud || hashes.ci || extra.map((t) => hashes[t]).find(Boolean) || '';
    lines.push(
      String(item.status).padEnd(12) +
      String(item.key).padEnd(28) +
      `${mark(p.env)}    ${mark(p.ci)}    ${mark(p.cloud)}     ${hash}` +
      extra.map((t) => `  ${mark(p[t])}`).join(''),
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
function sanitizeReport(report, options = {}) {
  const sources = (report.sources || []).map((source) => {
    const copy = { ...source };
    delete copy.values;
    if (options.deterministic) delete copy.readAt;
    if (options.safeErrors && Array.isArray(copy.errors)) {
      copy.errors = copy.errors.map((error) => {
        const safe = { ...error };
        delete safe.message;
        return safe;
      });
    }
    return copy;
  });
  const safe = { ...report, sources };
  if (options.deterministic) delete safe.generatedAt;
  return safe;
}

function escapeCell(value) {
  return String(value == null ? '' : value).replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ');
}

/**
 * @decision DEC-RPT-3 markdown 不输出时间戳与 errors.message，且只列非 ok 项：
 *   PR 评论需可直接粘贴、可重复，且云 CLI stderr 可能含密钥。
 */
function renderMarkdown(report) {
  const items = (report.items || []).filter((item) => item.status !== 'ok');
  const counts = (report.summary && report.summary.countByStatus) || {};
  const sources = report.sources || [];
  const failedSources = sources.filter((source) => source.status === 'failed' || source.status === 'timeout');
  const lines = ['## envdrift 环境变量漂移检查', ''];

  if (items.length === 0 && failedSources.length === 0) {
    lines.push('✅ 未发现环境变量漂移。');
  } else {
    lines.push(`❌ 发现 ${items.length} 项漂移${failedSources.length ? `，${failedSources.length} 个来源异常` : ''}。`);
  }
  lines.push('');
  const stats = Object.keys(counts).sort().map((status) => `${status}=${counts[status]}`).join('  ');
  lines.push(stats ? `统计：${stats}` : '统计：无');
  lines.push('');

  if (items.length > 0) {
    const types = sourceTypes(report);
    const extra = types.filter((t) => !BUILTIN_TYPES.includes(t));
    const colHead = extra.map((t) => ` ${escapeCell(t)} |`).join('');
    const colSep = extra.map(() => ' --- |').join('');
    lines.push(`| 状态 | 变量 | env | ci | cloud |${colHead} 哈希 |`);
    lines.push(`| --- | --- | --- | --- | --- |${colSep} --- |`);
    for (const item of items) {
      const p = item.presence || {};
      const hashes = item.valueHash || {};
      const hash = hashes.env || hashes.cloud || hashes.ci || extra.map((t) => hashes[t]).find(Boolean) || '';
      const cells = extra.map((t) => ` ${p[t] ? 'Y' : '-'} |`).join('');
      lines.push(`| ${escapeCell(item.status)} | ${escapeCell(item.key)} | ${p.env ? 'Y' : '-'} | ${p.ci ? 'Y' : '-'} | ${p.cloud ? 'Y' : '-'} |${cells} ${escapeCell(hash)} |`);
    }
    lines.push('');
  }
  lines.push('### 来源状态', '');
  for (const source of sources) {
    const reasons = (source.errors || []).map((error) => error.reason).filter(Boolean).join(',');
    lines.push(`- ${escapeCell(source.name || source.type)}: ${source.status || 'ok'}${reasons ? ` (${reasons})` : ''}`);
  }
  lines.push('', '<!-- envdrift generated -->');
  return lines.join('\n');
}

function render(report, options = {}) {
  const format = options.format || 'table';
  const safeErrors = format === 'markdown' || !!options.safeErrors;
  const safe = sanitizeReport(report || {}, { safeErrors, deterministic: !!options.deterministic });
  if (format === 'json') {
    return JSON.stringify(safe, null, 2);
  }
  if (format === 'markdown') {
    return renderMarkdown(safe);
  }
  return renderTable(safe);
}

module.exports = { render };

