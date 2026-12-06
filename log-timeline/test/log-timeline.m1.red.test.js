'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const readers = require('../src/readers');
const ts = require('../src/ts');
const cli = require('../src/cli');

function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'lt-m1-')); }
function io() {
  let out = '', err = '';
  return {
    io: { out: { write: s => { out += String(s); } }, err: { write: s => { err += String(s); } } },
    get out() { return out; }, get err() { return err; }
  };
}

test('M1-01 parseTextLine 真实 VMware 行：ISO 时间戳 + 消息，level 留空', () => {
  const line = '2026-11-29T01:51:34.702Z In(05) host-1234 Powering on VM';
  const e = readers.parseTextLine(line, { source: '/abs/vmware.log', line: 12 });
  assert.equal(e.ts, '2026-11-29T01:51:34.702Z');
  assert.equal(e.tsStatus, 'ok');
  assert.equal(e.message, 'In(05) host-1234 Powering on VM');
  assert.equal(e.level, '');
  assert.equal(e.traceId, '');
  assert.equal(e.line, 12);
});

test('M1-02 parseTextLine 识别标准级别词但不把任意方括号当 trace', () => {
  const e1 = readers.parseTextLine('2026-12-01T10:00:00Z ERROR [12345] disk failure', { source: 'a', line: 1 });
  assert.equal(e1.level, 'ERROR');
  assert.equal(e1.traceId, '');
  const e2 = readers.parseTextLine('2026-12-01T10:00:00Z [trace=abc123] INFO request ok', { source: 'a', line: 2 });
  assert.equal(e2.traceId, 'abc123');
  assert.ok(!e2.message.includes('abc123'));
});

test('M1-03 parseTextLine 无时间戳行 → unknown 且 raw 保留', () => {
  const e = readers.parseTextLine('checkpoint: no timestamp here', { source: 'a', line: 9 });
  assert.equal(e.tsStatus, 'unknown');
  assert.equal(e.ts, null);
  assert.equal(e.raw, 'checkpoint: no timestamp here');
});

test('M1-04 parseTimestamp epoch 秒与毫秒', () => {
  const ms = 1764583200000;
  assert.equal(ts.parseTimestamp(String(ms)).epoch, ms);
  assert.equal(ts.parseTimestamp(String(ms / 1000)).epoch, ms);
});

test('M1-05 parseTimestamp 带 +08:00 偏移归一到 UTC', () => {
  const p = ts.parseTimestamp('2026-12-01T18:00:00+08:00');
  assert.equal(p.epoch, Date.parse('2026-12-01T10:00:00Z'));
  assert.equal(p.note, undefined);
});

test('M1-06 formatEpoch 负偏移', () => {
  const epoch = Date.parse('2026-12-01T10:00:00Z');
  assert.equal(ts.formatEpoch(epoch, '-05:00'), '2026-12-01T05:00:00.000-05:00');
});

test('M1-07 两种时间格式混排文件按时间排序', async () => {
  const dir = tmpDir();
  try {
    const a = path.join(dir, 'a.log');
    const b = path.join(dir, 'b.log');
    fs.writeFileSync(a, [
      '2026-12-01T10:00:00Z api first',
      '1796119210 worker second',
      'checkpoint broken'
    ].join('\n'));
    fs.writeFileSync(b, [
      '2026-12-01T10:00:01Z db third'
    ].join('\n'));
    const t = io();
    const code = await cli.run([a, b, '--format', 'json'], t.io);
    assert.equal(code, 0);
    const p = JSON.parse(t.out);
    const known = p.entries.filter(e => e.tsStatus === 'ok');
    assert.deepEqual(known.map(e => e.message), ['api first', 'db third', 'worker second']);
    assert.equal(p.entries.filter(e => e.tsStatus === 'unknown').length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M1-08 --timezone +08:00 输出换时区且排序不变', async () => {
  const dir = tmpDir();
  try {
    const file = path.join(dir, 'a.log');
    fs.writeFileSync(file, '2026-12-01T10:00:00Z INFO first\n2026-12-01T10:00:01Z INFO second\n');
    const t = io();
    const code = await cli.run([file, '--format', 'json', '--timezone', '+08:00'], t.io);
    assert.equal(code, 0);
    const p = JSON.parse(t.out);
    assert.equal(p.timezone, '+08:00');
    assert.match(p.entries[0].ts, /\+08:00$/);
    assert.ok(p.entries[0].ts < p.entries[1].ts);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M1-09 csv 输出含表头与转义', async () => {
  const dir = tmpDir();
  try {
    const file = path.join(dir, 'a.log');
    fs.writeFileSync(file, '2026-12-01T10:00:00Z INFO say "hi", ok\n');
    const t = io();
    const code = await cli.run([file, '--format', 'csv'], t.io);
    assert.equal(code, 0);
    assert.match(t.out, /^ts,service,level,traceId,source,line,tsStatus,message/);
    assert.match(t.out, /"say ""hi"", ok"/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M1-10 --from/--to 时间窗含端点', async () => {
  const dir = tmpDir();
  try {
    const file = path.join(dir, 'a.log');
    fs.writeFileSync(file, [
      '2026-12-01T09:59:59Z first',
      '2026-12-01T10:00:00Z second',
      '2026-12-01T10:00:01Z third',
      '2026-12-01T10:01:00Z fourth'
    ].join('\n'));
    const t = io();
    const code = await cli.run([file, '--format', 'json', '--from', '2026-12-01T10:00:00Z', '--to', '2026-12-01T10:00:01Z'], t.io);
    assert.equal(code, 0);
    const p = JSON.parse(t.out);
    assert.deepEqual(p.entries.map(e => e.message), ['second', 'third']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M1-11 --trace 过滤且 unknown 行保留', async () => {
  const dir = tmpDir();
  try {
    const file = path.join(dir, 'a.log');
    fs.writeFileSync(file, [
      '2026-12-01T10:00:00Z [trace=abc] first',
      '2026-12-01T10:00:01Z [trace=xyz] second',
      'broken line'
    ].join('\n'));
    const t = io();
    const code = await cli.run([file, '--format', 'json', '--trace', 'abc'], t.io);
    assert.equal(code, 0);
    const p = JSON.parse(t.out);
    assert.deepEqual(p.entries.filter(e => e.tsStatus === 'ok').map(e => e.message), ['first']);
    assert.equal(p.entries.filter(e => e.tsStatus === 'unknown').length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M1-12 非法时区与非法格式 → 退出 2', async () => {
  const dir = tmpDir();
  try {
    const file = path.join(dir, 'a.log');
    fs.writeFileSync(file, '2026-12-01T10:00:00Z ok\n');
    let t = io();
    assert.equal(await cli.run([file, '--timezone', 'foo'], t.io), 2);
    t = io();
    assert.equal(await cli.run([file, '--format', 'xml'], t.io), 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M1-13 assumed-utc 在 md 输出中显式标注', async () => {
  const dir = tmpDir();
  try {
    const file = path.join(dir, 'a.log');
    fs.writeFileSync(file, '2026-12-01 10:00:00 INFO naive time\n');
    const t = io();
    const code = await cli.run([file, '--format', 'md'], t.io);
    assert.equal(code, 0);
    assert.match(t.out, /assumed-utc/);
    assert.match(t.out, /2026-12-01T10:00:00/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
