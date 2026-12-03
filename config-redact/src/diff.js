'use strict';

const fs = require('node:fs');
const path = require('node:path');

// M0 只做逐行 -/+ 摘要（Plan/7 §2.3 已裁决：标准 unified diff 留待 M1）。
// 安全裁决：原始侧每一行都先遮蔽 Findings.value，--dry-run 输出不得含原值。
const REDACTED = '[REDACTED]';
const CONTEXT = 3;

function splitLines(text) {
  return String(text == null ? '' : text).replace(/\r\n?/g, '\n').split('\n');
}

function sanitizeOriginal(text, findings) {
  let safe = String(text == null ? '' : text);
  const values = [];
  for (const finding of Array.isArray(findings) ? findings : []) {
    if (!finding || finding.value === undefined || finding.value === null) continue;
    const value = String(finding.value);
    if (value.length > 0 && !values.includes(value)) values.push(value);
  }
  // 长值先替换，避免短值先命中导致长值残留。
  values.sort((a, b) => b.length - a.length);
  for (const value of values) safe = safe.split(value).join(REDACTED);
  return safe;
}

function buildOps(before, after) {
  const n = before.length;
  const m = after.length;
  const lcs = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));

  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      lcs[i][j] = before[i] === after[j]
        ? lcs[i + 1][j + 1] + 1
        : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }

  const ops = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (before[i] === after[j]) {
      ops.push({ type: 'equal', text: before[i] });
      i += 1;
      j += 1;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      ops.push({ type: 'remove', text: before[i] });
      i += 1;
    } else {
      ops.push({ type: 'add', text: after[j] });
      j += 1;
    }
  }
  while (i < n) ops.push({ type: 'remove', text: before[i++] });
  while (j < m) ops.push({ type: 'add', text: after[j++] });

  let oldNo = 1;
  let newNo = 1;
  for (const op of ops) {
    if (op.type !== 'add') op.oldNo = oldNo++;
    if (op.type !== 'remove') op.newNo = newNo++;
  }
  return ops;
}

function hunkRanges(ops) {
  const changed = [];
  ops.forEach((op, index) => {
    if (op.type !== 'equal') changed.push(index);
  });
  if (changed.length === 0) return [];

  const ranges = [];
  let start = Math.max(0, changed[0] - CONTEXT);
  let end = Math.min(ops.length - 1, changed[0] + CONTEXT);

  for (const index of changed.slice(1)) {
    const candidateStart = Math.max(0, index - CONTEXT);
    const candidateEnd = Math.min(ops.length - 1, index + CONTEXT);
    if (candidateStart <= end + 1) {
      end = Math.max(end, candidateEnd);
    } else {
      ranges.push([start, end]);
      start = candidateStart;
      end = candidateEnd;
    }
  }
  ranges.push([start, end]);
  return ranges;
}

function unifiedDiff(filePath, result) {
  const label = path.resolve(String(filePath || (result && result.file) || ''));
  const originalPath = result && result.file ? result.file : filePath;
  const original = fs.readFileSync(path.resolve(String(originalPath)), 'utf8');
  const redacted = result && typeof result.redactedText === 'string' ? result.redactedText : '';
  const findings = result && Array.isArray(result.findings) ? result.findings : [];

  const lines = [
    `--- ${label} (original, values ${REDACTED})`,
    `+++ ${label} (redacted)`
  ];

  if (original === redacted) {
    lines.push('(no differences)');
    return `${lines.join('\n')}\n`;
  }

  const safeOriginal = sanitizeOriginal(original, findings);
  const ops = buildOps(splitLines(safeOriginal), splitLines(redacted));

  for (const [start, end] of hunkRanges(ops)) {
    const hunk = ops.slice(start, end + 1);
    const first = hunk[0];
    const oldStart = first.oldNo === undefined ? first.newNo : first.oldNo;
    const newStart = first.newNo === undefined ? first.oldNo : first.newNo;
    const oldCount = hunk.filter((op) => op.type !== 'add').length;
    const newCount = hunk.filter((op) => op.type !== 'remove').length;
    lines.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);

    for (const op of hunk) {
      const prefix = op.type === 'remove' ? '-' : op.type === 'add' ? '+' : ' ';
      lines.push(`${prefix}${op.text}`);
    }
  }

  return `${lines.join('\n')}\n`;
}

module.exports = { unifiedDiff, sanitizeOriginal };
