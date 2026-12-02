'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { TOOLS } = require('../src/registry');
const { normalizePath, normalizeVersion } = require('../src/normalize');
const { collectTools } = require('../src/collect');
const { run } = require('../src/cli');

const FIXTURES = path.join(__dirname, 'fixtures');

function makeIo() {
  const state = { stdout: '', stderr: '' };
  return {
    state,
    io: {
      out: { write(value) { state.stdout += String(value); } },
      err: { write(value) { state.stderr += String(value); } }
    }
  };
}

function fakeCollect() {
  return async function collect() {
    return [
      { name: 'node', version: 'v22.22.2', path: path.resolve('/fake/node'), status: 'ok' },
      { name: 'npm', version: '10.9.7', path: path.resolve('/fake/npm'), status: 'ok' },
      { name: 'git', version: 'git version 2.55.0', path: path.resolve('/fake/git'), status: 'ok' },
      { name: 'docker', version: '', path: '', status: 'missing' }
    ];
  };
}

test('[RED][registry] 注册表包含 node/npm/git/docker 四项', () => {
  const expected = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'expected-tools.json'), 'utf8'));
  assert.deepEqual(TOOLS.map(tool => tool.name), expected);
  for (const tool of TOOLS) {
    assert.equal(typeof tool.command, 'string');
    assert.ok(Array.isArray(tool.args));
  }
});

test('[RED][normalize] PATH 去空、去重、展开 ~ 且保持顺序', () => {
  const raw = fs
    .readFileSync(path.join(FIXTURES, 'path-sample.txt'), 'utf8')
    .trim()
    .replace(/\{D\}/g, path.delimiter);
  const actual = normalizePath(raw, { home: os.homedir() });
  assert.deepEqual(actual, [path.resolve('/fake/a'), path.resolve(os.homedir(), 'bin')]);
});

test('[RED][normalize] 版本字符串轻量归一为前导数字段', () => {
  assert.deepEqual(normalizeVersion('v22.22.2'), [22, 22, 2]);
  assert.deepEqual(normalizeVersion('22.22.2'), [22, 22, 2]);
  assert.deepEqual(normalizeVersion('git version 2.55.0.windows.3'), [2, 55, 0]);
  assert.deepEqual(normalizeVersion('unknown'), []);
});

test('[RED][collect] 缺失与超时按状态放行，不中断其他工具', async () => {
  const tools = [
    { name: 'ok', command: 'ok', args: ['--version'] },
    { name: 'missing', command: 'missing', args: ['--version'] },
    { name: 'timeout', command: 'timeout', args: ['--version'] }
  ];
  const entries = await collectTools(tools, {
    runner: async (tool) => {
      if (tool.name === 'ok') return { stdout: 'v1.2.3\n', path: '/fake/ok' };
      if (tool.name === 'missing') throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      throw Object.assign(new Error('timeout'), { code: 'TIMEOUT' });
    }
  });
  assert.deepEqual(entries.map(entry => entry.status), ['ok', 'missing', 'timeout']);
  assert.equal(entries[0].version, 'v1.2.3');
  assert.equal(entries[0].path, '/fake/ok');
  assert.equal(entries[1].version, '');
  assert.equal(entries[1].path, '');
  assert.equal(entries[2].version, '');
});

test('[RED][cli] capture 缺 --out 时退出码 2 且 stdout 为空', async () => {
  const { io, state } = makeIo();
  const code = await run(['capture'], { io, env: process.env });
  assert.equal(code, 2);
  assert.equal(state.stdout, '');
  assert.match(state.stderr, /--out/);
});

test('[RED][cli] capture 写合法快照且不泄露环境变量值', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'envfp-red-'));
  const out = path.join(dir, 'fp.json');
  const pathDir = fs.mkdtempSync(path.join(os.tmpdir(), 'envfp-path-'));
  const env = { PATH: pathDir, FAKE_SECRET: 'TOP_SECRET_VALUE_123456' };
  const { io, state } = makeIo();

  const code = await run(['capture', '--out', out], { io, env, collect: fakeCollect() });

  assert.equal(code, 0);
  const text = fs.readFileSync(out, 'utf8');
  assert.equal(text.includes('TOP_SECRET_VALUE_123456'), false);
  assert.equal(state.stdout.includes('TOP_SECRET_VALUE_123456'), false);
  assert.equal(state.stderr.includes('TOP_SECRET_VALUE_123456'), false);

  const snapshot = JSON.parse(text);
  assert.deepEqual(Object.keys(snapshot).sort(), ['arch', 'capturedAt', 'host', 'node', 'os', 'path', 'tools'].sort());
  assert.deepEqual(snapshot.path, [pathDir]);
  assert.equal(snapshot.tools.length, 4);
  assert.equal(snapshot.tools[3].status, 'missing');

  const meta = JSON.parse(state.stdout);
  assert.equal(meta.ok, true);
  assert.equal(meta.file, out);
  assert.equal(meta.count, 4);
});

test('[RED][cli] 目标文件已存在时拒绝覆盖', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'envfp-red-'));
  const out = path.join(dir, 'fp.json');
  fs.writeFileSync(out, 'ORIGINAL');
  const { io, state } = makeIo();

  const code = await run(['capture', '--out', out], { io, env: { PATH: '' }, collect: fakeCollect() });

  assert.equal(code, 2);
  assert.equal(fs.readFileSync(out, 'utf8'), 'ORIGINAL');
  assert.equal(state.stdout, '');
  assert.match(state.stderr, /exists|存在/);
});
