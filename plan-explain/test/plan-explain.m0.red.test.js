'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { loadPlan, validatePlan, normalizePlan } = require('../src/plan');
const { classifyChange, countChanges } = require('../src/classify');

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

// 真实 terraform 1.13.3 / format_version 1.2 的结构骨架（Plan/16 实测）：
// actions/before/after 嵌在 change 子对象内，不是 resource_changes[] 的扁平字段。
function realPlanFixture(changes = [], overrides = {}) {
  return {
    format_version: '1.2',
    terraform_version: '1.13.3',
    applyable: true,
    complete: true,
    errored: false,
    resource_changes: changes.map((c, i) => ({
      address: c.address || `res.type${i}`,
      mode: c.mode || 'managed',
      type: c.type || 'null_resource',
      name: c.name || `r${i}`,
      provider_name: c.provider_name || 'registry.terraform.io/hashicorp/null',
      change: {
        actions: c.actions || ['no-op'],
        before: c.before === undefined ? null : c.before,
        after: c.after === undefined ? null : c.after,
        after_unknown: c.after_unknown || {},
        after_sensitive: c.after_sensitive || {}
      }
    })),
    ...overrides
  };
}

function writeTemp(name, content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planx-m0-'));
  const file = path.join(dir, name);
  fs.writeFileSync(file, content);
  return { dir, file };
}

test('M0-01 导出面齐全且可被调用（骨架 phase 必然失败）', () => {
  assert.equal(typeof loadPlan, 'function');
  assert.equal(typeof validatePlan, 'function');
  assert.equal(typeof normalizePlan, 'function');
  assert.equal(typeof classifyChange, 'function');
  assert.equal(typeof countChanges, 'function');
  // 调用即抛 NOT_IMPLEMENTED（骨架），实现后应返回结构
  const result = normalizePlan(realPlanFixture(), { source: 'x.json' });
  assert.equal(result.source, path.resolve('x.json'));
});

test('M0-02 loadPlan 直接读取 JSON 文件并返回解析对象', () => {
  const fixture = realPlanFixture();
  const { dir, file } = writeTemp('plan.json', JSON.stringify(fixture));
  try {
    const parsed = loadPlan(file);
    assert.equal(parsed.format_version, '1.2');
    assert.ok(Array.isArray(parsed.resource_changes));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M0-03 validatePlan 拒绝损坏 JSON 与缺字段并汇总缺失项', () => {
  assert.throws(() => validatePlan({ format_version: '1.2' }), /resource_changes/);
  assert.throws(() => validatePlan(null), /JSON/);
});

test('M0-04 validatePlan 对未知 terraform_version 放行并标记 version-unknown', () => {
  const result = validatePlan(realPlanFixture([], { terraform_version: undefined }));
  assert.ok(result.warnings.some((w) => w.code === 'version-unknown'));
});

test('M0-05 normalizePlan 把 change.actions 映射到扁平 Change.actions', () => {
  const fixture = realPlanFixture([
    { address: 'aws_instance.web', type: 'aws_instance', name: 'web', actions: ['create'] }
  ]);
  const result = normalizePlan(fixture, { source: 'p.json' });
  assert.equal(result.changes.length, 1);
  assert.equal(result.changes[0].address, 'aws_instance.web');
  assert.equal(result.changes[0].type, 'aws_instance');
  assert.deepEqual(result.changes[0].actions, ['create']);
  assert.equal(result.changes[0].mode, 'managed');
  assert.ok(result.changes[0].providerName);
});

test('M0-06 normalizePlan 只保留 after_unknown / after_sensitive 的键名不取值', () => {
  const fixture = realPlanFixture([
    {
      address: 'aws_db_instance.main',
      type: 'aws_db_instance',
      actions: ['update'],
      after_unknown: { password: true, endpoint: true },
      after_sensitive: { password: true }
    }
  ]);
  const result = normalizePlan(fixture, { source: 'p.json' });
  const change = result.changes[0];
  assert.deepEqual(change.afterUnknownKeys, ['password', 'endpoint']);
  assert.deepEqual(change.afterSensitiveKeys, ['password']);
  assert.ok(!JSON.stringify(change).includes('true'));
});

test('M0-07 classifyChange 映射 create/delete/update/replace/noop', () => {
  assert.equal(classifyChange(['create']), 'create');
  assert.equal(classifyChange(['delete']), 'delete');
  assert.equal(classifyChange(['delete', 'create']), 'replace');
  assert.equal(classifyChange(['update']), 'update');
  assert.equal(classifyChange(['no-op']), 'noop');
});

test('M0-08 classifyChange 对未知 actions 返回 unknown 而非臆测', () => {
  assert.equal(classifyChange(['read']), 'unknown');
  assert.equal(classifyChange([]), 'unknown');
  assert.equal(classifyChange(null), 'unknown');
});

test('M0-09 countChanges 统计各类型与总数', () => {
  const changes = [
    { actions: ['create'] },
    { actions: ['delete'] },
    { actions: ['delete', 'create'] },
    { actions: ['update'] },
    { actions: ['no-op'] },
    { actions: ['create'] }
  ].map((c, i) => ({ address: `r${i}`, actions: c.actions, type: 't', name: 'n' }));
  const counts = countChanges(changes);
  assert.equal(counts.create, 2);
  assert.equal(counts.delete, 1);
  assert.equal(counts.replace, 1);
  assert.equal(counts.update, 1);
  assert.equal(counts.noop, 1);
  assert.equal(counts.total, 6);
});

test('M0-10 空 plan 的 counts 全 0 且 changes 为空数组', () => {
  const result = normalizePlan(realPlanFixture(), { source: 'empty.json' });
  assert.deepEqual(result.counts, { create: 0, update: 0, delete: 0, replace: 0, noop: 0, total: 0 });
  assert.deepEqual(result.changes, []);
});

test('M0-11 normalizePlan 的 source 为 path.resolve 生成的绝对路径', async () => {
  const { run } = require('../src/cli');
  const { dir, file } = writeTemp('plan.json', JSON.stringify(realPlanFixture()));
  try {
    const t = makeIo();
    const code = await run([file, '--format', 'json'], t.io, {});
    assert.equal(code, 0);
    const payload = JSON.parse(t.state.stdout);
    assert.equal(payload.source, path.resolve(file));
    assert.ok(path.isAbsolute(payload.source));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
