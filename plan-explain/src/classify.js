'use strict';

const KNOWN = new Set(['create', 'delete', 'replace', 'update', 'noop']);

// actions 数组 → 变更类型。按 TECH §6 的映射，未知组合返回 unknown，不臆测。
function classifyChange(actions) {
  if (!Array.isArray(actions) || actions.length === 0) return 'unknown';
  const set = new Set(actions.map((a) => (String(a) === 'no-op' ? 'noop' : String(a))));
  if (set.has('delete') && set.has('create')) return 'replace';
  if (set.size === 1) {
    const only = [...set][0];
    if (KNOWN.has(only)) return only;
  }
  return 'unknown';
}

function countChanges(changes) {
  const counts = { create: 0, update: 0, delete: 0, replace: 0, noop: 0 };
  const list = Array.isArray(changes) ? changes : [];
  for (const change of list) {
    const kind = classifyChange(change && change.actions);
    if (kind in counts) counts[kind] += 1;
  }
  counts.total = list.length;
  return counts;
}

module.exports = { classifyChange, countChanges };
