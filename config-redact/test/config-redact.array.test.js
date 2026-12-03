'use strict';

// Wave 4 回归：冻结测试未改；本文件覆盖全量验证发现的数组值脱敏缺口。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const render = require('../src/render');
const walk = require('../src/walk');

function withFixture(content, callback) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfgr-array-'));
  try {
    const file = path.join(dir, 'cfg.json');
    fs.writeFileSync(file, content, 'utf8');
    callback(file);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('JSON 敏感键的值是纯数组时，每个元素被掩码并记录 finding', () => {
  withFixture(JSON.stringify({ api_key: ['alpha', 'beta'], name: 'demo' }, null, 2), (file) => {
    const result = render.redactFile(file, {});
    const parsed = JSON.parse(result.redactedText);
    assert.deepEqual(parsed.api_key, ['********', '********']);
    assert.equal(parsed.name, 'demo');

    const scanned = walk.readAndWalk(file, {});
    assert.equal(scanned.findings.length, 2);
    assert.equal(scanned.findings[0].path, 'api_key[0]');
    assert.equal(scanned.findings[1].path, 'api_key[1]');
  });
});

test('JSON 敏感键的嵌套数组同样被掩码，且结果幂等', () => {
  withFixture(JSON.stringify({ private_tokens: [['alpha'], ['beta']] }, null, 2), (file) => {
    const first = render.redactFile(file, {}).redactedText;
    const parsed = JSON.parse(first);
    assert.deepEqual(parsed.private_tokens, [['********'], ['********']]);

    const dir = path.dirname(file);
    const secondFile = path.join(dir, 'second.json');
    fs.writeFileSync(secondFile, first, 'utf8');
    assert.equal(render.redactFile(secondFile, {}).redactedText, first);
  });
});

test('.env 敏感键的空值行保持原样，warnings 保留 empty-value', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfgr-empty-'));
  try {
    const file = path.join(dir, 'app.env');
    const source = 'EMPTY_TOKEN=\nQUOTED_SECRET=""\nAPI_KEY=value\n';
    fs.writeFileSync(file, source, 'utf8');
    const result = render.redactFile(file, {});
    assert.match(result.redactedText, /EMPTY_TOKEN=\n/);
    assert.match(result.redactedText, /QUOTED_SECRET=""\n/);
    assert.match(result.redactedText, /API_KEY=\*\*\*\*\*\*\*\*/);
    assert.ok(result.warnings.some((w) => w.code === 'empty-value'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
