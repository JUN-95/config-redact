'use strict';

// 输出层：md / csv / json。
// 安全：所有可能含敏感值的字段（message/raw）由 CLI 在传入前统一脱敏；
// 本模块只做格式化与转义，不再读取原文件。
// 转义：md 表格转义 | 与换行；CSV 按 RFC4180 处理逗号、引号与换行。

function cell(value) {
  const s = value === null || value === undefined ? '' : String(value);
  return s.replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
}

function emitMd(timeline, options = {}) {
  const lines = [];
  const assumed = (timeline.warnings || []).filter((w) => w.code === 'assumed-utc');
  if (assumed.length) {
    lines.push('> 时间假设：部分时间戳未带时区偏移，已按 UTC 解析（assumed-utc）。');
    lines.push('');
  }
  lines.push('| TIME | SERVICE | LEVEL | TRACE | SOURCE | LINE | MESSAGE |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- |');
  for (const e of timeline.entries || []) {
    lines.push(`| ${cell(e.ts || '(unknown)')} | ${cell(e.service)} | ${cell(e.level)} | ${cell(e.traceId)} | ${cell(e.source)} | ${cell(e.line)} | ${cell(e.message)} |`);
  }
  const unknown = (timeline.entries || []).filter((e) => e.tsStatus === 'unknown');
  if (unknown.length) {
    lines.push('');
    lines.push(`## 无法解析时间戳（${unknown.length} 条，未丢弃）`);
    lines.push('');
    lines.push('| SOURCE | LINE | RAW |');
    lines.push('| --- | --- | --- |');
    for (const e of unknown) {
      lines.push(`| ${cell(e.source)} | ${cell(e.line)} | ${cell(e.raw)} |`);
    }
  }
  return lines.join('\n') + '\n';
}

function csvCell(value) {
  const s = value === null || value === undefined ? '' : String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function emitCsv(timeline, options = {}) {
  const rows = [['ts', 'service', 'level', 'traceId', 'source', 'line', 'tsStatus', 'message']];
  for (const e of timeline.entries || []) {
    rows.push([e.ts, e.service, e.level, e.traceId, e.source, e.line, e.tsStatus, e.message]);
  }
  return rows.map((row) => row.map(csvCell).join(',')).join('\n') + '\n';
}

function emitJson(timeline, options = {}) {
  return JSON.stringify(timeline, null, 2) + '\n';
}

module.exports = { emitMd, emitCsv, emitJson };
