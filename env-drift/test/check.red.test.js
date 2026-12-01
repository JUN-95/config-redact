'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { compareSources } = require('../src/compare');
const { render } = require('../src/report');

const ROOT = path.resolve(__dirname, '..');
const BIN = path.join(ROOT, 'bin', 'envdrift.js');
const FIXTURES = path.join(__dirname, 'fixtures');
const LOCAL = path.join(FIXTURES, 'app.env');
const CI = path.join(FIXTURES, 'workflow.yml');
const CLOUD = path.join(FIXTURES, 'cloud-cli.js');

function invoke(args) {
  return spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', cwd: ROOT });
}

function checkArgs(mode) {
  return ['check', '--local', LOCAL, '--ci', CI, '--cloud', `${process.execPath} ${CLOUD} ${mode}`];
}

function secretValue() {
  const output = spawnSync(process.execPath, [CLOUD, 'secret'], { encoding: 'utf8' }).stdout;
  const line = String(output).split(/\r?\n/).find((text) => text.startsWith('API_TOKEN='));
  return line ? line.slice('API_TOKEN='.length).trim() : null;
}

test('[RED][check] 帮助列出 check 命令与 markdown 格式，退出码 0', () => {
  const r = invoke(['check', '--help']);
  assert.equal(r.status, 0, `stderr=${r.stderr}`);
  assert.match(r.stdout, /envdrift check/);
  assert.match(r.stdout, /--format markdown/);
});

test('[RED][check] 缺少来源参数时拒绝，退出码 2 且 stdout 为空', () => {
  const r = invoke(['check', '--format', 'json']);
  assert.equal(r.status, 2, `stderr=${r.stderr}`);
  assert.match(r.stderr, /缺少必需参数/);
  assert.equal(r.stdout, '');
});

test('[RED][check] drift 场景输出 PR 评论 markdown，退出码 1', () => {
  const r = invoke(checkArgs('drift'));
  assert.equal(r.status, 1, `stderr=${r.stderr}`);
  assert.match(r.stdout, /^## envdrift/m);
  assert.match(r.stdout, /❌/);
  assert.match(r.stdout, /DATABASE_URL/);
  assert.match(r.stdout, /value-diff/);
  assert.match(r.stdout, /missing/);
  assert.match(r.stdout, /extra/);
  assert.doesNotMatch(r.stdout, /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
});

test('[RED][check] consistent 场景输出无漂移结论，退出码 0', () => {
  const r = invoke(checkArgs('consistent'));
  assert.equal(r.status, 0, `stderr=${r.stderr}`);
  assert.match(r.stdout, /✅/);
  assert.match(r.stdout, /未发现/);
  assert.doesNotMatch(r.stdout, /DATABASE_URL/);
});

test('[RED][check] json 格式携带分类统计且不含来源明文与错误原文', () => {
  const r = invoke([...checkArgs('drift'), '--format', 'json']);
  assert.equal(r.status, 1, `stderr=${r.stderr}`);
  const report = JSON.parse(r.stdout);
  assert.equal(report.summary.countByStatus['value-diff'], 2);
  assert.equal(report.summary.countByStatus.missing, 1);
  assert.equal(report.summary.countByStatus.extra, 4);
  assert.ok(report.sources.every((source) => !('values' in source)));
  assert.ok(report.sources.every((source) => (source.errors || []).every((error) => !('message' in error))));
});

test('[RED][check] table 格式仍可输出，退出码 1', () => {
  const r = invoke([...checkArgs('drift'), '--format', 'table']);
  assert.equal(r.status, 1, `stderr=${r.stderr}`);
  assert.match(r.stdout, /STATUS/);
  assert.match(r.stdout, /DATABASE_URL/);
});

test('[RED][check] 拒绝 --show-values，退出码 2 且 stdout 为空', () => {
  const r = invoke([...checkArgs('drift'), '--show-values']);
  assert.equal(r.status, 2, `stderr=${r.stderr}`);
  assert.match(r.stderr, /show-values/);
  assert.equal(r.stdout, '');
});

test('[RED][check] 非法 --format 被拒绝，退出码 2', () => {
  const r = invoke([...checkArgs('drift'), '--format', 'yaml']);
  assert.equal(r.status, 2, `stderr=${r.stderr}`);
  assert.match(r.stderr, /不支持的 --format/);
});

test('[RED][check] 云命令失败标记 failed 但不回显 stderr 原文', () => {
  const args = ['check', '--local', LOCAL, '--ci', CI, '--cloud', 'envdrift-nonexistent-command-xyz'];
  const r = invoke(args);
  assert.equal(r.status, 1, `stderr=${r.stderr}`);
  assert.match(r.stdout, /failed/);
  assert.doesNotMatch(r.stdout, /spawnSync|ENOENT|spawn-error.*message/);
});

test('[RED][check] secret 样本在 markdown 与 stderr 中均搜不到完整值', () => {
  const value = secretValue();
  assert.ok(value && value.length > 20, 'secret fixture 必须含长值');
  const r = invoke(checkArgs('secret'));
  assert.equal(r.status, 1, `stderr=${r.stderr}`);
  assert.doesNotMatch(r.stdout + r.stderr, new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});

test('[RED][check] 重复执行 markdown 输出逐字一致', () => {
  const first = invoke(checkArgs('drift'));
  const second = invoke(checkArgs('drift'));
  assert.equal(first.status, 1);
  assert.equal(second.status, 1);
  assert.equal(first.stdout, second.stdout);
});

test('[RED][check] scan 不接受 markdown 格式，接口边界保持分离', () => {
  const args = ['scan', '--local', LOCAL, '--ci', CI, '--cloud', `${process.execPath} ${CLOUD} drift`, '--format', 'markdown'];
  const r = invoke(args);
  assert.equal(r.status, 2, `stderr=${r.stderr}`);
  assert.match(r.stderr, /不支持的 --format/);
});

test('[RED][check] json 输出无时间戳且重复执行逐字一致', () => {
  const args = [...checkArgs('drift'), '--format', 'json'];
  const first = invoke(args);
  const second = invoke(args);
  assert.equal(first.status, 1);
  assert.equal(second.status, 1);
  assert.doesNotMatch(first.stdout, /"generatedAt"|"readAt"/);
  assert.equal(first.stdout, second.stdout);
});

test('[RED][check] report.render 支持 markdown 且剥离 errors.message', () => {
  const source = {
    name: 'cloud', type: 'cloud', keys: ['API_TOKEN'], values: { API_TOKEN: 'very-secret-value' },
    readAt: '2026-01-01T00:00:00.000Z', errors: [{ reason: 'nonzero-exit', message: 'echo secret-value', exitCode: 1 }],
  };
  const report = compareSources([source]);
  const out = render(report, { format: 'markdown' });
  assert.match(out, /^## envdrift/m);
  assert.doesNotMatch(out, /echo secret-value|very-secret-value/);
  assert.doesNotMatch(out, /2026-01-01T00:00:00/);
});
