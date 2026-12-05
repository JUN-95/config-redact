'use strict';

// M1 Wave 1 红灯测试。M0 冻结测试与本文件分离，不被修改。
// 所有样例值均为明显占位串，不是真实凭据。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const rules = require('../src/rules');
const walk = require('../src/walk');
const render = require('../src/render');
const cli = require('../src/cli');

function tmpdir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cfgr-m1-'));
}

function writeFixture(dir, name, content) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, content, 'utf8');
  return file;
}

function makeIo() {
  let out = '';
  let err = '';
  return {
    io: {
      out: { write: (s) => { out += String(s); } },
      err: { write: (s) => { err += String(s); } }
    },
    get stdout() { return out; },
    get stderr() { return err; }
  };
}

const YAML_FIXTURE = [
  'name: deploy',
  'jobs:',
  '  deploy:',
  '    env:',
  '      API_TOKEN: fake_yaml_token',
  '    steps:',
  '      - name: Deploy',
  '        env:',
  '          SPACED_KEY: yaml-plain-value',
  '      # keep me',
  ''
].join('\n');

const TOML_FIXTURE = [
  '# database config',
  '[database]',
  'host = "db.internal"',
  'password = "toml_secret_placeholder"',
  '',
  '[[servers]]',
  'host = "a"',
  'token = "srv_token_placeholder"',
  ''
].join('\n');

// ---------------------------------------------------------------------------
// 组 1：值特征规则（Wave 2）
// ---------------------------------------------------------------------------

test('listRules 保持 M0 键名-only；listAllRules 返回键名 + 值规则全集', () => {
  const legacy = rules.listRules();
  assert.ok(legacy.every((r) => r.type === 'key'), 'listRules 不应改变 M0 语义');
  const all = rules.listAllRules();
  assert.ok(all.length >= 10);
  assert.ok(all.some((r) => r.type === 'value'));
});

test('matchValue：AKIA 型访问键命中', () => {
  const m = rules.matchValue('AKIAIOSFODNN7EXAMPLE');
  assert.equal(m.matched, true);
  assert.equal(m.matchBy, 'value');
  assert.match(m.pattern, /akia/i);
});

test('matchValue：sk- 型密钥命中', () => {
  const m = rules.matchValue('sk-test-abcdefghijklmnopqrstuvwxyz');
  assert.equal(m.matched, true);
  assert.match(m.pattern, /sk-/i);
});

test('matchValue：ghp_ 型 token 命中', () => {
  const m = rules.matchValue('ghp_abcdefghijklmnopqrstuvwxyz0123456789');
  assert.equal(m.matched, true);
  assert.match(m.pattern, /ghp_/i);
});

test('matchValue：长 base64 命中', () => {
  const m = rules.matchValue('QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=');
  assert.equal(m.matched, true);
  assert.match(m.pattern, /base64/i);
});

test('matchValue：URI 连接串口令命中，且 span 只覆盖口令片段', () => {
  const value = 'postgres://user:uri_password_placeholder@db.internal:5432/app';
  const m = rules.matchValue(value);
  assert.equal(m.matched, true);
  assert.equal(m.matchBy, 'value');
  assert.ok(m.span && Number.isInteger(m.span.start) && Number.isInteger(m.span.end));
  assert.equal(value.slice(m.span.start, m.span.end), 'uri_password_placeholder');
});

test('matchValue：普通配置值不命中', () => {
  assert.equal(rules.matchValue('plain-config-value').matched, false);
});

// ---------------------------------------------------------------------------
// 组 2：YAML 遍历与渲染（Wave 3）
// ---------------------------------------------------------------------------

test('walk yaml：嵌套 env 键命中并记录点分路径与行号', () => {
  const dir = tmpdir();
  try {
    const file = writeFixture(dir, 'deploy.yml', YAML_FIXTURE);
    const result = walk.readAndWalk(file, {});
    assert.equal(result.format, 'yaml');
    const finding = result.findings.find((f) => f.path === 'jobs.deploy.env.API_TOKEN');
    assert.ok(finding);
    assert.equal(finding.line, 5);
    assert.equal(finding.matchBy, 'key');
    assert.doesNotMatch(JSON.stringify(result.findings), /fake_yaml_token/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('walk yaml：数组步骤内的键路径含 [0]', () => {
  const dir = tmpdir();
  try {
    const file = writeFixture(dir, 'steps.yaml', YAML_FIXTURE);
    const result = walk.readAndWalk(file, {});
    const finding = result.findings.find((f) => f.path === 'jobs.deploy.steps[0].env.SPACED_KEY');
    assert.ok(finding);
    assert.equal(finding.line, 9);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('walk yaml：锚点/合并键按 comment-dropped 放行+标记', () => {
  const dir = tmpdir();
  try {
    const file = writeFixture(dir, 'anchor.yml', [
      'defaults: &defaults',
      '  timeout: 30',
      'job:',
      '  <<: *defaults',
      '  API_TOKEN: fake_yaml_token',
      ''
    ].join('\n'));
    const result = walk.readAndWalk(file, {});
    assert.ok(result.warnings.some((w) => w.code === 'comment-dropped' && w.line === 4));
    assert.ok(result.findings.some((f) => f.key === 'API_TOKEN'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('render yaml：命中值被掩码，注释与缩进保留且幂等', () => {
  const dir = tmpdir();
  try {
    const file = writeFixture(dir, 'deploy.yaml', YAML_FIXTURE);
    const first = render.redactFile(file, {}).redactedText;
    assert.match(first, /# keep me/);
    assert.match(first, /API_TOKEN:\s*\*+/);
    assert.doesNotMatch(first, /fake_yaml_token/);
    const second = writeFixture(dir, 'second.yaml', first);
    assert.equal(render.redactFile(second, {}).redactedText, first);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------------------
// 组 3：TOML 遍历与渲染（Wave 3）
// ---------------------------------------------------------------------------

test('walk toml：section 内的 password 命中并记录点分路径与行号', () => {
  const dir = tmpdir();
  try {
    const file = writeFixture(dir, 'app.toml', TOML_FIXTURE);
    const result = walk.readAndWalk(file, {});
    assert.equal(result.format, 'toml');
    const finding = result.findings.find((f) => f.path === 'database.password');
    assert.ok(finding);
    assert.equal(finding.line, 4);
    assert.equal(finding.matchBy, 'key');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('walk toml：array-of-tables 路径含 [0]', () => {
  const dir = tmpdir();
  try {
    const file = writeFixture(dir, 'app.toml', TOML_FIXTURE);
    const result = walk.readAndWalk(file, {});
    const finding = result.findings.find((f) => f.path === 'servers[0].token');
    assert.ok(finding);
    assert.equal(finding.line, 8);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('render toml：section 头与注释保留、值掩码且幂等', () => {
  const dir = tmpdir();
  try {
    const file = writeFixture(dir, 'app.toml', TOML_FIXTURE);
    const first = render.redactFile(file, {}).redactedText;
    assert.match(first, /# database config/);
    assert.match(first, /\[database\]/);
    assert.match(first, /password\s*=\s*"\*+"/);
    assert.doesNotMatch(first, /toml_secret_placeholder/);
    const second = writeFixture(dir, 'second.toml', first);
    assert.equal(render.redactFile(second, {}).redactedText, first);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------------------
// 组 4：CLI 集成与 URI 口令（Wave 4）
// ---------------------------------------------------------------------------

test('CLI scan yaml --format json：退出码 1 且不含原值', async () => {
  const dir = tmpdir();
  try {
    const file = writeFixture(dir, 'deploy.yml', YAML_FIXTURE);
    const t = makeIo();
    const code = await cli.run(['scan', file, '--format', 'json'], t.io, {});
    assert.equal(code, 1);
    assert.doesNotMatch(t.stdout, /fake_yaml_token/);
    assert.ok(JSON.parse(t.stdout).findings.length >= 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('CLI apply toml --out：写目标且源文件不变、无原值', async () => {
  const dir = tmpdir();
  try {
    const file = writeFixture(dir, 'app.toml', TOML_FIXTURE);
    const out = path.join(dir, 'redacted.toml');
    const t = makeIo();
    const code = await cli.run(['apply', file, '--out', out], t.io, {});
    assert.equal(code, 0);
    const written = fs.readFileSync(out, 'utf8');
    assert.match(written, /\[database\]/);
    assert.doesNotMatch(written, /toml_secret_placeholder/);
    assert.equal(fs.readFileSync(file, 'utf8'), TOML_FIXTURE);
    assert.doesNotMatch(t.stdout + t.stderr, /toml_secret_placeholder/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('CLI rules --list：展示键名 + 值规则全集', async () => {
  const t = makeIo();
  const code = await cli.run(['rules', '--list'], t.io, {});
  assert.equal(code, 0);
  const payload = JSON.parse(t.stdout);
  assert.ok(payload.rules.some((r) => r.type === 'value'));
  assert.ok(payload.count >= 10);
});

test('URI 口令：scan 记为 value 命中，apply 只遮口令片段保留 host', async () => {
  const dir = tmpdir();
  try {
    const source = 'DATABASE_URL=postgres://user:uri_password_placeholder@db.internal:5432/app\n';
    const file = writeFixture(dir, 'app.env', source);
    const t = makeIo();
    assert.equal(await cli.run(['scan', file, '--format', 'json'], t.io, {}), 1);
    const finding = JSON.parse(t.stdout).findings.find((f) => f.key === 'DATABASE_URL');
    assert.ok(finding);
    assert.equal(finding.matchBy, 'value');

    const out = path.join(dir, 'redacted.env');
    const t2 = makeIo();
    assert.equal(await cli.run(['apply', file, '--out', out], t2.io, {}), 0);
    const written = fs.readFileSync(out, 'utf8');
    assert.match(written, /postgres:\/\/user:/);
    assert.match(written, /@db\.internal:5432\/app/);
    assert.doesNotMatch(written, /uri_password_placeholder/);
    assert.match(written, /\*+/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
