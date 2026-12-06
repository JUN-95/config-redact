'use strict';

const fs = require('node:fs');
const path = require('node:path');
const templates = require('./templates');
const bundle = require('./bundle');

function invalid(message) {
  const err = new Error(message);
  err.code = 'INVALID_ARGUMENT';
  return err;
}

function parseGenerateArgs(args) {
  const opts = { task: null, duration: '1h', out: null, format: null, maxDuration: null };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--task' || arg.startsWith('--task=')) opts.task = arg === '--task' ? args[++i] : arg.slice(7);
    else if (arg === '--duration' || arg.startsWith('--duration=')) opts.duration = arg === '--duration' ? args[++i] : arg.slice(11);
    else if (arg === '--out' || arg.startsWith('--out=')) opts.out = arg === '--out' ? args[++i] : arg.slice(6);
    else if (arg === '--format' || arg.startsWith('--format=')) opts.format = arg === '--format' ? args[++i] : arg.slice(9);
    else if (arg === '--max-duration' || arg.startsWith('--max-duration=')) opts.maxDuration = arg === '--max-duration' ? args[++i] : arg.slice(15);
    else throw invalid(`未知参数：${arg}`);
  }
  if (!opts.task) throw invalid('generate 需要 --task');
  if (!opts.out) throw invalid('generate 需要 --out <dir>');
  if (opts.format && opts.format !== 'json') throw invalid('--format 只支持 json');
  return opts;
}

function exitCodeFor(err) {
  if (['OUTPUT_CONFLICT', 'WRITE_FAILED'].includes(err.code)) return 2;
  return 1;
}

function outputConflict(message) {
  const err = new Error(message);
  err.code = 'OUTPUT_CONFLICT';
  return err;
}

async function run(argv, deps = {}) {
  const stdout = deps.stdout || ((text) => process.stdout.write(text));
  const stderr = deps.stderr || ((text) => process.stderr.write(text));

  try {
    const [command, ...args] = argv || [];
    if (command === 'help' || command === '--help' || command === '-h') {
      stdout('agentsbx templates --list\nagentsbx generate --task read-s3 --duration 1h --out ./sandbox [--format json] [--max-duration 12h]\n');
      return 0;
    }
    if (command === 'templates') {
      if (!args.includes('--list')) throw invalid('templates 需要 --list');
      stdout(`${JSON.stringify(templates.list(), null, 2)}\n`);
      return 0;
    }
    if (command !== 'generate') {
      throw invalid(`未知子命令：${command || '(空)'}；可用 templates / generate`);
    }

    const opts = parseGenerateArgs(args);
    const generated = bundle.generate({
      task: opts.task,
      duration: opts.duration,
      maxDuration: opts.maxDuration || undefined
    });

    const dir = path.resolve(opts.out);
    if (fs.existsSync(dir)) {
      if (!fs.statSync(dir).isDirectory()) throw outputConflict(`输出路径不是目录，拒绝写入：${dir}`);
      if (fs.readdirSync(dir).length > 0) throw outputConflict(`输出目录非空，拒绝覆盖：${dir}`);
    }

    try {
      fs.mkdirSync(dir, { recursive: true });
      for (const [name, text] of Object.entries(generated.files)) {
        fs.writeFileSync(path.join(dir, name), text, 'utf8');
      }
    } catch (err) {
      const wrapped = new Error(`写入产物失败：${err.message}`);
      wrapped.code = 'WRITE_FAILED';
      throw wrapped;
    }

    for (const warning of generated.warnings) stderr(`note: ${warning}\n`);
    stderr('提示：生成的是模板，需人工填入角色/资源并审批；工具不会自动执行任何脚本。\n');

    if (opts.format === 'json') {
      stdout(`${JSON.stringify({
        task: generated.task,
        duration: generated.duration,
        seconds: generated.seconds,
        files: Object.keys(generated.files),
        warnings: generated.warnings
      })}\n`);
    } else {
      stdout(`已生成沙箱三件套与审计清单：${dir}\n任务=${generated.task} 时长=${generated.duration}（${generated.seconds}s）\n`);
    }
    return 0;
  } catch (err) {
    stderr(`${err.message}\n`);
    return exitCodeFor(err);
  }
}

module.exports = { run, parseGenerateArgs };
