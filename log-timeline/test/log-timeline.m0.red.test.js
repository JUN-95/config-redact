'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const readers = require('../src/readers');
const ts = require('../src/ts');
const merge = require('../src/merge');
const emit = require('../src/emit');
const cli = require('../src/cli');

function tmpDir(prefix = 'lt-m0-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function io() {
  let out = '';
  let err = '';
  return {
    io: {
      out: { write: (s) => { out += String(s); } },
      err: { write: (s) => { err += String(s); } }
    },
    get out() { return out; },
    get err() { return err; }
  };
}

// 明显的合成占位凭据串（非真实泄露），用于 --redact / --show-values 验证。
const SYNTHETIC_TOKEN = 'sk-PLACEHOLDER000000000000';

test('M0-01 导出面固定且可调用（排除纯形状假阳性）', () => {
  // 用包含式断言：M1/M2 会自然扩展 readers 导出面，但 M0 契约函数必须始终存在且可调用。
  for (const name of ['detectKind', 'parseJsonLine', 'readJsonLines']) {
    assert.equal(typeof readers[name], 'function', `readers.${name} 必须存在`);
  }
  assert.deepEqual(Object.keys(ts).sort(), ['formatEpoch', 'parseTimestamp']);
  assert.deepEqual(Object.keys(merge).sort(), ['mergeEntries']);
  assert.deepEqual(Object.keys(emit).sort(), ['emitCsv', 'emitJson', 'emitMd']);
  assert.deepEqual(Object.keys(cli).sort(), ['run']);
  assert.doesNotThrow(() => readers.detectKind('{}'));
  assert.doesNotThrow(() => ts.parseTimestamp('2026-01-01T00:00:00Z'));
  assert.doesNotThrow(() => merge.mergeEntries([]));
  assert.doesNotThrow(() => emit.emitMd({ entries: [], warnings: [], range: {}, timezone: 'Z' }));
  assert.doesNotThrow(() => { cli.run([], io().io); });
});

test('M0-02 detectKind 区分 JSON Lines 与纯文本', () => {
  assert.equal(readers.detectKind('{"ts":"2026-01-01T00:00:00Z"}'), 'jsonl');
  assert.equal(readers.detectKind('  {"ts":"2026-01-01T00:00:00Z"}'), 'jsonl');
  assert.equal(readers.detectKind('2026-11-29T01:51:34.702Z ERROR virtual machine power on'), 'text');
});

test('M0-03 parseJsonLine 字段映射与 Entry 结构', () => {
  const line = JSON.stringify({
    timestamp: '2026-12-01T10:00:00.000Z',
    service: 'api',
    level: 'INFO',
    trace_id: 'abc123',
    message: 'request accepted'
  });
  const entry = readers.parseJsonLine(line, { source: '/abs/a.jsonl', line: 7 });
  assert.equal(entry.ts, '2026-12-01T10:00:00.000Z');
  assert.equal(entry.service, 'api');
  assert.equal(entry.level, 'INFO');
  assert.equal(entry.traceId, 'abc123');
  assert.equal(entry.message, 'request accepted');
  assert.equal(entry.source, path.resolve('/abs/a.jsonl'));
  assert.equal(entry.line, 7);
  assert.equal(entry.tsStatus, 'ok');
  assert.equal(typeof entry.raw, 'string');
});

test('M0-04 parseJsonLine 坏行放行：tsStatus=unknown 且 raw 保留', () => {
  const entry = readers.parseJsonLine('not-json', { source: '/abs/b.jsonl', line: 2 });
  assert.equal(entry.tsStatus, 'unknown');
  assert.equal(entry.ts, null);
  assert.equal(entry.raw, 'not-json');
  assert.equal(entry.line, 2);
});

test('M0-05 readJsonLines 逐行读取并带绝对路径与行号', () => {
  const dir = tmpDir();
  try {
    const file = path.join(dir, 'a.jsonl');
    fs.writeFileSync(file, [
      JSON.stringify({ ts: '2026-12-01T10:00:00Z', message: 'a' }),
      'bad-line',
      JSON.stringify({ ts: '2026-12-01T10:00:01Z', message: 'b' })
    ].join('\n'));
    const entries = readers.readJsonLines(file);
    assert.equal(entries.length, 3);
    assert.equal(entries[0].source, path.resolve(file));
    assert.equal(entries[1].tsStatus, 'unknown');
    assert.equal(entries[2].line, 3);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M0-06 parseTimestamp ISO 8601 UTC 带毫秒', () => {
  const p = ts.parseTimestamp('2026-11-29T01:51:34.702Z');
  assert.equal(p.epoch, Date.parse('2026-11-29T01:51:34.702Z'));
  assert.equal(p.note, undefined);
});

test('M0-07 parseTimestamp 无偏移 ISO 记 assumed-utc', () => {
  const p = ts.parseTimestamp('2026-12-01T10:00:00');
  assert.equal(p.epoch, Date.parse('2026-12-01T10:00:00Z'));
  assert.equal(p.note, 'assumed-utc');
});

test('M0-08 parseTimestamp 无法解析返回 null', () => {
  assert.equal(ts.parseTimestamp('not-a-time'), null);
  assert.equal(ts.parseTimestamp(''), null);
});

test('M0-09 formatEpoch 归一到 UTC 与指定时区', () => {
  const epoch = Date.parse('2026-12-01T10:00:00Z');
  assert.equal(ts.formatEpoch(epoch, 'Z'), '2026-12-01T10:00:00.000Z');
  assert.equal(ts.formatEpoch(epoch, '+08:00'), '2026-12-01T18:00:00.000+08:00');
});

test('M0-10 mergeEntries 按时间升序，unknown 排末尾', () => {
  const entries = [
    { ts: '2026-12-01T10:00:02Z', epoch: 3, line: 1, tsStatus: 'ok' },
    { ts: null, epoch: null, line: 2, tsStatus: 'unknown' },
    { ts: '2026-12-01T10:00:00Z', epoch: 1, line: 3, tsStatus: 'ok' },
    { ts: '2026-12-01T10:00:01Z', epoch: 2, line: 4, tsStatus: 'ok' }
  ];
  const merged = merge.mergeEntries([entries]);
  assert.deepEqual(merged.entries.map((e) => e.line), [3, 4, 1, 2]);
  assert.equal(merged.entries[3].tsStatus, 'unknown');
  assert.ok(merged.warnings.some((w) => w.code === 'unknown-timestamp'));
});

test('M0-11 emitMd 表头、来源行号与转义', () => {
  const timeline = {
    entries: [{
      ts: '2026-12-01T10:00:00.000Z', service: 'api', level: 'INFO', traceId: 'abc123',
      message: 'a|b', raw: 'raw', source: '/abs/a.jsonl', line: 7, tsStatus: 'ok'
    }],
    warnings: [],
    range: { from: '2026-12-01T10:00:00.000Z', to: '2026-12-01T10:00:00.000Z' },
    timezone: 'Z'
  };
  const md = emit.emitMd(timeline);
  assert.match(md, /\| TIME \|/);
  assert.match(md, /a\\\|b/);
  assert.match(md, /a\.jsonl/);
  assert.match(md, /\| 7 \|/);
});

test('M0-12 emitMd 在 assumed-utc 时写明假设', () => {
  const md = emit.emitMd({
    entries: [], warnings: [{ code: 'assumed-utc', line: 1, file: 'a.jsonl' }],
    range: { from: null, to: null }, timezone: 'Z'
  });
  assert.match(md, /assumed-utc/);
});

test('M0-13 CLI JSON Lines → md 成功退出 0 且保留行号', async () => {
  const dir = tmpDir();
  try {
    const file = path.join(dir, 'a.jsonl');
    fs.writeFileSync(file, [
      JSON.stringify({ ts: '2026-12-01T10:00:02Z', message: 'later' }),
      JSON.stringify({ ts: '2026-12-01T10:00:00Z', message: 'earlier' })
    ].join('\n'));
    const t = io();
    const code = await cli.run([file, '--format', 'md'], t.io);
    assert.equal(code, 0);
    assert.match(t.out, /earlier[\s\S]*later/);
    assert.match(t.out, /a\.jsonl/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M0-14 CLI 全部行无法解析 → 退出 1 且输出诊断清单', async () => {
  const dir = tmpDir();
  try {
    const file = path.join(dir, 'bad.jsonl');
    fs.writeFileSync(file, 'broken\nnot-json\n');
    const t = io();
    const code = await cli.run([file], t.io);
    assert.equal(code, 1);
    assert.match(t.out, /unknown/);
    assert.match(t.out, /broken/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M0-15 CLI 文件不存在 → 退出 2 且错误走 stderr', async () => {
  const t = io();
  const code = await cli.run([path.join(tmpDir(), 'missing.jsonl')], t.io);
  assert.equal(code, 2);
  assert.match(t.err, /不存在|not found|ENOENT/i);
  assert.equal(t.out, '');
});

test('M0-16 CLI 默认脱敏：合成占位串不出现，--show-values 原样并警告', async () => {
  const dir = tmpDir();
  try {
    const file = path.join(dir, 's.jsonl');
    fs.writeFileSync(file, JSON.stringify({
      ts: '2026-12-01T10:00:00Z', message: `token=${SYNTHETIC_TOKEN} ok`
    }));
    const t1 = io();
    const code1 = await cli.run([file], t1.io);
    assert.equal(code1, 0);
    assert.ok(!t1.out.includes(SYNTHETIC_TOKEN));
    assert.match(t1.out, /\*{8}/);
    const t2 = io();
    const code2 = await cli.run([file, '--show-values'], t2.io);
    assert.equal(code2, 0);
    assert.ok(t2.out.includes(SYNTHETIC_TOKEN));
    assert.match(t2.err, /警告|WARNING/i);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
