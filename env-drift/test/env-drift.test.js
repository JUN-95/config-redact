'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const CLI = path.join(ROOT, 'bin', 'envdrift.js');

function invoke(args) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', cwd: ROOT });
}

test('模块契约：6 个模块的导出函数均已定义', () => {
  const { readEnvFile } = require('../src/sources/env-file');
  const { readCiFile } = require('../src/sources/ci');
  const { readCloudEnv } = require('../src/sources/cloud');
  const { compareSources } = require('../src/compare');
  const mask = require('../src/mask');
  const { render } = require('../src/report');

  assert.equal(typeof readEnvFile, 'function');
  assert.equal(typeof readCiFile, 'function');
  assert.equal(typeof readCloudEnv, 'function');
  assert.equal(typeof compareSources, 'function');
  assert.equal(typeof mask.hashValue, 'function');
  assert.equal(typeof mask.isSensitiveKey, 'function');
  assert.equal(typeof mask.maskValue, 'function');
  assert.equal(typeof render, 'function');
});

test('CLI：无参数输出帮助且退出码 0', () => {
  const r = invoke([]);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /envdrift v0\.1\.0/);
  assert.match(r.stdout, /环境变量漂移检测器/);
  assert.equal(r.stderr, '');
});

test('CLI：--version 输出版本号且退出码 0', () => {
  const r = invoke(['--version']);
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), '0.1.0');
});

test('CLI：scan --help 输出 scan 专属帮助', () => {
  const r = invoke(['scan', '--help']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /--local <path>/);
  assert.match(r.stdout, /--cloud "<cmd>"/);
});

test('CLI：未知命令退出码 2 且错误走 stderr', () => {
  const r = invoke(['frobnicate']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /未知命令: frobnicate/);
  assert.equal(r.stdout, '');
});

test('CLI：scan 缺少必需参数时退出码 2 且错误走 stderr', () => {
  const r = invoke(['scan', '--local', '.env']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--local|--ci|--cloud/);
  assert.equal(r.stdout, '');
});

test('契约：文件不存在时抛错而非静默返回成功', () => {
  const { readEnvFile } = require('../src/sources/env-file');
  assert.throws(() => readEnvFile('x.env'), /ENOENT|not found|不存在/);
});
