'use strict';

// 多路归并：按 epoch 升序；tsStatus=unknown 不入时间排序，追加到末尾并汇总。
// M0：数组输入；M2 将把每文件换成惰性行迭代器 + 小顶堆以支持超大文件。
// 稳定性：同 epoch 按 (source, line) 字典序，保证重复执行输出一致。

function compareEntries(a, b) {
  if (a.epoch !== b.epoch) return a.epoch - b.epoch;
  const sa = String(a.source || '');
  const sb = String(b.source || '');
  if (sa !== sb) return sa < sb ? -1 : 1;
  return (a.line || 0) - (b.line || 0);
}

function mergeEntries(entriesByFile, options = {}) {
  const known = [];
  const unknown = [];
  for (const entries of entriesByFile) {
    if (entries === null || entries === undefined) continue;
    if (typeof entries[Symbol.iterator] !== 'function') continue;
    // 惰性迭代器（generator / readlines）与数组走同一路径：逐条消费，不假设长度。
    for (const entry of entries) {
      if (!entry || entry.tsStatus !== 'ok' || !Number.isFinite(entry.epoch)) {
        unknown.push(entry);
      } else {
        known.push(entry);
      }
    }
  }
  known.sort(compareEntries);
  unknown.sort((a, b) => {
    const sa = String((a && a.source) || '');
    const sb = String((b && b.source) || '');
    if (sa !== sb) return sa < sb ? -1 : 1;
    return ((a && a.line) || 0) - ((b && b.line) || 0);
  });

  const warnings = [];
  if (unknown.length) {
    warnings.push({ code: 'unknown-timestamp', count: unknown.length });
  }
  const assumed = known.filter((e) => e.note === 'assumed-utc');
  if (assumed.length) {
    warnings.push({ code: 'assumed-utc', count: assumed.length });
  }
  const entries = known.concat(unknown);
  const okEntries = known;
  return {
    entries,
    warnings,
    range: {
      from: okEntries.length ? okEntries[0].ts : null,
      to: okEntries.length ? okEntries[okEntries.length - 1].ts : null
    },
    timezone: options.timezone || 'Z'
  };
}

module.exports = { mergeEntries };
