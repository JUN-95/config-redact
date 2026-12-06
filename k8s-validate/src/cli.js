'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { splitDocuments, parseManifest } = require('./parse');
const { checkRequired } = require('./builtin');
const { defaultRules, loadRules, applyRules } = require('./policy');
const { emitMd, emitJson } = require('./report');

const BOOLEAN_FLAGS = new Set(['print-default']);

function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      positionals.push(arg);
      continue;
    }
    const key = arg.slice(2);
    if (BOOLEAN_FLAGS.has(key)) {
      flags[key] = true;
      continue;
    }
    if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) {
      throw new Error(`--${key} 缺少参数`);
    }
    flags[key] = argv[++i];
  }
  return { positionals, flags };
}

// 极简 YAML 语法哨兵：只检测明显的结构错误（如未闭合的 [ / {），不做完整解析。
function looksMalformed(lines) {
  for (const line of lines) {
    if (/^\s*(kind|apiVersion):\s*[\[{][^\]}]*$/.test(line)) return true;
  }
  return false;
}

function validateOne(filePath, rules) {
  const text = fs.readFileSync(filePath, 'utf8');
  const docs = splitDocuments(text);
  const findings = [];
  const warnings = [];
  let checked = 0;

  for (const doc of docs) {
    if (looksMalformed(doc.lines)) {
      warnings.push({ code: 'parse-error', docIndex: doc.docIndex, line: doc.startLine, message: '文档语法错误，已跳过该文档' });
      continue;
    }
    const manifest = parseManifest(doc);
    if (!manifest) continue; // 非 K8s YAML，Plan/18 实测要求跳过
    checked++;
    findings.push(...checkRequired(manifest));
    findings.push(...applyRules(manifest, rules));
  }

  return {
    file: filePath,
    findings,
    warnings,
    checked,
    counts: { total: findings.length, documents: checked }
  };
}

async function run(argv, io) {
  const out = io && io.out ? io.out : { write() {} };
  const err = io && io.err ? io.err : { write() {} };

  let positionals, flags;
  try {
    ({ positionals, flags } = parseArgs(argv));
  } catch (error) {
    err.write(`${error.message}\n`);
    return 2;
  }

  // rules --print-default：输出默认规则集，不加载脚本。
  if (positionals[0] === 'rules') {
    if (!flags['print-default']) {
      err.write('rules 子命令仅支持 --print-default\n');
      return 2;
    }
    out.write(JSON.stringify(defaultRules(), null, 2) + '\n');
    return 0;
  }

  const format = flags.format || 'md';
  if (format !== 'md' && format !== 'json') {
    err.write(`--format 仅支持 md|json，收到 ${format}\n`);
    return 2;
  }
  if (!positionals.length) {
    err.write('缺少 <file|dir> 参数\n');
    return 2;
  }

  let rules;
  try {
    rules = flags.rules ? loadRules(flags.rules) : defaultRules();
  } catch (error) {
    err.write(`${error.message}（可用 rules --print-default 生成模板）\n`);
    return 2;
  }

  const target = path.resolve(positionals[0]);
  if (!fs.existsSync(target)) {
    err.write(`路径不存在：${target}\n`);
    return 2;
  }

  let stat;
  try {
    stat = fs.statSync(target);
  } catch (error) {
    err.write(`无法读取路径：${error.message}\n`);
    return 2;
  }

  if (stat.isDirectory()) {
    const files = fs.readdirSync(target)
      .filter((name) => /\.ya?ml$/i.test(name))
      .map((name) => path.join(target, name))
      .filter((f) => fs.statSync(f).isFile());
    const results = [];
    const allFindings = [];
    const allWarnings = [];
    for (const file of files) {
      try {
        const r = validateOne(file, rules);
        results.push(r);
        allFindings.push(...r.findings.map((f) => ({ ...f, file })));
        allWarnings.push(...r.warnings.map((w) => ({ ...w, file })));
      } catch (error) {
        allWarnings.push({ code: 'file-error', file, message: error.message });
        results.push({ file, findings: [], warnings: [{ code: 'file-error' }], counts: { total: 0 } });
      }
    }
    const report = {
      file: target,
      files: results,
      findings: allFindings,
      warnings: allWarnings,
      counts: { total: allFindings.length, files: files.length },
      summary: { files: files.length, totalFindings: allFindings.length, failures: allWarnings.length }
    };
    out.write(format === 'json' ? emitJson(report) : emitMd(report));
    // 有违规优先 1；无违规但有读取失败/语法错误 → 2（与 README 退出码契约一致，BUG-8）。
    return allFindings.length ? 1
      : (allWarnings.some((w) => w.code === 'file-error' || w.code === 'parse-error') ? 2 : 0);
  }

  try {
    const report = validateOne(target, rules);
    out.write(format === 'json' ? emitJson(report) : emitMd(report));
    // 语法错误文档被跳过时必须给出非 0 退出码，不能报"未发现问题"后退出 0（BUG-8）。
    return report.findings.length ? 1
      : (report.warnings.some((w) => w.code === 'parse-error') ? 2 : 0);
  } catch (error) {
    err.write(`${error.message}\n`);
    return 2;
  }
}

module.exports = { run, parseArgs, validateOne };
