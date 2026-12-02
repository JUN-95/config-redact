'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const BIN = path.join(ROOT, 'bin', 'envdrift.js');
const FIX = path.join(__dirname, 'fixtures');

function invoke(args) {
  const r = spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', windowsHide: true });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}

function source(name, type, values) {
  return { name, type, keys: Object.keys(values), values, readAt: new Date().toISOString() };
}

// ---------- 1. registry 注册/查询/列举 ----------

test('[RED][registry] 内置 env/ci/cloud 已注册，可查询与列举', () => {
  const registry = require('../src/sources/registry');
  const types = registry.listSources();
  assert.ok(Array.isArray(types));
  for (const type of ['env', 'ci', 'cloud']) {
    assert.ok(types.includes(type), `应注册内置类型 ${type}`);
    const adapter = registry.getSource(type);
    assert.ok(adapter && typeof adapter.read === 'function');
  }
});

test('[RED][registry] registerSource 可注册新类型并可被 readSource 调用', () => {
  const registry = require('../src/sources/registry');
  registry.registerSource('unit-test-src', {
    type: 'unit-test-src',
    read(input, options = {}) {
      return {
        name: 'unit-test-src', type: 'unit-test-src',
        keys: [input], values: { [input]: options.tag || 'v' },
        readAt: new Date().toISOString(),
      };
    },
  });
  assert.ok(registry.listSources().includes('unit-test-src'));
  const out = registry.readSource('unit-test-src', 'INJECTED', { tag: 'tagged' });
  assert.equal(out.type, 'unit-test-src');
  assert.deepEqual(out.keys, ['INJECTED']);
  assert.equal(out.values.INJECTED, 'tagged');
});

test('[RED][registry] 未知类型 readSource 抛错并列出可用类型', () => {
  const registry = require('../src/sources/registry');
  assert.throws(() => registry.readSource('no-such-source', 'x'), (error) => {
    assert.match(error.message, /no-such-source/);
    assert.match(error.message, /env/);
    assert.match(error.message, /cloud/);
    return true;
  });
});

test('[RED][registry] 重复注册同类型被拒绝（避免静默覆盖）', () => {
  const registry = require('../src/sources/registry');
  assert.throws(() => registry.registerSource('env', { type: 'env', read() {} }), /已注册/);
});

// ---------- 2. compare 动态 presence，保持 cloud 基准 ----------

test('[RED][compare] 默认三方 presence 严格三键（门禁守护）', () => {
  const { compareSources } = require('../src/compare');
  const report = compareSources([
    source('a.env', 'env', { A: 'v' }),
    source('ci.yml', 'ci', { A: 'v' }),
    source('cloud', 'cloud', { A: 'v' }),
  ]);
  assert.deepEqual(report.items[0].presence, { env: true, ci: true, cloud: true });
});

test('[RED][compare] 第4来源加入后 presence 扩展，status 仍按 cloud 基准', () => {
  const { compareSources } = require('../src/compare');
  const report = compareSources([
    source('a.env', 'env', { SHARED: 'x', LOCAL_ONLY: 'l' }),
    source('ci.yml', 'ci', { SHARED: 'x' }),
    source('cloud', 'cloud', { SHARED: 'x' }),
    source('extra.json', 'json', { SHARED: 'x', JSON_ONLY: 'j' }),
  ]);
  const byKey = Object.fromEntries(report.items.map((i) => [i.key, i]));
  assert.deepEqual(byKey.SHARED.presence, { env: true, ci: true, cloud: true, json: true });
  assert.equal(byKey.SHARED.status, 'ok');
  // cloud 基准不变：cloud 没有的键仍是 extra
  assert.equal(byKey.LOCAL_ONLY.status, 'extra');
  assert.equal(byKey.JSON_ONLY.status, 'extra');
  assert.equal(byKey.JSON_ONLY.presence.json, true);
});

test('[RED][compare] 插件来源值不同不改变 cloud 基准结论（插件值不参与基准判定）', () => {
  const { compareSources } = require('../src/compare');
  const report = compareSources([
    source('a.env', 'env', {}),
    source('ci.yml', 'ci', {}),
    source('cloud', 'cloud', { CLOUD_KEY: 'c' }),
    source('extra.json', 'json', { CLOUD_KEY: 'different' }),
  ]);
  // cloud 有、env/ci 都无 → missing；插件值不同不触发 value-diff
  assert.equal(report.items[0].status, 'missing');
  assert.equal(report.items[0].presence.json, true);
  assert.ok(report.items[0].valueHash.json);
});

// ---------- 3. 第4来源 json ----------

test('[RED][source][json] 读取 JSON 环境变量文件，键值为扁平对象', () => {
  const { readJsonFile } = require('../src/sources/json');
  const file = path.join(FIX, 'vars.json');
  const out = readJsonFile(file);
  assert.equal(out.type, 'json');
  assert.ok(out.keys.includes('FROM_JSON'));
  assert.equal(out.values.FROM_JSON, 'json-value');
  assert.ok(Array.isArray(out.errors));
});

test('[RED][source][json] 文件不存在抛错，不静默返回空', () => {
  const { readJsonFile } = require('../src/sources/json');
  assert.throws(() => readJsonFile(path.join(FIX, 'not-exist.json')), /ENOENT/);
});

test('[RED][source][json] 非法 JSON 显式报错含行号信息', () => {
  const { readJsonFile } = require('../src/sources/json');
  assert.throws(() => readJsonFile(path.join(FIX, 'invalid.json')), /JSON/);
});

// ---------- 4. CLI --source 参数 ----------

test('[RED][cli] --source 可重复，扩展 presence 到插件来源', () => {
  const r = invoke([
    'scan',
    '--local', path.join(FIX, 'app.env'),
    '--ci', path.join(FIX, 'workflow.yml'),
    '--cloud', `${process.execPath} ${path.join(FIX, 'cloud-cli.js')} drift`,
    '--source', `json=${path.join(FIX, 'vars.json')}`,
    '--format', 'json',
  ]);
  assert.equal(r.status, 1, `stderr=${r.stderr}`);
  const report = JSON.parse(r.stdout);
  assert.ok(report.sources.some((s) => s.type === 'json'));
  assert.ok(report.items.some((i) => i.presence.json === true));
});

test('[RED][cli] 未知 --source 类型退出码 2 并列出可用类型', () => {
  const r = invoke([
    'scan',
    '--local', path.join(FIX, 'app.env'),
    '--ci', path.join(FIX, 'workflow.yml'),
    '--cloud', `${process.execPath} ${path.join(FIX, 'cloud-cli.js')} drift`,
    '--source', 'unknown-xyz=value',
    '--format', 'json',
  ]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /unknown-xyz/);
  assert.match(r.stderr, /env/);
});

test('[RED][cli] --source 缺值退出码 2', () => {
  const r = invoke([
    'scan',
    '--local', path.join(FIX, 'app.env'),
    '--ci', path.join(FIX, 'workflow.yml'),
    '--cloud', `${process.execPath} ${path.join(FIX, 'cloud-cli.js')} drift`,
    '--source',
  ]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--source 缺少值/);
});

test('[RED][cli] check 模式同样支持 --source 且拒绝 --show-values', () => {
  const base = [
    'check',
    '--local', path.join(FIX, 'app.env'),
    '--ci', path.join(FIX, 'workflow.yml'),
    '--cloud', `${process.execPath} ${path.join(FIX, 'cloud-cli.js')} drift`,
    '--source', `json=${path.join(FIX, 'vars.json')}`,
  ];
  const ok = invoke(base);
  assert.equal(ok.status, 1, `stderr=${ok.stderr}`);
  assert.match(ok.stdout, /^## envdrift/m);
  const bad = invoke([...base, '--show-values']);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /show-values/);
});

// ---------- 5. 安全：插件来源密钥零泄露 ----------

test('[RED][security] 插件来源的明文密钥不出现在 scan/check 输出', () => {
  const secret = 'plugin-super-secret-token-0123456789';
  const args = [
    'scan',
    '--local', path.join(FIX, 'app.env'),
    '--ci', path.join(FIX, 'workflow.yml'),
    '--cloud', `${process.execPath} ${path.join(FIX, 'cloud-cli.js')} drift`,
    '--source', `json=${path.join(FIX, 'secret-vars.json')}`,
    '--format', 'json',
    '--show-values',
  ];
  const r = invoke(args);
  const combined = `${r.stdout}\n${r.stderr}`;
  assert.ok(!combined.includes(secret), '插件来源密钥明文泄露');
});
