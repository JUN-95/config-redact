'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { loadPlan, validatePlan, normalizePlan } = require('./plan');
const { countChanges } = require('./classify');
const { detectRisks } = require('./risk');
const { emitMd, emitJson } = require('./report');

const BOOLEAN_FLAGS = new Set(['stdin']);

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

async function run(argv, io, options = {}) {
  const out = io && io.out ? io.out : { write() {} };
  const err = io && io.err ? io.err : { write() {} };

  let positionals, flags;
  try {
    ({ positionals, flags } = parseArgs(argv));
  } catch (error) {
    err.write(`${error.message}\n`);
    return 2;
  }

  const format = flags.format || 'md';
  if (format !== 'md' && format !== 'json') {
    err.write(`--format 仅支持 md|json，收到 ${format}\n`);
    return 2;
  }

  if (positionals.length > 1) {
    err.write(`参数过多：${positionals.slice(1).join(' ')}\n`);
    return 2;
  }

  let plan;
  let source;
  try {
    if (flags.stdin) {
      if (positionals.length) {
        err.write('--stdin 模式不接受文件参数\n');
        return 2;
      }
      const text = options.stdinText
        ? options.stdinText()
        : fs.readFileSync(0, 'utf8');
      if (!text || !String(text).trim()) {
        err.write('--stdin 输入为空\n');
        return 2;
      }
      try {
        plan = JSON.parse(text);
      } catch (error) {
        err.write(`--stdin JSON 解析失败：${error.message}\n`);
        return 2;
      }
      source = '(stdin)';
    } else {
      if (!positionals.length) {
        err.write('缺少 plan 文件参数（或用 --stdin）\n');
        return 2;
      }
      const file = positionals[0];
      source = path.resolve(file);
      plan = loadPlan(file, { terraformPath: flags.terraform });
    }
    validatePlan(plan);
  } catch (error) {
    err.write(`${error && error.message ? error.message : String(error)}\n`);
    return 2;
  }

  const summary = normalizePlan(plan, { source });
  summary.counts = countChanges(summary.changes);
  summary.risks = detectRisks(summary);

  out.write(format === 'json' ? emitJson(summary) : emitMd(summary));
  return summary.risks.length ? 1 : 0;
}

module.exports = { run, parseArgs };
