'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const rules = require('../src/rules');
const walk = require('../src/walk');
const render = require('../src/render');
const diff = require('../src/diff');
const cli = require('../src/cli');

function tmpdir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cfgred-'));
}

function writeFixture(dir, name, content) {
  const p = path.join(dir, name);
  fs.writeFileSync(p, content, 'utf8');
  return p;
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

// ---------------------------------------------------------------------------
// 红灯测试组 1：规则集（PROMPT §6 Rule / §8 核心算法 / §11 反例）
// ---------------------------------------------------------------------------

test('规则集：键名关键词含 password/secret/token/key/credential/private，大小写不敏感', () => {
  const list = rules.listRules();
  assert.ok(Array.isArray(list) && list.length >= 6, '应至少 6 条键名规则');
  for (const kw of ['password', 'secret', 'token', 'key', 'credential', 'private']) {
    assert.ok(list.some((r) => r.type === 'key' && r.pattern.includes(kw)), `缺少关键词 ${kw}`);
  }
  assert.ok(list.every((r) => r.type === 'key' || r.type === 'value'), '规则 type 只能是 key/value');
});

test('matchKey：命中 DB_PASSWORD / api_token；不误报 LOG_LEVEL / normal_field', () => {
  assert.equal(rules.matchKey('DB_PASSWORD').matched, true);
  assert.equal(rules.matchKey('api_token').matched, true);
  assert.equal(rules.matchKey('client_secret').matched, true);
  assert.equal(rules.matchKey('LOG_LEVEL').matched, false);
  assert.equal(rules.matchKey('normal_field').matched, false);
});

test('规则集：M0 不含值特征规则（AKIA/sk-/ghp_），且禁止远程加载', () => {
  const list = rules.listRules();
  assert.ok(!list.some((r) => r.type === 'value'), 'M0 不应有价值特征规则');
  assert.equal(typeof rules.loadRulesFromUrl, 'undefined', '不应提供远程规则加载入口');
});

// ---------------------------------------------------------------------------
// 红灯测试组 2：解析与遍历（PROMPT §6 Finding / §8 算法 / §9 失败处置）
// ---------------------------------------------------------------------------

test('walk .env：识别 DB_PASSWORD=sk_live_xxx，记录 path/line/key/value/matchBy', () => {
  const dir = tmpdir();
  try {
    const p = writeFixture(dir, 'app.env', '# comment\nDB_HOST=prod.internal\nDB_PASSWORD=sk_live_xxx\n');
    const result = walk.readAndWalk(p, {});
    assert.equal(result.format, 'env');
    const finding = result.findings.find((f) => f.key === 'DB_PASSWORD');
    assert.ok(finding, '应命中 DB_PASSWORD');
    assert.equal(finding.value, 'sk_live_xxx');
    assert.equal(finding.matchBy, 'key');
    assert.equal(finding.line, 3);
    assert.ok(finding.path, 'path 非空');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('walk .json：嵌套对象的 api_key 命中，记录点分 path', () => {
  const dir = tmpdir();
  try {
    const p = writeFixture(dir, 'cfg.json', JSON.stringify({ app: { api_key: 'abc123', name: 'demo' } }, null, 2));
    const result = walk.readAndWalk(p, {});
    assert.equal(result.format, 'json');
    const finding = result.findings.find((f) => f.key === 'api_key');
    assert.ok(finding, '应命中 api_key');
    assert.equal(finding.path, 'app.api_key');
    assert.equal(finding.matchBy, 'key');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('反例：JSON 键名含 key 但整体是普通词（monkey）不误报', () => {
  const dir = tmpdir();
  try {
    const p = writeFixture(dir, 'monkey.json', JSON.stringify({ monkey: 'banana', keyring_label: 'office' }));
    const result = walk.readAndWalk(p, {});
    assert.equal(result.findings.length, 0, 'monkey/keyring_label 不应命中键名规则');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('拒绝：未知扩展名 .txt 抛错，提示支持格式', () => {
  const dir = tmpdir();
  try {
    const p = writeFixture(dir, 'secret.txt', 'password=abc');
    assert.throws(() => walk.readAndWalk(p, {}), (e) => /env|json|不支持|unsupported/i.test(e.message));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('拒绝：非法 JSON 整文件拒绝，不产出部分结果', () => {
  const dir = tmpdir();
  try {
    const p = writeFixture(dir, 'bad.json', '{ "password": "x", broken }');
    assert.throws(() => walk.readAndWalk(p, {}), (e) => /JSON|parse|解析/i.test(e.message));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------------------
// 红灯测试组 3：渲染与幂等（PROMPT §8 算法 / §11 幂等 / §4.1 保结构）
// ---------------------------------------------------------------------------

test('render .env：值被固定掩码替换，键名/注释/缩进保留，字符串类型保持', () => {
  const dir = tmpdir();
  try {
    const p = writeFixture(dir, 'app.env', '# note\n  DB_PASSWORD=sk_live_xxx  \nDB_HOST=prod.internal\n');
    const result = render.redactFile(p, {});
    assert.match(result.redactedText, /# note/);
    assert.match(result.redactedText, /DB_PASSWORD=*\*+/);
    assert.match(result.redactedText, /  DB_PASSWORD=/);
    assert.doesNotMatch(result.redactedText, /sk_live_xxx/);
    assert.match(result.redactedText, /DB_HOST=prod.internal/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('render .json：键名保留、值变字符串类型、可再次 JSON.parse', () => {
  const dir = tmpdir();
  try {
    const p = writeFixture(dir, 'cfg.json', JSON.stringify({ api_key: 'abc123', name: 'demo' }, null, 2));
    const result = render.redactFile(p, {});
    const parsed = JSON.parse(result.redactedText);
    assert.equal(parsed.api_key, '********');
    assert.equal(parsed.name, 'demo');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('幂等：对已脱敏文本再运行一次，输出字节完全一致', () => {
  const dir = tmpdir();
  try {
    const p = writeFixture(dir, 'app.env', 'DB_PASSWORD=sk_live_xxx\n');
    const first = render.redactFile(p, {}).redactedText;
    const p2 = writeFixture(dir, 'app2.env', first);
    const second = render.redactFile(p2, {}).redactedText;
    assert.equal(second, first, '二次运行应字节一致');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------------------
// 红灯测试组 4：diff（PROMPT §4.1 dry-run / §10 安全）
// ---------------------------------------------------------------------------

test('diff：--dry-run 生成差异摘要但不含原值（安全裁决）', () => {
  const dir = tmpdir();
  try {
    const p = writeFixture(dir, 'app.env', 'DB_PASSWORD=sk_live_xxx\n');
    const result = render.redactFile(p, {});
    const text = diff.unifiedDiff('app.env', result);
    assert.match(text, /DB_PASSWORD/);
    assert.doesNotMatch(text, /sk_live_xxx/, 'diff 不得泄露原值');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------------------
// 红灯测试组 5：CLI scan/apply/rules（PROMPT §7 接口 / §5 退出码 / §10 安全）
// ---------------------------------------------------------------------------

test('CLI scan --format json：默认不输出原值，退出码 1（有命中）', async () => {
  const dir = tmpdir();
  try {
    const p = writeFixture(dir, 'app.env', 'DB_PASSWORD=sk_live_xxx\n');
    const t = makeIo();
    const code = await cli.run(['scan', p, '--format', 'json'], t.io, {});
    assert.equal(code, 1);
    const payload = JSON.parse(t.stdout);
    assert.equal(payload.file, p);
    assert.ok(payload.findings.length >= 1);
    assert.doesNotMatch(t.stdout, /sk_live_xxx/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('CLI scan --show-original：输出原值但 stderr 有警告', async () => {
  const dir = tmpdir();
  try {
    const p = writeFixture(dir, 'app.env', 'DB_PASSWORD=sk_live_xxx\n');
    const t = makeIo();
    const code = await cli.run(['scan', p, '--format', 'json', '--show-original'], t.io, {});
    assert.equal(code, 1);
    assert.match(t.stdout, /sk_live_xxx/);
    assert.match(t.stderr, /warning|警告|敏感|泄露|redact/i);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('CLI scan --format table：人读表含键名与行号，不含原值', async () => {
  const dir = tmpdir();
  try {
    const p = writeFixture(dir, 'app.env', 'DB_PASSWORD=sk_live_xxx\n');
    const t = makeIo();
    const code = await cli.run(['scan', p, '--format', 'table'], t.io, {});
    assert.equal(code, 1);
    assert.match(t.stdout, /DB_PASSWORD/);
    assert.doesNotMatch(t.stdout, /sk_live_xxx/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('CLI apply --dry-run：不写文件，stdout 输出 diff 且无原值', async () => {
  const dir = tmpdir();
  try {
    const p = writeFixture(dir, 'app.env', 'DB_PASSWORD=sk_live_xxx\n');
    const before = fs.readFileSync(p, 'utf8');
    const t = makeIo();
    const code = await cli.run(['apply', p, '--dry-run'], t.io, {});
    assert.equal(code, 0);
    assert.equal(fs.readFileSync(p, 'utf8'), before, 'dry-run 不写原文件');
    assert.match(t.stdout, /DB_PASSWORD/);
    assert.doesNotMatch(t.stdout, /sk_live_xxx/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('CLI apply --out：写目标文件，stdout 提示走 stderr 警告，原文件不变', async () => {
  const dir = tmpdir();
  try {
    const p = writeFixture(dir, 'app.env', 'DB_PASSWORD=sk_live_xxx\n');
    const out = path.join(dir, 'redacted.env');
    const t = makeIo();
    const code = await cli.run(['apply', p, '--out', out], t.io, {});
    assert.equal(code, 0);
    const written = fs.readFileSync(out, 'utf8');
    assert.match(written, /DB_PASSWORD=*\*+/);
    assert.doesNotMatch(written, /sk_live_xxx/);
    assert.match(fs.readFileSync(p, 'utf8'), /sk_live_xxx/, '原文件不变');
    assert.doesNotMatch(t.stdout + t.stderr, /sk_live_xxx/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('CLI apply 缺 --out 且非 dry-run：拒绝（退出码 2）', async () => {
  const dir = tmpdir();
  try {
    const p = writeFixture(dir, 'app.env', 'DB_PASSWORD=sk_live_xxx\n');
    const t = makeIo();
    const code = await cli.run(['apply', p], t.io, {});
    assert.equal(code, 2);
    assert.match(t.stderr, /--out|dry-run/i);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('CLI apply --out 已存在：拒绝覆盖（退出码 2），目标内容不变', async () => {
  const dir = tmpdir();
  try {
    const p = writeFixture(dir, 'app.env', 'DB_PASSWORD=sk_live_xxx\n');
    const out = writeFixture(dir, 'exists.env', 'KEEP_ME\n');
    const t = makeIo();
    const code = await cli.run(['apply', p, '--out', out], t.io, {});
    assert.equal(code, 2);
    assert.equal(fs.readFileSync(out, 'utf8'), 'KEEP_ME\n');
    assert.match(t.stderr, /覆盖|exists|force/i);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('CLI apply --show-original：拒绝（仅 scan 可用，退出码 2）', async () => {
  const dir = tmpdir();
  try {
    const p = writeFixture(dir, 'app.env', 'DB_PASSWORD=sk_live_xxx\n');
    const out = path.join(dir, 'o.env');
    const t = makeIo();
    const code = await cli.run(['apply', p, '--out', out, '--show-original'], t.io, {});
    assert.equal(code, 2);
    assert.match(t.stderr, /scan|show-original/i);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('CLI rules --list：输出规则集，退出码 0', async () => {
  const t = makeIo();
  const code = await cli.run(['rules', '--list'], t.io, {});
  assert.equal(code, 0);
  const payload = JSON.parse(t.stdout);
  assert.ok(Array.isArray(payload.rules));
  assert.ok(payload.rules.length >= 6);
});

test('CLI 未知命令 / 缺参：退出码 2', async () => {
  const t1 = makeIo();
  const t2 = makeIo();
  assert.equal(await cli.run(['bogus'], t1.io, {}), 2);
  assert.equal(await cli.run(['scan'], t2.io, {}), 2);
});
