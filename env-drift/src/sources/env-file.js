'use strict';

const fs = require('node:fs');
const path = require('node:path');

/**
 * 读取并解析 .env 系列文件。
 *
 * 契约（PROMPT.md §6/§8，TECH.md §4/§6）:
 * - 输入: filePath（绝对路径由调用方 path.resolve 生成），options { ignoreCase }
 * - 输出: EnvSource { name, type:'env', keys, values, readAt, empty?, errors? }
 * - 规则: 忽略 # 注释与空行；KEY=VALUE；去 BOM；Trim 首尾空白；默认大小写敏感
 * - 失败: 文件不存在 → 拒绝（抛错）；空文件或仅注释 → 放行 + 标记 empty
 * - 键名为空或含控制字符 → 拒绝该行并汇总上报行号
 *
 * @decision DEC-EF-1 非法行不阻断全文件：逐行记入 errors 并继续，落实"汇总上报"档位
 */
function readEnvFile(filePath, options = {}) {
  const resolved = path.resolve(filePath);
  // 文件不存在直接抛错（拒绝档位），不静默返回空
  const raw = fs.readFileSync(resolved, 'utf8');

  const values = {};
  const errors = [];
  const lines = raw.split(/\r?\n/);

  lines.forEach((line, index) => {
    const lineNo = index + 1;
    let text = line;
    // 仅首行需要去 BOM
    if (lineNo === 1 && text.charCodeAt(0) === 0xfeff) {
      text = text.slice(1);
    }

    const trimmed = text.trim();
    if (trimmed === '' || trimmed.startsWith('#')) return;

    const eq = text.indexOf('=');
    if (eq === -1) {
      errors.push({ line: lineNo, reason: 'missing-equals', raw: trimmed.slice(0, 80) });
      return;
    }

    const key = text.slice(0, eq).trim();
    let value = text.slice(eq + 1).trim();

    // 键名合法性：非空、无空白、无控制字符
    if (key === '' || /[\u0000-\u001f\u007f\s]/.test(key)) {
      errors.push({ line: lineNo, reason: 'invalid-key', raw: trimmed.slice(0, 80) });
      return;
    }

    // 可选引号剥离：仅成对引号，不做转义解析（避免引入未约定的语义）
    if (value.length >= 2 &&
        ((value.startsWith('"') && value.endsWith('"')) ||
         (value.startsWith("'") && value.endsWith("'")))) {
      value = value.slice(1, -1);
    }

    const finalKey = options.ignoreCase ? key.toLowerCase() : key;
    values[finalKey] = value;
  });

  const keys = Object.keys(values);
  return {
    name: path.basename(resolved),
    type: 'env',
    keys,
    values,
    readAt: new Date().toISOString(),
    empty: keys.length === 0,
    errors,
  };
}

module.exports = { readEnvFile };

