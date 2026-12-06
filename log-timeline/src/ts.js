'use strict';

// 时间戳解析与时区归一。
// 设计口径（Plan/15 §2.2）：ISO 8601 优先，其次 epoch 毫秒/秒；
// 无偏移 ISO 记 assumed-utc（不静默当作事实），内部统一用 UTC 毫秒排序。
// M0：ISO 8601；M1：epoch 秒/毫秒与 ±HH:MM 目标时区。

const ISO_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/;

function parseTimestamp(value) {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim();
  if (!raw) return null;

  const iso = ISO_RE.exec(raw);
  if (iso) {
    const offset = iso[1];
    const note = !offset ? 'assumed-utc' : undefined;
    // 无偏移按 UTC 解析；带偏移由 Date.parse 处理。
    // 空格分隔的 naive 形式需补 T 才能被 Date.parse 按 UTC 解析。
    const isoForParse = raw.replace(' ', 'T');
    const parseAs = offset ? isoForParse : `${isoForParse}Z`;
    const epoch = Date.parse(parseAs);
    if (Number.isFinite(epoch)) return { epoch, iso: raw, note };
    return null;
  }

  // M1：epoch 毫秒（>=1e12）与秒（>=1e9）。
  if (/^\d+$/.test(raw)) {
    const n = Number(raw);
    const epoch = n >= 1e12 ? n : (n >= 1e9 ? n * 1000 : null);
    if (epoch !== null && Number.isFinite(epoch)) {
      return { epoch, iso: new Date(epoch).toISOString(), note: undefined };
    }
  }

  // 兜底：让 Date.parse 尝试其他可解析形式（如 RFC2822），不猜测语义。
  const fallback = Date.parse(raw);
  if (Number.isFinite(fallback)) return { epoch: fallback, iso: new Date(fallback).toISOString(), note: undefined };
  return null;
}

function normalizeZone(timezone) {
  if (!timezone) return 'Z';
  const t = String(timezone).trim();
  if (t === 'Z' || t === 'z' || t === 'UTC' || t === '+00:00') return { label: 'Z', minutes: 0 };
  const m = /^([+-])(\d{2}):?(\d{2})$/.exec(t);
  if (m) {
    const hh = Number(m[2]);
    const mm = Number(m[3]);
    if (hh > 23 || mm > 59) throw new Error(`非法时区偏移：${t}`);
    const minutes = (hh * 60 + mm) * (m[1] === '-' ? -1 : 1);
    const label = `${m[1]}${m[2]}:${m[3]}`;
    return { label, minutes };
  }
  throw new Error(`非法时区：${t}（仅支持 Z 或 ±HH:MM）`);
}

function formatEpoch(epochMs, timezone) {
  if (!Number.isFinite(epochMs)) return '';
  const zone = normalizeZone(timezone);
  const shifted = new Date(epochMs + zone.minutes * 60 * 1000).toISOString();
  // ISO 自带毫秒与 Z，替换尾部 Z 为偏移标签。
  return zone.label === 'Z' ? shifted : shifted.replace(/Z$/, zone.label);
}

module.exports = { parseTimestamp, formatEpoch };
