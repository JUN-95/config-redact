'use strict';

const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const { resolveCommand } = require('./registry');

const execFileAsync = promisify(execFile);
const DEFAULT_TIMEOUT = 3000;

function statusFromError(error) {
  if (!error) return 'error';

  const code = typeof error.code === 'string' ? error.code.toUpperCase() : '';
  if (code === 'TIMEOUT' || code === 'ETIMEDOUT' || error.killed === true ||
      /timed out/i.test(String(error.message || ''))) {
    return 'timeout';
  }
  if (code === 'ENOENT' || code === 'ERR_NOT_FOUND') return 'missing';
  return 'error';
}

function firstLine(value) {
  const text = typeof value === 'string' ? value : '';
  return text.trim().split(/\r?\n/)[0].trim();
}

async function resolveExecutablePath(tool, options = {}) {
  const finder = process.platform === 'win32' ? 'where' : 'which';
  const names = Array.isArray(tool.resolveNames) && tool.resolveNames.length
    ? tool.resolveNames
    : [tool.command];

  for (const name of names) {
    const execOptions = { encoding: 'utf8', timeout: options.timeout || DEFAULT_TIMEOUT };
    if (options.env) execOptions.env = options.env;

    try {
      const { stdout } = await execFileAsync(finder, [name], execOptions);
      const resolved = String(stdout || '')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find(Boolean);
      if (resolved) return resolved;
    } catch {
      // 换下一个候选名；全部失败后统一按 missing 放行。
    }
  }

  const error = new Error('tool not found');
  error.code = 'ENOENT';
  throw error;
}

async function defaultRunner(tool, options = {}) {
  const resolved = resolveCommand(tool);
  const resolvedPath = await resolveExecutablePath(tool, options);

  const execOptions = {
    encoding: 'utf8',
    timeout: options.timeout || DEFAULT_TIMEOUT,
    maxBuffer: 64 * 1024,
    shell: resolved.shell
  };
  if (options.env) execOptions.env = options.env;

  const { stdout, stderr } = await execFileAsync(resolved.command, resolved.args, execOptions);
  return { stdout, stderr, path: resolvedPath };
}

// 逐工具探测；单项失败只落到 ToolEntry.status，不中断其他工具。
// 注入 runner 用于冻结红灯测试；默认 runner 走 where/which + execFile。
async function collectTools(tools, options = {}) {
  const timeout = options.timeout || DEFAULT_TIMEOUT;
  const runner = typeof options.runner === 'function' ? options.runner : defaultRunner;

  return Promise.all((tools || []).map(async (tool) => {
    try {
      const raw = await runner(tool, { timeout, env: options.env });
      const result = raw && typeof raw === 'object' ? raw : { stdout: raw };
      return {
        name: tool.name,
        version: firstLine(result.stdout || result.stderr),
        path: typeof result.path === 'string' ? result.path : '',
        status: 'ok'
      };
    } catch (error) {
      return {
        name: tool.name,
        version: '',
        path: '',
        status: statusFromError(error)
      };
    }
  }));
}

module.exports = { collectTools };
