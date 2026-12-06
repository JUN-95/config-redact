'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const templates = require('../src/templates');
const policy = require('../src/policy');
const guard = require('../src/guard');
const bundle = require('../src/bundle');

const BIN = path.resolve(__dirname, '../bin/agentsbx.js');
const EXPECTED_FILES = ['policy.json', 'assume-role.sh', 'assume-role.ps1', 'run.sh', 'run.ps1', 'audit.md'];

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agentsbx-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function runCli(args, options = {}) {
  return spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', ...options });
}

test('AS-01 内置四个任务模板', () => {
  const names = templates.list().map((t) => t.name);
  assert.deepEqual(names, ['read-s3', 'write-log', 'read-k8s', 'deploy-test']);
});

test('AS-02 未知任务模板被拒绝并给出可用项', () => {
  assert.throws(() => templates.get('delete-production'), (err) => {
    assert.equal(err.code, 'UNKNOWN_TASK');
    assert.match(err.message, /read-s3/);
    return true;
  });
});

test('AS-03 每个模板生成的 policy 无 Action 通配符且通过守卫', () => {
  for (const template of templates.list()) {
    const doc = policy.generate(template);
    const actions = doc.Statement[0].Action;
    assert.ok(Array.isArray(actions) && actions.length > 0);
    assert.ok(actions.every((a) => !String(a).includes('*')));
    assert.equal(guard.checkPolicy(doc).ok, true);
  }
});

test('AS-04 守卫拒绝 Action/Resource 通配策略', () => {
  const badAction = { Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: '*', Resource: 'arn:aws:s3:::bucket' }] };
  const badResource = { Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: ['s3:GetObject'], Resource: '*' }] };
  assert.equal(guard.checkPolicy(badAction).ok, false);
  assert.equal(guard.checkPolicy(badResource).ok, false);
});

test('AS-05 duration 25h 被拒，1h/30m 合法', () => {
  assert.throws(() => guard.parseDuration('25h'), (err) => err.code === 'DURATION_EXCEEDED');
  assert.equal(guard.parseDuration('1h').seconds, 3600);
  assert.equal(guard.parseDuration('30m').seconds, 1800);
});

test('AS-06 duration 非正整数被拒', () => {
  assert.throws(() => guard.parseDuration('abc'), (err) => err.code === 'DURATION_INVALID');
  assert.throws(() => guard.parseDuration('0h'), (err) => err.code === 'DURATION_INVALID');
  assert.throws(() => guard.parseDuration('1.5h'), (err) => err.code === 'DURATION_INVALID');
});

test('AS-07 --max-duration 调整上限后 20h 合法', () => {
  assert.equal(guard.parseDuration('20h', '24h').seconds, 72000);
  assert.throws(() => guard.parseDuration('25h', '24h'), (err) => err.code === 'DURATION_EXCEEDED');
});

test('AS-08 三件套齐全且审计清单不可跳过', () => {
  const generated = bundle.generate({ task: 'read-s3', duration: '1h' });
  for (const name of EXPECTED_FILES) assert.ok(generated.files[name], `缺少 ${name}`);
  assert.ok(generated.files['audit.md'].includes('审计清单'));
});

test('AS-09 全部产物无长期密钥特征串', () => {
  const generated = bundle.generate({ task: 'deploy-test', duration: '1h' });
  for (const [name, text] of Object.entries(generated.files)) {
    assert.deepEqual(guard.scanSecretPatterns(text), [], `产物 ${name} 命中长期密钥特征`);
  }
});

test('AS-10 守卫能识别注入的密钥特征（正向对照）', () => {
  assert.ok(guard.scanSecretPatterns('credential=AKIA1234567890123456').length > 0);
  assert.ok(guard.scanSecretPatterns('token=sk-abcdefghijklmnopqrstuvwxyz').length > 0);
});

test('AS-11 脚本 shebang 在首行且人工审批提示紧随其后', () => {
  const generated = bundle.generate({ task: 'read-k8s', duration: '1h' });
  for (const name of ['assume-role.sh', 'run.sh']) {
    const lines = generated.files[name].split(/\r?\n/);
    assert.match(lines[0], /^#!\/usr\/bin\/env bash$/);
    assert.match(lines[1], /人工审批/);
  }
  for (const name of ['assume-role.ps1', 'run.ps1']) {
    const lines = generated.files[name].split(/\r?\n/);
    assert.equal(lines[0], '#Requires -Version 5.1');
    assert.match(lines[1], /人工审批/);
  }
});

test('AS-12 policy.json 结构合法且 duration 注入脚本', () => {
  const generated = bundle.generate({ task: 'write-log', duration: '45m' });
  const doc = JSON.parse(generated.files['policy.json']);
  assert.equal(doc.Version, '2012-10-17');
  assert.equal(doc.Statement[0].Effect, 'Allow');
  assert.match(generated.files['assume-role.sh'], /2700/);
  assert.match(generated.files['run.sh'], /2700/);
});

test('AS-13 审计清单含记录事件、保留期与告警条件', () => {
  const generated = bundle.generate({ task: 'read-s3', duration: '1h' });
  const text = generated.files['audit.md'];
  assert.match(text, /记录事件/);
  assert.match(text, /90\s*天/);
  assert.match(text, /告警条件/);
  assert.match(text, /人工审批/);
});

test('AS-14 templates --list 退出 0 并列出全部模板', () => {
  const run = runCli(['templates', '--list']);
  assert.equal(run.status, 0, run.stderr);
  for (const name of ['read-s3', 'write-log', 'read-k8s', 'deploy-test']) {
    assert.ok(run.stdout.includes(name));
  }
});

test('AS-15 CLI generate 写出全部产物', (t) => {
  const dir = tmpDir(t);
  const out = path.join(dir, 'sandbox');
  const run = runCli(['generate', '--task', 'read-s3', '--duration', '1h', '--out', out]);
  assert.equal(run.status, 0, run.stderr);
  for (const name of EXPECTED_FILES) {
    assert.equal(fs.existsSync(path.join(out, name)), true, `缺少 ${name}`);
  }
});

test('AS-16 --format json 输出机器可读摘要', (t) => {
  const dir = tmpDir(t);
  const out = path.join(dir, 'sandbox');
  const run = runCli(['generate', '--task', 'read-k8s', '--duration', '30m', '--out', out, '--format', 'json']);
  assert.equal(run.status, 0, run.stderr);
  const summary = JSON.parse(run.stdout);
  assert.equal(summary.task, 'read-k8s');
  assert.equal(summary.seconds, 1800);
  assert.deepEqual(summary.files, EXPECTED_FILES);
});

test('AS-17 输出目录非空时拒绝覆盖且原文件字节不变', (t) => {
  const dir = tmpDir(t);
  const out = path.join(dir, 'sandbox');
  fs.mkdirSync(out);
  const keep = path.join(out, 'keep.txt');
  fs.writeFileSync(keep, 'DO-NOT-TOUCH');
  const run = runCli(['generate', '--task', 'read-s3', '--out', out]);
  assert.equal(run.status, 2);
  assert.equal(fs.readFileSync(keep, 'utf8'), 'DO-NOT-TOUCH');
  assert.equal(fs.readdirSync(out).length, 1);
});

test('AS-18 duration 25h 退出 1 且不创建目录', (t) => {
  const dir = tmpDir(t);
  const out = path.join(dir, 'sandbox');
  const run = runCli(['generate', '--task', 'read-s3', '--duration', '25h', '--out', out]);
  assert.equal(run.status, 1);
  assert.equal(fs.existsSync(out), false);
});

test('AS-19 未知 task 退出 1 并列出可用模板', () => {
  const run = runCli(['generate', '--task', 'delete-prod', '--out', path.join(os.tmpdir(), 'agentsbx-never')]);
  assert.equal(run.status, 1);
  assert.match(run.stderr, /read-s3/);
});

test('AS-20 --no-audit 视为参数错误（退出 1）', (t) => {
  const dir = tmpDir(t);
  const out = path.join(dir, 'sandbox');
  const run = runCli(['generate', '--task', 'read-s3', '--out', out, '--no-audit']);
  assert.equal(run.status, 1);
  assert.equal(fs.existsSync(out), false);
});

test('AS-21 重复生成到不同目录产物字节一致', (t) => {
  const dir = tmpDir(t);
  for (const name of ['a', 'b']) {
    const run = runCli(['generate', '--task', 'deploy-test', '--duration', '1h', '--out', path.join(dir, name)]);
    assert.equal(run.status, 0, run.stderr);
  }
  for (const file of EXPECTED_FILES) {
    const a = fs.readFileSync(path.join(dir, 'a', file));
    const b = fs.readFileSync(path.join(dir, 'b', file));
    assert.deepEqual(a, b, `${file} 非幂等`);
  }
});

test('AS-22 缺少 --out 时退出 1', () => {
  const run = runCli(['generate', '--task', 'read-s3', '--duration', '1h']);
  assert.equal(run.status, 1);
});

test('AS-23 自定义 24h 上限允许 20h 生成', (t) => {
  const dir = tmpDir(t);
  const out = path.join(dir, 'sandbox');
  const run = runCli(['generate', '--task', 'read-s3', '--duration', '20h', '--max-duration', '24h', '--out', out]);
  assert.equal(run.status, 0, run.stderr);
  assert.match(fs.readFileSync(path.join(out, 'run.sh'), 'utf8'), /72000/);
});

test('AS-24 --max-duration=6h 等号形式可用', (t) => {
  const dir = tmpDir(t);
  const out = path.join(dir, 'sandbox');
  const run = runCli(['generate', '--task', 'read-s3', '--duration', '30m', '--max-duration=6h', '--out', out]);
  assert.equal(run.status, 0, run.stderr);
  assert.match(fs.readFileSync(path.join(out, 'run.sh'), 'utf8'), /1800/);
});

test('AS-25 --out 指向文件时干净拒绝且不改动原文件', (t) => {
  const dir = tmpDir(t);
  const file = path.join(dir, 'not-a-dir');
  fs.writeFileSync(file, 'KEEP');
  const run = runCli(['generate', '--task', 'read-s3', '--out', file]);
  assert.equal(run.status, 2);
  assert.match(run.stderr, /输出路径/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'KEEP');
});
