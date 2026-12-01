'use strict';

const { spawnSync } = require('node:child_process');

/**
 * 执行用户指定的只读云 CLI 命令，解析变量名。
 *
 * 契约（PROMPT.md §4.1/§8/§10，TECH.md §4/§6/§8）:
 * - 输入: command（用户提供的完整命令字符串）, options { timeoutMs: 10000 }
 * - 输出: EnvSource { name, type:'cloud', keys, values, readAt, errors?, timeout? }
 * - 规则: 超时 10s；stderr 只保留前 500 字符
 * - 失败: 命令不存在或退出码非 0 → 拒绝该来源，其余来源继续；超时 → 放行 + 标记 timeout
 *
 * 安全: 工具不拼装写操作；禁止把云 CLI 的 stderr 全文回显到报告（防凭据泄露）。
 * @decision DEC-CL-1 stderr 单行化后再截断：避免换行导致的命令回显放大，落实"前 500 字符"上限
 */
function sanitizeStderr(stderr) {
  return String(stderr || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500);
}

function parseKeyValue(stdout) {
  const values = {};
  for (const line of String(stdout || '').split(/\r?\n/)) {
    const text = line.trim();
    if (!text || text.startsWith('#')) continue;
    const eq = text.indexOf('=');
    if (eq <= 0) continue;
    const key = text.slice(0, eq).trim();
    if (!key) continue;
    values[key] = text.slice(eq + 1).trim();
  }
  return values;
}

function readCloudEnv(command, options = {}) {
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : 10000;
  const result = spawnSync(command, {
    shell: true,
    encoding: 'utf8',
    timeout: timeoutMs,
    windowsHide: true,
  });

  const base = {
    name: 'cloud',
    type: 'cloud',
    keys: [],
    values: {},
    readAt: new Date().toISOString(),
  };

  // 超时：放行 + 标记，不抛错
  if (result.error && /ETIMEDOUT/i.test(result.error.code || '')) {
    return { ...base, timeout: true, errors: [{ reason: 'timeout', message: sanitizeStderr(result.stderr) }] };
  }

  // 命令不存在 / 退出码非 0：拒绝该来源，汇总错误，其余来源继续
  if (result.error || result.status !== 0) {
    const reason = result.error ? 'spawn-error' : 'nonzero-exit';
    return {
      ...base,
      errors: [{
        reason,
        message: sanitizeStderr(result.stderr || (result.error && result.error.message)),
        exitCode: result.status,
      }],
    };
  }

  const values = parseKeyValue(result.stdout);
  return { ...base, keys: Object.keys(values), values, errors: [] };
}

module.exports = { readCloudEnv };

