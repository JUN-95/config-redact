'use strict';

// 分组与时间窗过滤。
// 输入 timeline 已按 epoch 升序、unknown 排末尾；本模块不改变顺序。
// 时间窗边界含端点；unknown 条目无 epoch，不参与时间窗过滤（始终保留，避免丢行）。

const ts = require('./ts');

function filterTimeline(timeline, options = {}) {
  const from = options.from ? ts.parseTimestamp(options.from) : null;
  const to = options.to ? ts.parseTimestamp(options.to) : null;
  const trace = options.trace ? String(options.trace) : null;
  const entries = (timeline.entries || []).filter((entry) => {
    // 坏行优先保留：unknown 无 trace 字段，不参与 trace 过滤，避免静默丢行。
    if (!entry || entry.tsStatus !== 'ok' || !Number.isFinite(entry.epoch)) return true;
    if (trace && entry.traceId !== trace) return false;
    if (from && entry.epoch < from.epoch) return false;
    if (to && entry.epoch > to.epoch) return false;
    return true;
  });
  const known = entries.filter((e) => e.tsStatus === 'ok' && Number.isFinite(e.epoch));
  return Object.assign({}, timeline, {
    entries,
    range: {
      from: known.length ? known[0].ts : null,
      to: known.length ? known[known.length - 1].ts : null
    }
  });
}

function groupByTrace(entries) {
  const groups = new Map();
  for (const entry of entries || []) {
    const key = entry && entry.traceId ? String(entry.traceId) : '(none)';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  }
  return groups;
}

module.exports = { filterTimeline, groupByTrace };
