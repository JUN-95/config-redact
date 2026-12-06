'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { run } = require('../src/cli');
const { estimateChanges } = require('../src/estimate');
const { emitCostMd } = require('../src/report');
const { makeChange, withTempJson, captureIo } = require('../helper');
const defaultPrices = require('../prices/default.json');

const REGION = ['--region', 'ap-east-1'];

test('R-01 resource_changes 含 null 时 run 返回 2 而非抛异常', async () => {
  const probe = withTempJson({ format_version: '1.2', terraform_version: '1.13.3', resource_changes: [null] });
  try {
    const io = captureIo();
    const code = await run([probe.file, ...REGION, '--format', 'json'], io);
    assert.equal(code, 2);
    assert.match(io.stderr(), /resource_changes/);
    assert.equal(io.stdout(), '');
  } finally {
    probe.cleanup();
  }
});

test('R-02 --with-risk 遇到 null 变更项同样返回 2', async () => {
  const probe = withTempJson({ format_version: '1.2', terraform_version: '1.13.3', resource_changes: [null] });
  try {
    const io = captureIo();
    const code = await run([probe.file, ...REGION, '--with-risk', '--format', 'json'], io);
    assert.equal(code, 2);
    assert.match(io.stderr(), /resource_changes/);
    assert.equal(io.stdout(), '');
  } finally {
    probe.cleanup();
  }
});

test('R-03 unpriced 清单中的竖线被转义', () => {
  const report = estimateChanges([
    makeChange({ address: 'aws_foo.a|evil', type: 'aws_foo', actions: ['create'] })
  ], defaultPrices, 'ap-east-1');
  const md = emitCostMd(report);
  assert.ok(md.includes('- aws_foo.a\\|evil'), md);
  assert.ok(!md.includes('- aws_foo.a|evil'), md);
});

test('R-04 极小负增量不显示为 -0.00', () => {
  const md = emitCostMd({
    region: 'ap-east-1',
    items: [{ address: 'x', action: 'delete', delta: -0.001, monthly: -0.001, priced: true, estimated: false, note: '' }],
    totalMonthly: -0.001,
    unpriced: [],
    assumptions: [],
    warnings: [],
    source: ''
  });
  assert.ok(!md.includes('-0.00'), md);
  assert.ok(md.includes('0.00'), md);
});

test('R-05 来源路径中的竖线被转义', () => {
  const md = emitCostMd({
    region: 'ap-east-1',
    items: [],
    totalMonthly: 0,
    unpriced: [],
    assumptions: [],
    warnings: [],
    source: 'C:\\tmp\\a|b'
  });
  assert.ok(md.includes('来源：C:\\tmp\\a\\|b'), md);
  assert.ok(!md.includes('来源：C:\\tmp\\a|b'), md);
});
