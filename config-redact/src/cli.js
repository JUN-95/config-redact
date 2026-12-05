'use strict';

const fs = require('node:fs');
const path = require('node:path');
const rules = require('./rules');
const walk = require('./walk');
const render = require('./render');
const diff = require('./diff');

const BOOLEAN_FLAGS = new Set(['dry-run', 'show-original', 'force', 'list']);

function defaultIo() {
  return {
    out: { write: (s) => { process.stdout.write(String(s)); } },
    err: { write: (s) => { process.stderr.write(String(s)); } }
  };
}

function parseArgs(args) {
  const flags = {};
  const positional = [];
  const list = Array.isArray(args) ? args : [];

  for (let i = 0; i < list.length; i += 1) {
    const token = String(list[i]);
    if (!token.startsWith('--')) {
      positional.push(token);
      continue;
    }

    const eq = token.indexOf('=');
    const name = eq === -1 ? token.slice(2) : token.slice(2, eq);
    if (!name) return { error: `无效参数 ${token}` };

    if (BOOLEAN_FLAGS.has(name)) {
      if (eq === -1) {
        flags[name] = true;
      } else {
        const value = token.slice(eq + 1).toLowerCase();
        if (value !== 'true' && value !== 'false') return { error: `--${name} 只接受 true/false` };
        flags[name] = value === 'true';
      }
      continue;
    }

    const value = eq === -1 ? list[++i] : token.slice(eq + 1);
    if (value === undefined || String(value).startsWith('--')) {
      return { error: `--${name} 缺少参数值` };
    }
    flags[name] = String(value);
  }

  return { flags, positional };
}

function publicFindings(findings, showOriginal) {
  return findings.map((finding) => {
    const copy = { ...finding };
    if (showOriginal && finding.value !== undefined) copy.value = finding.value;
    if (!showOriginal) delete copy.value;
    return copy;
  });
}

function printTable(io, payload) {
  const rows = [
    ['PATH', 'LINE', 'KEY', 'MATCH'],
    ...payload.findings.map((f) => [f.path, f.line, f.key, f.matchBy || '-'])
  ];
  const widths = rows[0].map((_, col) => Math.max(...rows.map((row) => String(row[col]).length)));
  const line = (cells) => cells.map((cell, col) => String(cell).padEnd(widths[col])).join('  ');
  io.out.write(`FILE  ${payload.file}\n`);
  rows.forEach((row, index) => {
    io.out.write(`${line(row)}\n`);
    if (index === 0) io.out.write(`${widths.map((w) => '-'.repeat(w)).join('  ')}\n`);
  });
  if (!payload.findings.length) io.out.write('(no findings)\n');
}

async function scan(positionals, flags, io, options) {
  const file = positionals[0];
  if (!file) throw new Error('scan 缺少 <file> 参数');
  if (positionals.length > 1) throw new Error(`scan 参数过多：${positionals.slice(1).join(' ')}`);

  const format = flags.format || 'table';
  if (format !== 'json' && format !== 'table') {
    throw new Error(`--format 仅支持 json|table，收到 ${format}`);
  }

  const showOriginal = flags['show-original'] === true;
  if (showOriginal) {
    io.err.write('警告：--show-original 会把敏感原值写入 stdout，请勿重定向到日志或共享输出。\n');
  }

  const scanned = walk.readAndWalk(file, options);
  const payload = {
    file: path.resolve(String(file)),
    format: scanned.format,
    findings: publicFindings(scanned.findings, showOriginal),
    count: scanned.findings.length,
    warnings: scanned.warnings
  };

  if (format === 'json') {
    io.out.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else {
    printTable(io, payload);
  }
  return payload.count > 0 ? 1 : 0;
}

async function apply(positionals, flags, io, options) {
  const file = positionals[0];
  if (!file) throw new Error('apply 缺少 <file> 参数');
  if (positionals.length > 1) throw new Error(`apply 参数过多：${positionals.slice(1).join(' ')}`);
  if (flags['show-original']) {
    throw new Error('--show-original 仅用于 scan，apply 拒绝输出原值');
  }

  const dryRun = flags['dry-run'] === true;
  const out = flags.out ? path.resolve(String(flags.out)) : null;
  if (!dryRun && !out) {
    throw new Error('apply 必须指定 --out <file> 或 --dry-run（禁止默认写回原文件）');
  }
  if (out && fs.existsSync(out) && !flags.force) {
    throw new Error(`输出文件已存在，拒绝覆盖：${out}（如需覆盖请显式传 --force）`);
  }

  const result = render.redactFile(file, options);
  if (dryRun) {
    io.out.write(diff.unifiedDiff(file, result));
    return 0;
  }

  fs.writeFileSync(out, result.redactedText, 'utf8');
  io.out.write(`已写入 ${out}（${result.findings.length} 处命中已遮盖）\n`);
  io.err.write('提示：建议用 --out 写文件；重定向 stdout 可能被日志采集。\n');
  return 0;
}

async function rulesList(positionals, flags, io) {
  if (!flags.list) throw new Error('rules 子命令需要 --list');
  if (positionals.length) throw new Error(`rules 不接受位置参数：${positionals.join(' ')}`);
  const list = rules.listAllRules();
  io.out.write(`${JSON.stringify({ rules: list, count: list.length }, null, 2)}\n`);
  return 0;
}

async function run(args, io, options = {}) {
  const target = io || defaultIo();
  try {
    const list = Array.isArray(args) ? args : [];
    const command = list[0];
    const parsed = parseArgs(list.slice(1));
    if (parsed.error) throw new Error(parsed.error);

    if (command === 'scan') return await scan(parsed.positional, parsed.flags, target, options);
    if (command === 'apply') return await apply(parsed.positional, parsed.flags, target, options);
    if (command === 'rules') return await rulesList(parsed.positional, parsed.flags, target);
    throw new Error(`未知命令 ${command || '(空)'}；可用：scan / apply / rules`);
  } catch (error) {
    target.err.write(`错误：${error && error.message ? error.message : String(error)}\n`);
    return 2;
  }
}

module.exports = { run };
