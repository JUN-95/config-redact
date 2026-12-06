'use strict';

// URI 口令 span 缺陷回归测试：口令与用户名相同/互为子串时，必须遮口令而不是用户名。
// 所有样例值均为明显占位串，不是真实凭据。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');

const rules = require('../src/rules');
const rulekit = require('../src/rulekit');

const BIN = path.resolve(__dirname, '..', 'bin', 'redact.js');

function runCli(args) {
  return cp.spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8' });
}

// ---------------------------------------------------------------------------
// 组 1：整值规则 span 必须落在口令分组，而不是口令字符串首次出现的位置
// ---------------------------------------------------------------------------

test('matchValue: 口令与用户名相同时 span 指向口令', () => {
  const value = 'postgres://admin:admin@db.example:5432/app';
  assert.deepEqual(rules.matchValue(value).span, { start: 17, end: 22 });
});

test('matchValue: 用户名包含口令子串时 span 仍指向口令', () => {
  const value = 'postgres://svc_password:password@db.example:5432/app';
  assert.deepEqual(rules.matchValue(value).span, { start: 24, end: 32 });
});

test('matchValue: 口令与用户名不同时保持既有正确 span', () => {
  const value = 'postgres://svc_user:s3cr3tvalue@db.example:5432/app';
  assert.deepEqual(rules.matchValue(value).span, { start: 20, end: 31 });
});

// ---------------------------------------------------------------------------
// 组 2：rulekit 片段扫描与遮盖
// ---------------------------------------------------------------------------

test('rulekit.maskText: 口令与用户名相同时只遮口令', () => {
  const masked = rulekit.maskText('postgres://admin:admin@db.example:5432/app').text;
  assert.equal(masked, 'postgres://admin:********@db.example:5432/app');
  assert.ok(!masked.includes('admin@db.example'));
});

test('rulekit.maskText: 用户名含口令子串时只遮口令', () => {
  const masked = rulekit.maskText('postgres://svc_password:password@db.example:5432/app').text;
  assert.equal(masked, 'postgres://svc_password:********@db.example:5432/app');
});

test('rulekit.scanText: 长日志行中的 URI 命中 span 指向口令', () => {
  const line = '2026-12-06 INFO connect postgres://admin:admin@db.example:5432/app done';
  const scanned = rulekit.scanText(line);
  assert.equal(scanned.matched, true);
  const hit = scanned.hits.find((item) => item.pattern === 'uri-userinfo-password');
  assert.ok(hit);
  const passwordStart = line.lastIndexOf('admin');
  assert.deepEqual(hit.span, { start: passwordStart, end: passwordStart + 5 });
});

test('rulekit 元数据不因修复泄漏内部 flag 或 group', () => {
  const uriRule = rules.listAllRules().find((item) => item.pattern === 'uri-userinfo-password');
  assert.equal(uriRule.flags, 'i');
  assert.ok(!Object.prototype.hasOwnProperty.call(uriRule, 'spanGroup'));
  assert.ok(!Object.prototype.hasOwnProperty.call(uriRule, 'matcher'));
});

// ---------------------------------------------------------------------------
// 组 3：端到端不得把口令留在输出或 dry-run 中
// ---------------------------------------------------------------------------

test('CLI apply: 口令与用户名相同的 .env 脱敏后不残留口令', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cr-uri-span-'));
  try {
    const src = path.join(tmp, 'app.env');
    const out = path.join(tmp, 'out.env');
    fs.writeFileSync(src, 'DATABASE_URL=postgres://admin:admin@db.example:5432/app\n');
    const result = runCli(['apply', src, '--out', out]);
    assert.equal(result.status, 0);
    const text = fs.readFileSync(out, 'utf8');
    assert.ok(text.includes('DATABASE_URL=postgres://admin:********@db.example:5432/app'));
    assert.ok(!text.includes('admin@db.example'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('CLI apply --dry-run: 加号侧不得残留 URI 口令', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cr-uri-dry-'));
  try {
    const src = path.join(tmp, 'app.env');
    fs.writeFileSync(src, 'DATABASE_URL=postgres://admin:admin@db.example:5432/app\n');
    const result = runCli(['apply', src, '--dry-run']);
    assert.equal(result.status, 0);
    const added = result.stdout.split('\n').filter((line) => line.startsWith('+')).join('\n');
    assert.ok(!added.includes('admin@db.example'));
    assert.ok(added.includes('postgres://admin:********@'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
