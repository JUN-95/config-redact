'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const merge = require('../src/merge');
const group = require('../src/group');
const cli = require('../src/cli');

function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'lt-m2-')); }
function io() {
  let out = '', err = '';
  return {
    io: { out: { write: s => { out += String(s); } }, err: { write: s => { err += String(s); } } },
    get out() { return out; }, get err() { return err; }
  };
}

const SYNTHETIC_AKIA = 'AKIA0000000000000000';
const SYNTHETIC_GHP = 'ghp_000000000000000000000000000000000000';

test('M2-01 groupByTrace 返回 Map，未带 trace 归入 (none)', () => {
  const groups = group.groupByTrace([
    { traceId: 'abc', message: '1' },
    { traceId: '', message: '2' },
    { traceId: 'abc', message: '3' }
  ]);
  assert.ok(groups instanceof Map);
  assert.equal(groups.get('abc').length, 2);
  assert.equal(groups.get('(none)').length, 1);
});

test('M2-02 mergeEntries 接受惰性迭代器（流式契约）', () => {
  function* gen(rows) {
    for (const r of rows) yield r;
  }
  const a = gen([
    { ts: '2026-12-01T10:00:02Z', epoch: Date.parse('2026-12-01T10:00:02Z'), line: 1, source: 'a', tsStatus: 'ok' },
    { ts: '2026-12-01T10:00:00Z', epoch: Date.parse('2026-12-01T10:00:00Z'), line: 2, source: 'a', tsStatus: 'ok' }
  ]);
  const b = gen([
    { ts: '2026-12-01T10:00:01Z', epoch: Date.parse('2026-12-01T10:00:01Z'), line: 1, source: 'b', tsStatus: 'ok' }
  ]);
  const result = merge.mergeEntries([a, b]);
  assert.deepEqual(result.entries.map(e => e.source), ['a', 'b', 'a']);
});

test('M2-03 单文件内部乱序也能正确归并', () => {
  const rows = [
    { ts: '2026-12-01T10:00:03Z', epoch: Date.parse('2026-12-01T10:00:03Z'), line: 1, source: 'a', tsStatus: 'ok' },
    { ts: '2026-12-01T10:00:01Z', epoch: Date.parse('2026-12-01T10:00:01Z'), line: 2, source: 'a', tsStatus: 'ok' },
    { ts: '2026-12-01T10:00:02Z', epoch: Date.parse('2026-12-01T10:00:02Z'), line: 3, source: 'a', tsStatus: 'ok' }
  ];
  const result = merge.mergeEntries([rows]);
  assert.deepEqual(result.entries.map(e => e.line), [2, 3, 1]);
});

test('M2-04 合成注入凭据：--redact 命中并遮盖，stdout 零原值', async () => {
  const dir = tmpDir();
  try {
    const file = path.join(dir, 's.log');
    fs.writeFileSync(file, `2026-12-01T10:00:00Z INFO key=${SYNTHETIC_AKIA} done\n`);
    const t = io();
    const code = await cli.run([file, '--format', 'json', '--redact'], t.io);
    assert.equal(code, 0);
    assert.ok(!t.out.includes(SYNTHETIC_AKIA));
    assert.match(t.out, /\*{8}/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M2-05 多凭据形态同时遮盖且上下文保留', async () => {
  const dir = tmpDir();
  try {
    const file = path.join(dir, 's.log');
    fs.writeFileSync(file, `2026-12-01T10:00:00Z INFO a=${SYNTHETIC_AKIA} b=${SYNTHETIC_GHP} end\n`);
    const t = io();
    const code = await cli.run([file, '--format', 'json'], t.io);
    assert.equal(code, 0);
    const p = JSON.parse(t.out);
    const entry = p.entries[0];
    const msg = entry.message;
    assert.ok(!msg.includes(SYNTHETIC_AKIA));
    assert.ok(!msg.includes(SYNTHETIC_GHP));
    assert.match(entry.ts, /2026-12-01T10:00:00/);
    assert.match(msg, /end/);
    assert.match(msg, /\*{8}/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M2-06 --show-values 才输出原值且警告', async () => {
  const dir = tmpDir();
  try {
    const file = path.join(dir, 's.log');
    fs.writeFileSync(file, `2026-12-01T10:00:00Z key=${SYNTHETIC_AKIA}\n`);
    const t1 = io();
    await cli.run([file], t1.io);
    assert.ok(!t1.out.includes(SYNTHETIC_AKIA));
    const t2 = io();
    await cli.run([file, '--show-values'], t2.io);
    assert.ok(t2.out.includes(SYNTHETIC_AKIA));
    assert.match(t2.err, /警告|WARNING/i);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M2-07 大文件 10 万行流式处理不爆内存且耗时可接受', async () => {
  const dir = tmpDir();
  try {
    const a = path.join(dir, 'a.log');
    const b = path.join(dir, 'b.log');
    const row = (i) => `2026-12-01T${String(Math.floor(i / 3600) % 24).padStart(2, '0')}:${String(Math.floor(i / 60) % 60).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}.000Z INFO msg-${i}`;
    // 每文件 10 万行（约 6 MB），共 20 万行
    for (const f of [a, b]) {
      const chunks = [];
      for (let i = 0; i < 100000; i += 1000) {
        const lines = [];
        for (let j = i; j < i + 1000; j += 1) lines.push(row(j));
        chunks.push(lines.join('\n'));
      }
      fs.writeFileSync(f, chunks.join('\n'));
    }
    const t = io();
    const start = Date.now();
    const code = await cli.run([a, b, '--format', 'json'], t.io);
    const elapsed = Date.now() - start;
    assert.equal(code, 0);
    const p = JSON.parse(t.out);
    assert.equal(p.entries.length, 200000);
    assert.ok(elapsed < 30000, `耗时 ${elapsed}ms 超过 30s`);
    const rss = process.memoryUsage().rss;
    assert.ok(rss < 512 * 1024 * 1024, `RSS ${rss} 超过 512MB`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M2-08 输出幂等：重复执行字节一致', async () => {
  const dir = tmpDir();
  try {
    const file = path.join(dir, 'a.log');
    fs.writeFileSync(file, [
      '2026-12-01T10:00:02Z INFO b',
      '2026-12-01T10:00:00Z INFO a',
      'broken'
    ].join('\n'));
    const t1 = io(); const c1 = await cli.run([file, '--format', 'md'], t1.io);
    const t2 = io(); const c2 = await cli.run([file, '--format', 'md'], t2.io);
    assert.equal(c1, c2);
    assert.equal(t1.out, t2.out);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
