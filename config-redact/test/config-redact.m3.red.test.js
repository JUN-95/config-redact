'use strict';

// M3 Wave 1 红灯测试：规则集抽取 + 片段扫描 API。
// 所有样例值均为明显占位串，不是真实凭据。
// 当前预期：新增断言因 M3 未实现而失败；既有 61 条保持全绿。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const rulekit = require('../src/rulekit');
const rules = require('../src/rules');

// ---------------------------------------------------------------------------
// 组 1：API 契约与单一规则来源
// ---------------------------------------------------------------------------

test('rulekit.listRuleMeta 与 rules.listAllRules 元数据一致', () => {
  assert.deepEqual(rulekit.listRuleMeta(), rules.listAllRules());
});

test('rulekit.listRuleMeta 不泄露 matcher 或非公开字段', () => {
  const meta = rulekit.listRuleMeta();
  assert.ok(meta.every((item) => !Object.prototype.hasOwnProperty.call(item, 'matcher')));
  assert.ok(meta.every((item) => !Object.prototype.hasOwnProperty.call(item, 'spanGroup')));
});

test('rulekit 导出面固定为三个函数且均可调用', () => {
  assert.deepEqual(Object.keys(rulekit).sort(), ['listRuleMeta', 'maskText', 'scanText']);
  // 骨架阶段函数存在但抛 [NOT_IMPLEMENTED]，不能靠纯形状断言假阳性通过。
  assert.doesNotThrow(() => rulekit.listRuleMeta());
  assert.doesNotThrow(() => rulekit.scanText('plain log line'));
  assert.doesNotThrow(() => rulekit.maskText('plain log line'));
});

// ---------------------------------------------------------------------------
// 组 2：长文本片段扫描
// ---------------------------------------------------------------------------

function lineWith(token) {
  return `2026-12-06T10:00:00Z INFO svc=api msg="deploy ${token} done" trace=[abc123]`;
}

const AKIA_PLACEHOLDER = 'AKIA' + 'A'.repeat(16);
const SK_PLACEHOLDER = 'sk-' + 'b'.repeat(20);
const GHP_PLACEHOLDER = 'ghp_' + 'c'.repeat(20);

test('scanText：AKIA 占位串在长文本中被片段命中，span 精确', () => {
  const text = lineWith(AKIA_PLACEHOLDER);
  const result = rulekit.scanText(text);
  assert.equal(result.matched, true);
  const hit = result.hits.find((h) => h.pattern === 'AKIA');
  assert.ok(hit, 'AKIA 应命中');
  assert.equal(text.slice(hit.span.start, hit.span.end), AKIA_PLACEHOLDER);
});

test('scanText：sk- 与 ghp_ 在长文本中均命中', () => {
  const text = lineWith(SK_PLACEHOLDER + ' ' + GHP_PLACEHOLDER);
  const result = rulekit.scanText(text);
  const patterns = result.hits.map((h) => h.pattern);
  assert.ok(patterns.includes('sk-'));
  assert.ok(patterns.includes('ghp_'));
});

test('scanText：URI 口令只遮口令片段，span 不含 scheme/user/host', () => {
  const uri = 'postgres://svc_user:placeholder_secret@db.internal.example:5432/app';
  const text = lineWith(uri);
  const result = rulekit.scanText(text);
  const hit = result.hits.find((h) => h.pattern === 'uri-userinfo-password');
  assert.ok(hit, 'URI 口令应命中');
  assert.equal(text.slice(hit.span.start, hit.span.end), 'placeholder_secret');
});

test('scanText：普通日志行不命中（反例）', () => {
  const result = rulekit.scanText(lineWith('deployment=completed replicas=3'));
  assert.equal(result.matched, false);
  assert.deepEqual(result.hits, []);
});

test('scanText：hits 不含原值字段，span 非枚举', () => {
  const result = rulekit.scanText(lineWith(AKIA_PLACEHOLDER));
  assert.ok(!/value/.test(Object.keys(result.hits[0]).join(',')));
  assert.equal(Object.getOwnPropertyDescriptor(result.hits[0], 'span').enumerable, false);
  assert.doesNotMatch(JSON.stringify(result), /AKIA[A]{16}/);
});

test('scanText：多条命中按 span.start 升序', () => {
  const text = lineWith(GHP_PLACEHOLDER + ' ' + AKIA_PLACEHOLDER);
  const result = rulekit.scanText(text);
  const starts = result.hits.map((h) => h.span.start);
  assert.deepEqual(starts, [...starts].sort((a, b) => a - b));
});

// ---------------------------------------------------------------------------
// 组 3：遮盖与幂等
// ---------------------------------------------------------------------------

test('maskText：只遮命中片段，保留时间戳/trace/上下文', () => {
  const text = lineWith(AKIA_PLACEHOLDER);
  const result = rulekit.maskText(text);
  assert.match(result.text, /2026-12-06T10:00:00Z/);
  assert.match(result.text, /trace=\[abc123\]/);
  assert.match(result.text, /\*{8}/);
  assert.doesNotMatch(result.text, /AKIA[A]{16}/);
});

test('maskText：URI 口令遮盖后 scheme/user/host 保留', () => {
  const uri = 'postgres://svc_user:placeholder_secret@db.internal.example:5432/app';
  const result = rulekit.maskText(lineWith(uri));
  assert.match(result.text, /postgres:\/\/svc_user:\*{8}@db\.internal\.example:5432\/app/);
});

test('maskText：幂等（再次遮盖输出不变）', () => {
  const first = rulekit.maskText(lineWith(AKIA_PLACEHOLDER)).text;
  const second = rulekit.maskText(first).text;
  assert.equal(second, first);
});

test('maskText：返回值不含原值字段，hits 可安全序列化', () => {
  const result = rulekit.maskText(lineWith(SK_PLACEHOLDER));
  assert.deepEqual(Object.keys(result).sort(), ['hits', 'text']);
  assert.doesNotMatch(JSON.stringify(result.hits), /sk-[b]{20}/);
});

// ---------------------------------------------------------------------------
// 组 4：真实日志 + 合成注入（Plan/12 裁决 1）
// ---------------------------------------------------------------------------

function findRealLogs() {
  const dir = 'E:/cloud computing/vm-machine';
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((d) => path.join(dir, d.name, 'vmware.log'))
    .filter((f) => fs.existsSync(f));
}

test('真实日志存量：vmware.log 片段扫描零命中', () => {
  const logs = findRealLogs();
  assert.ok(logs.length > 0, '本机应有真实 vmware.log 样本');
  for (const file of logs) {
    const text = fs.readFileSync(file, 'utf8');
    assert.equal(rulekit.scanText(text).matched, false, `${path.basename(path.dirname(file))} 不应命中凭据`);
  }
});

test('合成注入：以真实日志行为宿主注入占位凭据，片段命中且遮盖零原值', () => {
  const logs = findRealLogs();
  assert.ok(logs.length > 0);
  const text = fs.readFileSync(logs[0], 'utf8').split(/\r?\n/).find((l) => l.trim());
  assert.ok(text, '真实日志应有非空行');
  const injected = `${text} injected=${AKIA_PLACEHOLDER}`;
  const scanned = rulekit.scanText(injected);
  assert.equal(scanned.matched, true);
  const masked = rulekit.maskText(injected);
  assert.doesNotMatch(masked.text, /AKIA[A]{16}/);
  assert.match(masked.text, /\*{8}/);
  assert.ok(masked.text.startsWith(text.slice(0, 20)), '片段外原文应保留');
});
