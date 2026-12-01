'use strict';

// Wave 2 红灯测试（模块层）——对应 PROMPT.md §11.1 / TECH.md §9.1。
// 本文件所有用例在 Wave 1 骨架上必须失败（NOT_IMPLEMENTED）；Wave 2 实现后转绿。
// 验收口径在写测试前已冻结，实现阶段禁止为适配实现而改断言。

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { readEnvFile } = require('../src/sources/env-file');
const { readCiFile } = require('../src/sources/ci');
const { readCloudEnv } = require('../src/sources/cloud');
const { compareSources } = require('../src/compare');
const { hashValue, isSensitiveKey, maskValue } = require('../src/mask');
const { render } = require('../src/report');

const FIXTURES = path.join(__dirname, 'fixtures');
const fixture = (name) => path.join(FIXTURES, name);

// ---------- env-file 来源采集 ----------

test('[RED][env-file] 解析拟真 .env：忽略注释/空行，trim 键值，保留空值键', () => {
  const source = readEnvFile(fixture('app.env'));

  assert.equal(source.type, 'env');
  assert.equal(source.name, 'app.env');
  assert.deepEqual(source.keys.sort(), [
    'API_TOKEN', 'DATABASE_URL', 'EMPTY_VALUE', 'NODE_ENV', 'PORT', 'SPACED_KEY',
  ].sort());
  assert.equal(source.values.PORT, '3000');
  assert.equal(source.values.SPACED_KEY, 'same-value', '键值两侧的空白应被 trim');
  assert.equal(source.values.EMPTY_VALUE, '');
  assert.equal(source.values.NODE_ENV, 'staging');
  assert.match(source.readAt, /^\d{4}-\d{2}-\d{2}T/);
});

test('[RED][env-file] 仅注释的空文件：放行并标记 empty，不抛错', () => {
  const source = readEnvFile(fixture('empty.env'));
  assert.equal(source.type, 'env');
  assert.deepEqual(source.keys, []);
  assert.equal(source.empty, true, '空文件必须显式标记 empty');
});

test('[RED][env-file] 超长值（10k）：不崩溃，值完整保留供哈希使用', () => {
  const source = readEnvFile(fixture('long-value.env'));
  assert.deepEqual(source.keys, ['HUGE']);
  assert.equal(source.values.HUGE.length, 10000);
});

test('[RED][env-file] 非法键名（空键/控制字符）拒绝该行并汇总行号', () => {
  const bad = fixture('bad-key.env');
  const fs = require('node:fs');
  fs.writeFileSync(bad, 'GOOD=1\n=NOKEY\nBAD\n', 'utf8');
  try {
    const source = readEnvFile(bad);
    assert.deepEqual(source.keys, ['GOOD']);
    assert.ok(Array.isArray(source.errors), '必须有 errors 汇总');
    assert.ok(source.errors.some((e) => e.line === 2), '需上报第 2 行空键');
    assert.ok(source.errors.some((e) => e.line === 3), '需上报第 3 行非法行');
  } finally {
    fs.unlinkSync(bad);
  }
});

test('[RED][env-file] 文件不存在：拒绝该来源（抛错），不静默返回空', () => {
  assert.throws(() => readEnvFile(fixture('does-not-exist.env')), /ENOENT|not found|不存在/);
});

// ---------- CI 来源采集 ----------

test('[RED][ci] 从 GitHub Actions YAML 抽取 env/with 键名，不读取密钥值', () => {
  const source = readCiFile(fixture('workflow.yml'));

  assert.equal(source.type, 'ci');
  assert.ok(source.keys.includes('NODE_ENV'));
  assert.ok(source.keys.includes('PORT'));
  assert.ok(source.keys.includes('CI_ONLY_FLAG'));
  assert.ok(source.keys.includes('SPACED_KEY'), 'steps.*.env 中的键也应抽取');
  assert.ok(!Object.keys(source.values).some((k) => /TOKEN|SECRET|KEY/.test(k)), 'CI 来源不得取值');
});

test('[RED][ci] YAML 语法错误：拒绝该来源并上报行号', () => {
  const bad = fixture('bad-workflow.yml');
  const fs = require('node:fs');
  fs.writeFileSync(bad, 'name: bad\n  broken: [unclosed\n', 'utf8');
  try {
    assert.throws(() => readCiFile(bad), /line|行/);
  } finally {
    fs.unlinkSync(bad);
  }
});

// ---------- 云 CLI 来源采集 ----------

test('[RED][cloud] 执行用户指定只读命令并解析 KEY=VALUE 输出', () => {
  const command = `${process.execPath} ${fixture('cloud-cli.js')} drift`;
  const source = readCloudEnv(command, { timeoutMs: 10000 });

  assert.equal(source.type, 'cloud');
  assert.ok(source.keys.includes('CLOUD_ONLY_KEY'));
  assert.equal(source.values.PORT, '9999');
  assert.equal(source.values.DATABASE_URL, 'cloud-value');
});

test('[RED][cloud] 命令不存在：拒绝该来源，错误走 errors 不污染报告', () => {
  const source = readCloudEnv('envdrift-nonexistent-command-xyz', { timeoutMs: 1000 });
  assert.equal(source.type, 'cloud');
  assert.ok(Array.isArray(source.errors) && source.errors.length > 0);
  assert.ok(!JSON.stringify(source).includes('envdrift-nonexistent-command-xyz\n'), 'stderr 摘要需截断');
});

test('[RED][cloud] 超时：放行 + 标记 timeout，不抛错', () => {
  const command = `${process.execPath} -e "setTimeout(()=>{},5000)"`;
  const source = readCloudEnv(command, { timeoutMs: 200 });
  assert.equal(source.type, 'cloud');
  assert.equal(source.timeout, true);
});

// ---------- 哈希与敏感字段 ----------

test('[RED][mask] hashValue 输出 SHA-256 前 8 位', () => {
  assert.equal(hashValue('same-value'), 'ae62841d');
  assert.equal(hashValue('local-value'), 'ec6ed350');
  assert.equal(hashValue(''), 'e3b0c442');
});

test('[RED][mask] isSensitiveKey：键名含 token/secret/key 且值 > 20 才判敏感', () => {
  const long = 'abcdefghijklmnopqrstuvwxyz0123456789';
  assert.equal(isSensitiveKey('API_TOKEN', long), true);
  assert.equal(isSensitiveKey('db_secret', long), true);
  assert.equal(isSensitiveKey('API_KEY', long), true);
  assert.equal(isSensitiveKey('API_TOKEN', 'short'), false, '短值不判敏感');
  assert.equal(isSensitiveKey('PORT', long), false, '普通键名不判敏感');
});

test('[RED][mask] maskValue 对疑似密钥一律掩码，即使显式请求明文', () => {
  const secret = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const masked = maskValue('API_TOKEN', secret, { showValues: true });
  assert.ok(!masked.includes(secret));
  assert.match(masked, /\*/);
});

// ---------- 三方比对 ----------

function source(name, type, values) {
  return { name, type, keys: Object.keys(values), values, readAt: new Date().toISOString() };
}

test('[RED][compare] 三方并集排序、presence 位图与 status 分类正确', () => {
  const report = compareSources([
    source('a.env', 'env', { A: 'same-value', B: 'local-value', D: 'x' }),
    source('ci.yml', 'ci', { A: 'same-value', C: 'y' }),
    source('cloud', 'cloud', { A: 'same-value', B: 'cloud-value', D: 'x' }),
  ]);

  const byKey = Object.fromEntries(report.items.map((i) => [i.key, i]));
  assert.deepEqual(report.items.map((i) => i.key), ['A', 'B', 'C', 'D']);
  assert.equal(byKey.A.status, 'ok');
  assert.deepEqual(byKey.A.presence, { env: true, ci: true, cloud: true });
  assert.equal(byKey.B.status, 'value-diff');
  assert.equal(byKey.C.status, 'extra');
  assert.deepEqual(byKey.C.presence, { env: false, ci: true, cloud: false });
  assert.equal(report.summary.countByStatus['value-diff'], 1);
});

test('[RED][compare] --ignore-case：大小写差异不产生重复键', () => {
  const report = compareSources([
    source('a.env', 'env', { Port: '3000' }),
    source('ci.yml', 'ci', { PORT: '3000' }),
    source('cloud', 'cloud', { port: '3000' }),
  ], { ignoreCase: true });
  assert.equal(report.items.length, 1);
  assert.equal(report.items[0].status, 'ok');
});

test('[RED][compare] 反例：仅一处存在且值为空，不误判 value-diff', () => {
  const report = compareSources([
    source('a.env', 'env', { EMPTY: '' }),
    source('ci.yml', 'ci', {}),
    source('cloud', 'cloud', {}),
  ]);
  assert.equal(report.items[0].status, 'extra');
  assert.notEqual(report.items[0].status, 'value-diff');
});

// ---------- 报告渲染 ----------

test('[RED][report] json 输出字段与 DriftReport 契约一致', () => {
  const report = compareSources([
    source('a.env', 'env', { A: 'same-value' }),
    source('ci.yml', 'ci', { A: 'same-value' }),
    source('cloud', 'cloud', { A: 'same-value' }),
  ]);
  const out = render(report, { format: 'json' });
  const parsed = JSON.parse(out);
  assert.ok(Array.isArray(parsed.sources));
  assert.ok(Array.isArray(parsed.items));
  assert.ok(parsed.summary && parsed.summary.countByStatus);
  assert.match(parsed.generatedAt, /^\d{4}-\d{2}-\d{2}T/);
});

test('[RED][report] table 输出含状态分类且不泄露明文密钥值', () => {
  const secret = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const report = compareSources([
    source('a.env', 'env', { API_TOKEN: secret }),
    source('ci.yml', 'ci', {}),
    source('cloud', 'cloud', { API_TOKEN: secret, CLOUD_BASELINE_KEY: 'z' }),
  ]);
  const out = render(report, { format: 'table', showValues: true });
  assert.match(out, /API_TOKEN/);
  assert.match(out, /missing/);
  assert.ok(!out.includes(secret), '即使 --show-values 也不能输出完整密钥');
});
