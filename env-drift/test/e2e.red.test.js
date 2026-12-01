'use strict';

// Wave 2 红灯测试（端到端）——对应 PROMPT.md §11.1 五类必测 + §11.2 三条验收标准。
// 每个用例从真实 CLI 入口驱动，断言退出码与实际输出；骨架阶段必须全部失败。

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const CLI = path.join(ROOT, 'bin', 'envdrift.js');
const FIXTURES = path.join(__dirname, 'fixtures');
const fixture = (name) => path.join(FIXTURES, name);
const cloudCmd = (mode) => `${process.execPath} ${fixture('cloud-cli.js')} ${mode}`;

function scan(args) {
  return spawnSync(process.execPath, [CLI, 'scan', ...args], { encoding: 'utf8', cwd: ROOT });
}

function baseArgs(mode) {
  return [
    '--local', fixture('app.env'),
    '--ci', fixture('workflow.yml'),
    '--cloud', cloudCmd(mode),
  ];
}

// ---------- 必测用例 1：三类来源齐全，含 missing 与 value-diff ----------

test('[RED][E2E] 三来源齐全：status 分类正确且退出码 1', () => {
  const r = scan([...baseArgs('drift'), '--format', 'json']);
  assert.equal(r.status, 1, `期望退出码 1，实际 ${r.status}；stderr=${r.stderr}`);

  const report = JSON.parse(r.stdout);
  const byKey = Object.fromEntries(report.items.map((i) => [i.key, i]));
  assert.equal(byKey.PORT.status, 'value-diff');
  assert.equal(byKey.CLOUD_ONLY_KEY.status, 'missing');
  assert.equal(byKey.CI_ONLY_FLAG.status, 'extra');
  assert.equal(byKey.SPACED_KEY.status, 'ok');
});

// ---------- 必测用例 2：三方完全一致 ----------

test('[RED][E2E] 三方完全一致：退出码 0 且报告无漂移', () => {
  const r = scan([...baseArgs('consistent'), '--format', 'json']);
  assert.equal(r.status, 0, `期望退出码 0，实际 ${r.status}；stderr=${r.stderr}`);

  const report = JSON.parse(r.stdout);
  assert.ok(report.items.every((i) => i.status === 'ok'));
  assert.equal(report.summary.countByStatus['value-diff'] || 0, 0);
  assert.equal(report.summary.countByStatus.missing || 0, 0);
});

// ---------- 必测用例 3：云命令缺失 ----------

test('[RED][E2E] 云命令缺失：该来源 failed，其余来源仍产出报告', () => {
  const r = scan([
    '--local', fixture('app.env'),
    '--ci', fixture('workflow.yml'),
    '--cloud', 'envdrift-nonexistent-command-xyz',
    '--format', 'json',
  ]);
  const report = JSON.parse(r.stdout);
  const cloud = report.sources.find((s) => s.type === 'cloud');
  assert.ok(cloud, '报告必须仍包含 cloud 来源条目');
  assert.equal(cloud.status, 'failed');
  assert.ok(report.items.some((i) => i.key === 'NODE_ENV'), '本地/CI 来源仍需正常产出');
});

// ---------- 必测用例 4：敏感键即使 --show-values 也掩码 ----------

test('[RED][E2E] SECRET 键不同值：--show-values 仍掩码且退出码 1', () => {
  const secret = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const r = scan([...baseArgs('secret'), '--format', 'json', '--show-values']);
  assert.equal(r.status, 1);
  assert.ok(!r.stdout.includes(secret), '报告中不得出现完整密钥值');
  assert.ok(!r.stderr.includes(secret), 'stderr 中不得出现完整密钥值');

  const report = JSON.parse(r.stdout);
  const item = report.items.find((i) => i.key === 'API_TOKEN');
  assert.ok(item, '报告应包含 API_TOKEN 项');
  assert.ok(!JSON.stringify(item).includes(secret));
});

// ---------- 必测用例 5：空 .env 与超长值 ----------

test('[RED][E2E] 空 .env 与 10k 超长值：不崩溃，超长值只输出哈希', () => {
  const r = scan([
    '--local', fixture('long-value.env'),
    '--ci', fixture('empty.env'),
    '--cloud', cloudCmd('consistent'),
    '--format', 'json',
  ]);
  assert.ok([0, 1].includes(r.status), `不应崩溃；实际 ${r.status}`);
  assert.ok(!r.stderr.includes('RangeError') && !r.stderr.includes('Maximum call stack'));

  const report = JSON.parse(r.stdout);
  const huge = report.items.find((i) => i.key === 'HUGE');
  assert.ok(huge, '报告应包含 HUGE 键');
  assert.ok(!JSON.stringify(report).includes('abcdefghijklmnopqrstuvwxyz0123456789abcdefghij'));
  assert.match(huge.valueHash.env, /^[0-9a-f]{8}$/);
});

// ---------- 验收标准 3：三个退出码分支全覆盖 ----------

test('[RED][E2E] 退出码 2：缺少必需参数时输入错误', () => {
  const r = scan(['--format', 'json']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--local|--ci|--cloud/);
});

test('[RED][E2E] stdout 只含结构化结果，警告走 stderr', () => {
  const r = scan([...baseArgs('drift'), '--show-values', '--format', 'json']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /明文|警告|WARNING|mask/i, '--show-values 必须向 stderr 输出警告');
  assert.doesNotThrow(() => JSON.parse(r.stdout), 'stdout 必须是纯 JSON');
});
