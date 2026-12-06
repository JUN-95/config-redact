'use strict';

// 日志读取器：JSON Lines + 正则可解析纯文本。
// 只读：本模块绝不写回原文件。每条记录携带绝对路径与 1-based 行号。
// 坏行放行：tsStatus=unknown + raw 保留，不丢弃、不臆测字段。
// 反例纪律（Plan/14 §3.2）：真实 VMware 日志无稳定 level 列，方括号多为 PID，
// 因此 level 留空、traceId 只按显式 [trace=...] / trace=... 提取。

const fs = require('node:fs');
const path = require('node:path');
const ts = require('../ts');

// 行首时间戳：ISO 8601（带 T，可带 Z/±HH:MM 或无偏移）/ epoch 秒毫秒 / 无偏移 "YYYY-MM-DD HH:MM:SS"。
const TEXT_TS_RE = /^(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?|\d{10,13})\s+([\s\S]*)$/;
const LEVEL_RE = /\b(TRACE|DEBUG|INFO|NOTICE|WARN|WARNING|ERROR|FATAL|CRITICAL)\b/i;
const TRACE_EQ_RE = /(?:^|[\s\[])trace[=:]\s*([A-Za-z0-9._-]+)\]?/i;
const TRACE_BRACKET_RE = /^\[trace[=:]\s*([A-Za-z0-9._-]+)\]/i;

function detectKind(firstLine) {
  if (firstLine === null || firstLine === undefined) return 'text';
  return /^\s*\{/.test(String(firstLine)) ? 'jsonl' : 'text';
}

function firstOf(obj, names) {
  for (const name of names) {
    if (obj && Object.prototype.hasOwnProperty.call(obj, name) && obj[name] !== null && obj[name] !== undefined) {
      return obj[name];
    }
  }
  return undefined;
}

function blankEntry(meta) {
  return {
    ts: null,
    epoch: null,
    service: '',
    level: '',
    traceId: '',
    message: '',
    raw: '',
    source: path.resolve(String(meta.source || '')),
    line: Number(meta.line) || 0,
    tsStatus: 'unknown',
    note: undefined
  };
}

function parseJsonLine(line, meta) {
  const entry = blankEntry(meta);
  entry.raw = String(line);
  let obj;
  try {
    obj = JSON.parse(String(line));
  } catch (e) {
    return entry;
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return entry;

  const tsValue = firstOf(obj, ['ts', 'timestamp', 'time', '@timestamp']);
  const parsed = ts.parseTimestamp(tsValue);
  if (parsed) {
    entry.ts = parsed.iso;
    entry.epoch = parsed.epoch;
    entry.tsStatus = 'ok';
    entry.note = parsed.note;
  }

  const service = firstOf(obj, ['service', 'svc', 'source', 'logger']);
  if (typeof service === 'string') entry.service = service;
  const level = firstOf(obj, ['level', 'severity', 'lvl']);
  if (typeof level === 'string') entry.level = level;
  const traceId = firstOf(obj, ['traceId', 'trace_id', 'trace', 'requestId']);
  if (traceId !== undefined) entry.traceId = String(traceId);
  const message = firstOf(obj, ['message', 'msg', 'text']);
  if (message !== undefined) entry.message = typeof message === 'string' ? message : JSON.stringify(message);
  return entry;
}

function parseTextLine(line, meta) {
  const entry = blankEntry(meta);
  entry.raw = String(line);
  const m = TEXT_TS_RE.exec(entry.raw);
  if (!m) return entry;

  const parsed = ts.parseTimestamp(m[1]);
  if (!parsed) return entry;
  entry.ts = parsed.iso;
  entry.epoch = parsed.epoch;
  entry.tsStatus = 'ok';
  entry.note = parsed.note;

  let message = m[2];
  const bracket = TRACE_BRACKET_RE.exec(message);
  if (bracket) {
    entry.traceId = bracket[1];
    message = message.slice(bracket[0].length).trim();
  } else {
    const eq = TRACE_EQ_RE.exec(message);
    if (eq) {
      entry.traceId = eq[1];
      message = (message.slice(0, eq.index) + message.slice(eq.index + eq[0].length)).replace(/\s{2,}/g, ' ').trim();
    }
  }
  const level = LEVEL_RE.exec(message);
  if (level) {
    entry.level = level[1].toUpperCase();
    message = (message.slice(0, level.index) + message.slice(level.index + level[0].length)).replace(/\s{2,}/g, ' ').trim();
  }
  entry.message = message;
  return entry;
}

function readJsonLines(filePath, options = {}) {
  const absolute = path.resolve(String(filePath));
  const text = fs.readFileSync(absolute, 'utf8');
  const entries = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    entries.push(parseJsonLine(line, { source: absolute, line: i + 1 }));
  });
  return entries;
}

function readText(filePath, options = {}) {
  const absolute = path.resolve(String(filePath));
  const text = fs.readFileSync(absolute, 'utf8');
  const entries = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    entries.push(parseTextLine(line, { source: absolute, line: i + 1 }));
  });
  return entries;
}

// 惰性逐行生成器：分块读取，内存占用不随文件大小线性增长。
// 只读：用 fs.openSync + Buffer 解析，不依赖 readline 的异步流，便于同步生成器消费。
function* iterLines(filePath, options = {}) {
  const absolute = path.resolve(String(filePath));
  const chunkSize = Number(options.chunkSize) || 64 * 1024;
  const buf = Buffer.allocUnsafe(chunkSize);
  const fd = fs.openSync(absolute, 'r');
  let carry = '';
  let lineNo = 0;
  try {
    let bytes;
    while ((bytes = fs.readSync(fd, buf, 0, chunkSize, null)) > 0) {
      carry += buf.subarray(0, bytes).toString('utf8');
      let nl;
      while ((nl = carry.indexOf('\n')) !== -1) {
        const raw = carry.slice(0, nl).replace(/\r$/, '');
        carry = carry.slice(nl + 1);
        lineNo += 1;
        if (!raw.trim()) continue;
        yield { raw, line: lineNo };
      }
    }
    if (carry.trim()) {
      lineNo += 1;
      yield { raw: carry.replace(/\r$/, ''), line: lineNo };
    }
  } finally {
    fs.closeSync(fd);
  }
}

function* readEntries(filePath, options = {}) {
  const absolute = path.resolve(String(filePath));
  let firstSeen = false;
  let kind = 'text';
  for (const item of iterLines(absolute, options)) {
    if (!firstSeen) {
      kind = detectKind(item.raw);
      firstSeen = true;
    }
    const parse = kind === 'jsonl' ? parseJsonLine : parseTextLine;
    yield parse(item.raw, { source: absolute, line: item.line });
  }
}

module.exports = { detectKind, parseJsonLine, parseTextLine, readJsonLines, readText, readEntries, iterLines };
