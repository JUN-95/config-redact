'use strict';

const fs = require('node:fs');
const path = require('node:path');
const rules = require('./rules');
const walk = require('./walk');
const render = require('./render');
const diff = require('./diff');

const BOOLEAN_FLAGS = new Set(['dry-run', 'show-original', 'force', 'list']);

// M2 批量目录：只枚举顶层已知扩展名的普通文件，不递归（--out 目录可能位于源目录内）。
const BATCH_EXTENSIONS = new Set(['.env', '.json', '.yaml', '.yml', '.toml']);

function isDirectory(target) {
  try {
    return fs.statSync(path.resolve(String(target))).isDirectory();
  } catch (error) {
    return false;
  }
}

function listBatchFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && BATCH_EXTENSIONS.has(path.extname(entry.name).toLowerCase()))
    .map((entry) => path.join(dir, entry.name))
    .sort();
}

// 失败原因只用错误码，绝不回显 error.message（可能含源文件片段/原值）。
function safeReason(error) {
  const message = error && error.message ? String(error.message) : '';
  if (message.includes('JSON 解析失败')) return 'parse-failed';
  if (message.includes('不支持的扩展名')) return 'unsupported-format';
  return 'read-failed';
}

// 目录扫描：有命中优先退出 1；无命中但有失败退出 2；全干净退出 0。
// 红灯测试明确「批量有命中应退出 1」，故命中优先于失败。
function batchExitCode(summary, dryRun) {
  if (dryRun) return 0;
  if (summary.withFindings > 0) return 1;
  if (summary.failed > 0) return 2;
  return 0;
}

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

function printBatchTable(io, payload) {
  io.out.write(`DIR  ${payload.dir}\n`);
  payload.files.forEach((entry) => {
    printTable(io, entry);
    io.out.write('\n');
  });
  payload.failures.forEach((failure) => {
    io.out.write(`FAILED  ${failure.file}  [${failure.reason}]\n`);
  });
  const s = payload.summary;
  io.out.write(`SUMMARY  total=${s.total}  withFindings=${s.withFindings}  failed=${s.failed}\n`);
}

async function scanDirectory(positionals, flags, io, options) {
  const dir = path.resolve(String(positionals[0]));
  if (positionals.length > 1) throw new Error(`scan 参数过多：${positionals.slice(1).join(' ')}`);

  const format = flags.format || 'json';
  if (format !== 'json' && format !== 'table') {
    throw new Error(`--format 仅支持 json|table，收到 ${format}`);
  }
  const showOriginal = flags['show-original'] === true;
  if (showOriginal) {
    io.err.write('警告：--show-original 会把敏感原值写入 stdout，请勿重定向到日志或共享输出。\n');
  }

  const files = [];
  const failures = [];
  for (const file of listBatchFiles(dir)) {
    try {
      const scanned = walk.readAndWalk(file, options);
      files.push({
        file: path.resolve(file),
        format: scanned.format,
        findings: publicFindings(scanned.findings, showOriginal),
        count: scanned.findings.length,
        warnings: scanned.warnings
      });
    } catch (error) {
      failures.push({ file: path.resolve(file), reason: safeReason(error) });
    }
  }

  const payload = {
    dir,
    files,
    failures,
    summary: {
      total: files.length,
      withFindings: files.filter((f) => f.count > 0).length,
      failed: failures.length
    }
  };

  if (format === 'json') {
    io.out.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else {
    printBatchTable(io, payload);
  }
  if (failures.length) {
    io.err.write(`批量扫描完成：${failures.length} 个文件失败，已跳过并继续处理其余文件。\n`);
  }
  return batchExitCode(payload.summary, false);
}

async function scan(positionals, flags, io, options) {
  const file = positionals[0];
  if (!file) throw new Error('scan 缺少 <file> 参数');
  if (isDirectory(file)) return await scanDirectory(positionals, flags, io, options);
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

async function applyDirectory(positionals, flags, io, options) {
  const dir = path.resolve(String(positionals[0]));
  if (positionals.length > 1) throw new Error(`apply 参数过多：${positionals.slice(1).join(' ')}`);
  if (flags['show-original']) {
    throw new Error('--show-original 仅用于 scan，apply 拒绝输出原值');
  }

  const dryRun = flags['dry-run'] === true;
  const out = flags.out ? path.resolve(String(flags.out)) : null;
  // 目录模式拒绝提示必须针对目录，不复用单文件错误文案；校验失败时绝不创建输出目录。
  if (!dryRun && !out) {
    throw new Error('目录模式 apply 必须指定 --out <目录> 或 --dry-run（禁止写回源目录）');
  }
  if (!dryRun && out === dir) {
    throw new Error('目录模式 apply 的 --out 不能等于源目录，请使用独立输出目录');
  }

  const files = [];
  const failures = [];
  let written = 0;

  for (const file of listBatchFiles(dir)) {
    const target = out ? path.join(out, path.basename(file)) : null;
    try {
      if (!dryRun && fs.existsSync(target) && !flags.force) {
        throw new Error('OUTPUT_EXISTS');
      }
      const result = render.redactFile(file, options);
      const entry = {
        file: path.resolve(file),
        format: result.format,
        count: result.findings.length,
        warnings: result.warnings
      };
      if (dryRun) {
        entry.diff = diff.unifiedDiff(file, result);
      } else {
        fs.mkdirSync(out, { recursive: true });
        fs.writeFileSync(target, result.redactedText, 'utf8');
        entry.out = path.resolve(target);
        written += 1;
      }
      files.push(entry);
    } catch (error) {
      // 用户裁决：局部失败不整批中止，失败原因只用错误码，绝不回显原值。
      failures.push({
        file: path.resolve(file),
        reason: error && error.message === 'OUTPUT_EXISTS' ? 'output-exists' : safeReason(error)
      });
    }
  }

  const payload = {
    dir,
    out,
    dryRun,
    files,
    failures,
    summary: {
      total: files.length,
      withFindings: files.filter((f) => f.count > 0).length,
      failed: failures.length,
      written
    }
  };

  io.out.write(`${JSON.stringify(payload, null, 2)}\n`);
  if (!dryRun) {
    io.err.write('提示：批量 apply 只写入 --out 目录，源文件保持不变；重定向 stdout 可能被日志采集。\n');
  }
  if (failures.length) {
    io.err.write(`批量处理完成：${failures.length} 个文件失败，已跳过并继续处理其余文件。\n`);
  }
  return batchExitCode(payload.summary, dryRun);
}

async function apply(positionals, flags, io, options) {
  const file = positionals[0];
  if (!file) throw new Error('apply 缺少 <file> 参数');
  if (isDirectory(file)) return await applyDirectory(positionals, flags, io, options);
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
