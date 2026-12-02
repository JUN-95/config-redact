'use strict';

const { hashValue } = require('./mask');

// 内置三类型排前，保证默认三方的 presence 键顺序与门禁 deepEqual 一致；
// 插件来源类型按出现顺序追加。
const BUILTIN_TYPES = ['env', 'ci', 'cloud'];

/**
 * 三方键名集合比对，生成 DriftReport。
 *
 * 契约（PROMPT.md §6/§7，TECH.md §4/§6）:
 * - 输入: EnvSource[]（env / ci / cloud）
 * - 输出: DriftReport { sources, items[], summary{countByStatus}, generatedAt }
 * - 规则: 键名取并集并排序；逐键生成 presence 位图；status ∈ missing | extra | value-diff | ok
 * - 值比较只用哈希前缀，不保留明文
 *
 * @decision DEC-CMP-2 status 以 cloud 为基准（用户 2026-12-01 裁决）：
 *   cloud 无该键 → extra（他处多出来的键）；cloud 有但 env 值冲突 → value-diff；
 *   cloud 有但 env/ci 都没有 → missing（基准有、本地与 CI 缺）；其余 → ok。
 *   CI 只提供键名不提供值，故 cloud+ci 且无 env 值冲突时判 ok。
 */
function compareSources(sources, options = {}) {
  const list = Array.isArray(sources) ? sources : [];
  const ignoreCase = !!options.ignoreCase;
  const norm = (key) => (ignoreCase ? String(key).toLowerCase() : String(key));

  // @decision DEC-M3-3 类型集合按传入来源动态推导：内置三类型排前 + 插件类型按出现顺序追加。
  //   默认三方时 TYPES 仍为 ['env','ci','cloud']，presence 键顺序与门禁 deepEqual 一致。
  const seenTypes = new Set();
  for (const source of list) {
    if (source && typeof source.type === 'string' && source.type) seenTypes.add(source.type);
  }
  const TYPES = [
    ...BUILTIN_TYPES.filter((t) => seenTypes.has(t)),
    ...[...seenTypes].filter((t) => !BUILTIN_TYPES.includes(t)),
  ];

  const byType = {};
  for (const source of list) {
    if (source && TYPES.includes(source.type)) byType[source.type] = source;
  }

  // 每个来源构造归一化后的键→值映射，供 ignore-case 同源自洽取值
  const normalized = {};
  for (const type of TYPES) {
    const source = byType[type];
    const map = new Map();
    if (source && Array.isArray(source.keys)) {
      for (const key of source.keys) map.set(norm(key), true);
    }
    const values = {};
    if (source && source.values && typeof source.values === 'object') {
      for (const [key, value] of Object.entries(source.values)) {
        values[norm(key)] = value;
      }
    }
    normalized[type] = { keys: map, values };
  }

  const allKeys = new Set();
  for (const type of TYPES) {
    for (const key of normalized[type].keys.keys()) allKeys.add(key);
  }

  const items = [...allKeys].sort().map((key) => {
    const presence = {};
    const valueHash = {};
    const presentHashes = [];

    for (const type of TYPES) {
      const has = normalized[type].keys.has(key);
      presence[type] = has;
      if (has && Object.prototype.hasOwnProperty.call(normalized[type].values, key)) {
        const hash = hashValue(normalized[type].values[key]);
        valueHash[type] = hash;
        presentHashes.push(hash);
      }
    }

    const envHash = valueHash.env;
    const cloudHash = valueHash.cloud;

    let status;
    if (!presence.cloud) {
      // 基准云没有该键：无论 env / ci 谁有，都算多出来的键
      status = 'extra';
    } else if (presence.env && envHash !== cloudHash) {
      // 值冲突优先：cloud 与本地 env 哈希不同即漂移
      status = 'value-diff';
    } else if (!presence.env && !presence.ci) {
      // 基准有、本地与 CI 都没有：缺失
      status = 'missing';
    } else {
      status = 'ok';
    }

    return { key, presence, valueHash, status };
  });

  const countByStatus = {};
  for (const item of items) {
    countByStatus[item.status] = (countByStatus[item.status] || 0) + 1;
  }

  return {
    sources: list,
    items,
    summary: { countByStatus },
    generatedAt: new Date().toISOString(),
  };
}

module.exports = { compareSources };

