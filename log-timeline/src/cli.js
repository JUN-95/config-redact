'use strict';

// CLI 入口：只读合并多份日志 → 单一时间线。
// 参数：<file>... [--from ISO] [--to ISO] [--trace ID] [--timezone Z|±HH:MM]
//       [--format md|csv|json] [--redact] [--show-values]
// 退出码：0 成功；1 全部行无法解析；2 输入/环境错误。
// 安全：默认对 message/raw 做 rulekit.maskText 遮盖；--show-values 才输出原值并警告。

const fs = require('node:fs');
const path = require('node:path');
const readers = require('./readers');
const ts = require('./ts');
const merge = require('./merge');
const group = require('./group');
const emit = require('./emit');
const rulekit = require('../../config-redact/src/rulekit');

const BOOLEAN_FLAGS = new Set(['show-values', 'redact']);
const VALUE_FLAGS = new Set(['from', 'to', 'trace', 'timezone', 'format']);

function parseArgs(argv) {
  const files = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (typeof arg !== 'string') throw new Error(`非法参数：${String(arg)}`);
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      if (BOOLEAN_FLAGS.has(key)) {
        flags[key] = true;
      } else if (VALUE_FLAGS.has(key)) {
        if (i + 1 >= argv.length) throw new Error(`--${key} 缺少参数`);
        flags[key] = argv[++i];
      } else {
        throw new Error(`未知参数：${arg}`);
      }
    } else {
      files.push(arg);
    }
  }
  return { files, flags };
}

function redactEntry(entry) {
  const message = rulekit.maskText(entry.message || '').text;
  const raw = rulekit.maskText(entry.raw || '').text;
  return Object.assign({}, entry, { message, raw });
}

async function run(argv, io) {
  const out = io && io.out ? io.out : process.stdout;
  const err = io && io.err ? io.err : process.stderr;
  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (e) {
    err.write(`${e.message}\n`);
    return 2;
  }

  const { files, flags } = parsed;
  if (!files.length) {
    err.write('用法：logline <file>... [--from ISO] [--to ISO] [--trace ID] [--timezone Z|±HH:MM] [--format md|csv|json] [--show-values]\n');
    return 2;
  }
  const format = flags.format || 'md';
  if (!['md', 'csv', 'json'].includes(format)) {
    err.write(`--format 仅支持 md|csv|json，收到 ${format}\n`);
    return 2;
  }
  let timezone = flags.timezone || 'Z';
  try {
    // 借用 formatEpoch 的时区校验，不输出时间值。
    ts.formatEpoch(Date.UTC(2020, 0, 1), timezone);
  } catch (e) {
    err.write(`${e.message}\n`);
    return 2;
  }

  const showValues = flags['show-values'] === true;
  if (showValues) {
    err.write('警告：--show-values 会把日志中的敏感原值写入 stdout，请勿重定向到日志或共享输出。\n');
  }

  const entriesByFile = [];
  const warnings = [];
  for (const file of files) {
    const absolute = path.resolve(String(file));
    if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) {
      warnings.push({ code: 'file-missing', file: absolute });
      err.write(`文件不存在或不可读，已跳过：${absolute}\n`);
      continue;
    }
    let entries;
    try {
      entries = readers.readEntries(absolute);
    } catch (e) {
      warnings.push({ code: 'read-failed', file: absolute, reason: e.code || 'error' });
      err.write(`读取失败，已跳过：${absolute}（${e.code || 'error'}）\n`);
      continue;
    }
    entriesByFile.push(entries);
  }

  if (!entriesByFile.length) {
    err.write('所有输入文件均不可用，未产出结果。\n');
    return 2;
  }

  let timeline = merge.mergeEntries(entriesByFile, { timezone });
  timeline.warnings = timeline.warnings.concat(warnings);
  timeline = group.filterTimeline(timeline, {
    from: flags.from,
    to: flags.to,
    trace: flags.trace,
    timezone
  });
  // 时区归一：输出 ts 换到目标时区（内部排序仍按 UTC epoch，不受影响）。
  timeline.entries = timeline.entries.map((e) => {
    if (e.tsStatus !== 'ok' || !Number.isFinite(e.epoch)) return e;
    const shifted = Object.assign({}, e, { ts: ts.formatEpoch(e.epoch, timezone) });
    return showValues ? shifted : redactEntry(shifted);
  });
  timeline.range = {
    from: timeline.entries.find((e) => e.tsStatus === 'ok')?.ts || null,
    to: [...timeline.entries].reverse().find((e) => e.tsStatus === 'ok')?.ts || null
  };

  const allUnknown = timeline.entries.length > 0 && timeline.entries.every((e) => e.tsStatus === 'unknown');
  const emitter = format === 'md' ? emit.emitMd : (format === 'csv' ? emit.emitCsv : emit.emitJson);
  out.write(emitter(timeline, { timezone }));
  return allUnknown ? 1 : 0;
}

module.exports = { run };
