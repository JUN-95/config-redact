'use strict';

const fs = require('node:fs');
const os = require('node:os');

const { TOOLS } = require('./registry');
const { collectTools } = require('./collect');
const { normalizePath } = require('./normalize');

const USAGE = '用法: envfp capture --out <file>';

function parseCaptureArgs(argv) {
  const args = Array.isArray(argv) ? argv.slice() : [];
  if (args[0] !== 'capture') return { error: '未知命令' };

  let out = '';
  for (let index = 1; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--out') {
      if (index + 1 >= args.length || args[index + 1].startsWith('--')) {
        return { error: '--out 缺少文件路径' };
      }
      out = args[index + 1];
      index += 1;
    } else if (arg.startsWith('--out=')) {
      out = arg.slice('--out='.length);
      if (!out) return { error: '--out 缺少文件路径' };
    } else {
      return { error: `未知参数: ${arg}` };
    }
  }

  if (!out) return { error: '缺少 --out 参数' };
  return { out };
}

function readPathValue(env) {
  if (!env) return '';
  return env.PATH || env.Path || '';
}

function writeErr(io, message) {
  io.err.write(`${message}\n`);
}

async function run(argv, options = {}) {
  const io = options.io || { out: process.stdout, err: process.stderr };
  const parsed = parseCaptureArgs(argv);
  if (parsed.error) {
    writeErr(io, `${parsed.error}\n${USAGE}`);
    return 2;
  }

  const out = parsed.out;
  if (fs.existsSync(out)) {
    writeErr(io, `目标文件已存在: ${out}`);
    return 2;
  }

  const env = options.env || process.env;
  let entries;
  try {
    const collect = typeof options.collect === 'function' ? options.collect : collectTools;
    entries = await collect(TOOLS, { env, timeout: 3000 });
  } catch (error) {
    writeErr(io, `采集失败: ${error && error.code ? error.code : 'collect-failed'}`);
    return 2;
  }

  const tools = (entries || []).map((entry) => ({
    name: entry.name,
    version: typeof entry.version === 'string' ? entry.version : '',
    path: typeof entry.path === 'string' ? entry.path : '',
    status: entry.status || 'error'
  }));

  const snapshot = {
    host: os.hostname(),
    os: os.platform(),
    arch: os.arch(),
    node: process.version,
    tools,
    path: normalizePath(readPathValue(env), { home: os.homedir() }),
    capturedAt: new Date().toISOString()
  };

  try {
    fs.writeFileSync(out, `${JSON.stringify(snapshot, null, 2)}\n`, { flag: 'wx' });
  } catch (error) {
    if (error && error.code === 'EEXIST') {
      writeErr(io, `目标文件已存在: ${out}`);
    } else {
      writeErr(io, `无法写入 --out: ${error && error.code ? error.code : 'write-failed'}`);
    }
    return 2;
  }

  io.out.write(`${JSON.stringify({ ok: true, file: out, count: tools.length })}\n`);
  return 0;
}

module.exports = { run };
