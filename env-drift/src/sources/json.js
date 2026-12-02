'use strict';

const fs = require('node:fs');
const path = require('node:path');

/**
 * 读取 JSON 格式的环境变量文件（第 4 类来源，M3 插件机制验证样本）。
 *
 * 契约（Plan 4 验收口径 5）:
 * - 输入: filePath, options { ignoreCase }
 * - 输出: EnvSource { name, type:'json', keys, values, readAt, errors }
 * - 规则: 仅接受顶层扁平对象，键->字符串值；非字符串值转 String；嵌套对象记入 errors 并跳过
 * - 失败: 文件不存在 → 抛错（ENOENT）；非法 JSON → 抛错含 JSON 字样与位置
 *
 * @decision DEC-M3-5 零依赖 + 扁平结构：JSON 来源只做 PaaS 常见 env 导出格式，
 *   不做嵌套展开（避免引入未约定的语义）；文件不存在直接抛，不静默返回空。
 */
function readJsonFile(filePath, options = {}) {
  const resolved = path.resolve(filePath);
  const raw = fs.readFileSync(resolved, 'utf8'); // 不存在 → ENOENT 抛出

  let parsed;
  try {
    parsed = JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new Error(`JSON 解析失败: ${resolved}: ${error.message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`JSON 解析失败: ${resolved}: 顶层必须是对象`);
  }

  const values = {};
  const errors = [];
  for (const [rawKey, rawValue] of Object.entries(parsed)) {
    const key = String(options.ignoreCase ? rawKey.toLowerCase() : rawKey);
    if (rawValue !== null && typeof rawValue === 'object') {
      errors.push({ reason: 'nested-value', key: rawKey });
      continue;
    }
    values[key] = rawValue === null ? '' : String(rawValue);
  }

  return {
    name: path.basename(resolved),
    type: 'json',
    keys: Object.keys(values),
    values,
    readAt: new Date().toISOString(),
    errors,
  };
}

module.exports = { readJsonFile };
