'use strict';

const os = require('node:os');
const path = require('node:path');

function resolveHome(home) {
  if (typeof home === 'string' && home) return home;
  return os.homedir();
}

function expandHomeSegment(segment, home) {
  if (segment === '~') return home;
  if (segment.startsWith('~/') || segment.startsWith('~\\')) {
    return path.join(home, segment.slice(2));
  }
  return segment;
}

// 按当前平台分隔符拆分 PATH；去空项、去首尾空白、展开 ~、去重，保持首次出现顺序。
// 只接收调用方传入的 PATH 字符串与 home，不自行读取 process.env。
function normalizePath(input, options = {}) {
  if (typeof input !== 'string') {
    throw new TypeError('normalizePath: PATH must be a string');
  }

  const home = resolveHome(options.home);
  const seen = new Set();
  const result = [];

  for (const rawSegment of input.split(path.delimiter)) {
    const segment = rawSegment.trim();
    if (!segment) continue;

    const expanded = expandHomeSegment(segment, home);
    const resolved = path.resolve(expanded);
    if (seen.has(resolved)) continue;

    seen.add(resolved);
    result.push(resolved);
  }

  return result;
}

// 轻量语义化：抽取第一段连续数字点分段，不做完整 semver 比较。
// 例：v22.22.2 / 22.22.2 / git version 2.55.0.windows.3 / unknown
function normalizeVersion(raw) {
  if (typeof raw !== 'string') return [];

  const match = raw.match(/(?:^|[^0-9])v?(\d+(?:\.\d+)*)/i);
  if (!match) return [];

  return match[1].split('.').map((part) => Number(part));
}

module.exports = { normalizePath, normalizeVersion };
