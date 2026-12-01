'use strict';

const fs = require('node:fs');
const path = require('node:path');

/**
 * 从 CI 配置中抽取环境变量名（只取名，不取值）。
 *
 * 契约（PROMPT.md §4.1/§8，TECH.md §4/§6）:
 * - 输入: filePath, options { ignoreCase }
 * - 输出: EnvSource { name, type:'ci', keys:string[], values:{}, readAt:string }
 * - 规则: 提取 GitHub Actions 的 env / with 中声明的键名；CI 平台密钥值不读取
 * - 失败: YAML 语法错误 → 拒绝该来源并汇总上报行号
 *
 * @decision DEC-CI-1 只做极简缩进解析而非通用 YAML 解析：MVP 只需变量名集合，
 *   零依赖优先；仅校验方括号配对作为语法闸门，扩展其他 CI 格式留 Wave 3。
 */
function readCiFile(filePath, options = {}) {
  const resolved = path.resolve(filePath);
  const raw = fs.readFileSync(resolved, 'utf8');
  const lines = raw.split(/\r?\n/);

  const keys = [];
  const seen = new Set();
  let activeBlock = null;

  lines.forEach((line, index) => {
    const lineNo = index + 1;
    let text = line;
    if (lineNo === 1 && text.charCodeAt(0) === 0xfeff) {
      text = text.slice(1);
    }

    const trimmed = text.trim();
    if (trimmed === '' || trimmed.startsWith('#')) return;

    // 语法闸门：方括号必须成对闭合，否则拒绝该来源并上报行号
    const openSq = (text.match(/\[/g) || []).length;
    const closeSq = (text.match(/\]/g) || []).length;
    if (openSq !== closeSq) {
      throw new Error(`YAML 语法错误：第 ${lineNo} 行方括号未闭合（见 PROMPT.md §9）`);
    }

    const indent = text.length - text.trimStart().length;

    // env: / with: 块头（允许行尾注释）
    const blockMatch = text.match(/^(\s*)(env|with):\s*(?:#.*)?$/);
    if (blockMatch) {
      activeBlock = { indent: blockMatch[1].length, kind: blockMatch[2] };
      return;
    }

    // 缩进回到块头层级或更浅 → 退出当前块
    if (activeBlock && indent <= activeBlock.indent) {
      activeBlock = null;
    }
    if (!activeBlock) return;

    // 在活动块内抽取 KEY: 形式的键名（列表项 "- ..." 不匹配，天然跳过）
    const kv = text.match(/^\s+([A-Za-z_][A-Za-z0-9_-]*)\s*:/);
    if (!kv) return;

    const key = options.ignoreCase ? kv[1].toLowerCase() : kv[1];
    if (!seen.has(key)) {
      seen.add(key);
      keys.push(key);
    }
  });

  return {
    name: path.basename(resolved),
    type: 'ci',
    keys,
    values: {}, // 只取名，不取值
    readAt: new Date().toISOString(),
  };
}

module.exports = { readCiFile };

