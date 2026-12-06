'use strict';

const fs = require('node:fs');

const { loadPrices, listRegions } = require('./price');
const { estimatePlan } = require('./estimate');
const { emitCostMd, emitCostJson, emitCombinedMd, emitCombinedJson } = require('./report');

// 复用 plan-explain 的读取层与风险层：同一份 plan，不重复解析、不修改其契约。
const { loadPlan, validatePlan, normalizePlan } = require('../../plan-explain/src/plan');
const { countChanges } = require('../../plan-explain/src/classify');
const { detectRisks } = require('../../plan-explain/src/risk');
const planxReport = require('../../plan-explain/src/report');

const BOOLEAN_FLAGS = new Set(['stdin', 'validate', 'with-risk']);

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

function message(error) {
  return error && error.message ? error.message : String(error);
}

async function run(argv, io, options = {}) {
  const out = io && io.out ? io.out : { write() {} };
  const err = io && io.err ? io.err : { write() {} };

  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (error) {
    err.write(`${message(error)}\n`);
    return 2;
  }
  const { positionals, flags } = parsed;

  const format = flags.format || 'md';
  if (format !== 'md' && format !== 'json') {
    err.write(`--format 仅支持 md|json，收到 ${format}\n`);
    return 2;
  }

  if (positionals[0] === 'prices') {
    if (!flags.validate) {
      err.write('用法：costx prices --validate <file>\n');
      return 2;
    }
    if (positionals.length !== 2) {
      err.write('prices --validate 只接受一个价格表文件\n');
      return 2;
    }
    let prices;
    try {
      prices = loadPrices(positionals[1]);
    } catch (error) {
      err.write(`价格表校验失败：${message(error)}\n`);
      return 1;
    }
    out.write(JSON.stringify({ ok: true, items: prices.length, regions: listRegions(prices) }) + '\n');
    return 0;
  }

  if (positionals.length > 1) {
    err.write(`参数过多：${positionals.slice(1).join(' ')}\n`);
    return 2;
  }
  if (!flags.region) {
    err.write('缺少 --region 参数\n');
    return 2;
  }

  let prices;
  try {
    prices = loadPrices(flags.prices);
  } catch (error) {
    err.write(`价格表不可用：${message(error)}\n`);
    return 1;
  }

  const regions = listRegions(prices);
  if (!regions.includes(flags.region)) {
    err.write(`region ${flags.region} 不在价格表中；可用 region：${regions.join(', ')}\n`);
    return 1;
  }

  let plan;
  let source;
  try {
    if (flags.stdin) {
      if (positionals.length) {
        err.write('--stdin 模式不接受文件参数\n');
        return 2;
      }
      const text = options.stdinText ? options.stdinText() : fs.readFileSync(0, 'utf8');
      if (!text || !String(text).trim()) {
        err.write('--stdin 输入为空\n');
        return 2;
      }
      try {
        plan = JSON.parse(text);
      } catch (error) {
        err.write(`--stdin JSON 解析失败：${message(error)}\n`);
        return 2;
      }
      source = '(stdin)';
    } else {
      if (!positionals.length) {
        err.write('缺少 plan 文件参数（或用 --stdin）\n');
        return 2;
      }
      source = require('node:path').resolve(positionals[0]);
      plan = loadPlan(positionals[0], { terraformPath: flags.terraform });
    }
    validatePlan(plan);
    if (plan.resource_changes.some((change) => !change || typeof change !== 'object' || Array.isArray(change))) {
      throw new Error('resource_changes 含无效变更项（必须是对象）');
    }
  } catch (error) {
    err.write(`plan 输入错误：${message(error)}\n`);
    return 2;
  }

  const summary = normalizePlan(plan, { source });
  // plan-explain 的 normalizePlan 会把 source 统一 path.resolve；stdin 是虚拟来源，这里保留标记。
  if (flags.stdin) summary.source = '(stdin)';
  summary.counts = countChanges(summary.changes);
  const costReport = estimatePlan(summary, prices, flags.region);

  if (flags['with-risk']) {
    const riskSummary = planxReport.safeSummary(Object.assign({}, summary, {
      risks: detectRisks(summary)
    }));
    out.write(format === 'json'
      ? emitCombinedJson(costReport, riskSummary)
      : emitCombinedMd(costReport, planxReport.emitMd(riskSummary)));
  } else {
    out.write(format === 'json' ? emitCostJson(costReport) : emitCostMd(costReport));
  }

  return 0;
}

module.exports = { parseArgs, run };
