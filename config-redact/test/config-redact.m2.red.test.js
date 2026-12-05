'use strict';

// M2 Wave 1 红灯测试。M0 冻结测试、M0 回归、M1 红灯测试均分离，不被修改。
// 所有样例值均为明显占位串，不是真实凭据。
// 当前预期：14 条新增断言全部因 M2 未实现而失败；既有 43 条保持全绿。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const walk = require('../src/walk');
const render = require('../src/render');
const cli = require('../src/cli');

function tmpdir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cfgr-m2-'));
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

// 真实样本的等价结构，值全为占位串；DB_USER 键名不含 M0/M1 敏感关键词。
const SECRET_FIXTURE = [
  'apiVersion: v1',
  'kind: Secret',
  'metadata:',
  '  name: demo-secret',
  'type: Opaque',
  'stringData:',
  '  DB_USER: svc_user_placeholder',
  '  API_TOKEN: fake_token_placeholder',
  '  ENDPOINT: db.internal.example',
  ''
].join('\n');

const CONFIGMAP_FIXTURE = [
  'apiVersion: v1',
  'kind: ConfigMap',
  'metadata:',
  '  name: demo-config',
  'data:',
  '  LOG_LEVEL: INFO',
  '  MAX_STEPS: "8"',
  ''
].join('\n');

const MULTIDOC_FIXTURE = [
  '# role doc',
  '---',
  'kind: ConfigMap',
  'data:',
  '  LOG_LEVEL: INFO',
  '---',
  'kind: Service',
  'spec:',
  '  port: 80',
  ''
].join('\n');

// ---------------------------------------------------------------------------
// 组 1：K8s Secret 特化（Wave 2）
// ---------------------------------------------------------------------------

test('detectK8sSecret：识别 kind: Secret 的 YAML 文档', () => {
  assert.equal(walk.detectK8sSecret(SECRET_FIXTURE, 'yaml'), true);
  assert.equal(walk.detectK8sSecret(CONFIGMAP_FIXTURE, 'yaml'), false);
});

test('walk secret：stringData 下非敏感键 DB_USER 强制命中，matchBy=secret', () => {
  const dir = tmpdir();
  try {
    const file = writeFixture(dir, 'secret.yaml', SECRET_FIXTURE);
    const result = walk.readAndWalk(file, {});
    const dbUser = result.findings.find((f) => f.path === 'stringData.DB_USER');
    assert.ok(dbUser, 'Secret 的 stringData 下即使键名不敏感也必须命中');
    assert.equal(dbUser.matchBy, 'secret');
    assert.doesNotMatch(JSON.stringify(result.findings), /svc_user_placeholder/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('walk secret：stringData 全字段命中且每个文档只记一条', () => {
  const dir = tmpdir();
  try {
    const file = writeFixture(dir, 'secret.yaml', SECRET_FIXTURE);
    const result = walk.readAndWalk(file, {});
    const paths = result.findings.map((f) => f.path).sort();
    assert.deepEqual(paths, ['stringData.API_TOKEN', 'stringData.DB_USER', 'stringData.ENDPOINT']);
    assert.ok(result.findings.every((f) => f.matchBy === 'secret'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('render secret：stringData 全字段遮掩码，键名/注释/缩进保留且幂等', () => {
  const dir = tmpdir();
  try {
    const file = writeFixture(dir, 'secret.yaml', SECRET_FIXTURE);
    const first = render.redactFile(file, {}).redactedText;
    assert.match(first, /DB_USER:\s*\*+/);
    assert.match(first, /ENDPOINT:\s*\*+/);
    assert.match(first, /kind: Secret/);
    assert.doesNotMatch(first, /svc_user_placeholder|db\.internal\.example/);
    const second = writeFixture(dir, 'second.yaml', first);
    assert.equal(render.redactFile(second, {}).redactedText, first);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('反例：ConfigMap 的 data 不触发强制全遮，普通配置保持原样', () => {
  const dir = tmpdir();
  try {
    const secret = writeFixture(dir, 'secret.yaml', SECRET_FIXTURE);
    const config = writeFixture(dir, 'configmap.yaml', CONFIGMAP_FIXTURE);
    assert.equal(walk.readAndWalk(config, {}).findings.length, 0);
    assert.equal(render.redactFile(config, {}).redactedText, CONFIGMAP_FIXTURE);
    assert.ok(walk.readAndWalk(secret, {}).findings.length >= 3);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('K8s Secret 的 data 字段整值遮盖（base64 不解码）', () => {
  const dir = tmpdir();
  try {
    const file = writeFixture(dir, 'secret.yaml', [
      'apiVersion: v1',
      'kind: Secret',
      'data:',
      '  RAW_B64: c2VjcmV0X3BsYWNlaG9sZGVy',
      ''
    ].join('\n'));
    const first = render.redactFile(file, {}).redactedText;
    assert.match(first, /RAW_B64:\s*\*+/);
    assert.doesNotMatch(first, /c2VjcmV0X3BsYWNlaG9sZGVy/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------------------
// 组 2：批量目录（Wave 3）
// ---------------------------------------------------------------------------

function makeBatchDir() {
  const dir = tmpdir();
  writeFixture(dir, 'secret.yaml', SECRET_FIXTURE);
  writeFixture(dir, 'configmap.yaml', CONFIGMAP_FIXTURE);
  writeFixture(dir, 'app.env', 'DB_PASSWORD=env_secret_placeholder\n');
  writeFixture(dir, 'notes.txt', 'ignored');
  return dir;
}

test('CLI scan 目录：退出码 1 且 JSON 含 dir/files/summary', async () => {
  const dir = makeBatchDir();
  try {
    const t = makeIo();
    const code = await cli.run(['scan', dir, '--format', 'json'], t.io, {});
    assert.equal(code, 1);
    const payload = JSON.parse(t.stdout);
    assert.equal(payload.dir, path.resolve(dir));
    assert.ok(Array.isArray(payload.files));
    assert.ok(payload.summary && Number.isInteger(payload.summary.total));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('CLI scan 目录：只枚举支持扩展名，notes.txt 被跳过', async () => {
  const dir = makeBatchDir();
  try {
    const t = makeIo();
    await cli.run(['scan', dir, '--format', 'json'], t.io, {});
    const names = JSON.parse(t.stdout).files.map((f) => path.basename(f.file));
    assert.deepEqual(names.sort(), ['app.env', 'configmap.yaml', 'secret.yaml']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('CLI scan 目录：单文件失败记入 failures 且其余文件仍产出', async () => {
  const dir = makeBatchDir();
  try {
    writeFixture(dir, 'bad.json', '{ broken');
    const t = makeIo();
    await cli.run(['scan', dir, '--format', 'json'], t.io, {});
    const payload = JSON.parse(t.stdout);
    assert.ok(payload.failures.some((f) => path.basename(f.file) === 'bad.json'));
    assert.ok(payload.files.some((f) => path.basename(f.file) === 'secret.yaml'));
    assert.equal(payload.summary.failed, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('CLI scan 目录：stdout/stderr 零原值，失败原因不含文件片段', async () => {
  const dir = makeBatchDir();
  try {
    writeFixture(dir, 'bad.json', '{ broken');
    const t = makeIo();
    const code = await cli.run(['scan', dir, '--format', 'json'], t.io, {});
    assert.equal(code, 1, '批量有命中应退出 1，单文件错误路径的退出 2 不算通过');
    assert.ok(Array.isArray(JSON.parse(t.stdout).files), '必须返回批量结构而非单文件结果');
    assert.doesNotMatch(t.stdout + t.stderr, /svc_user_placeholder|env_secret_placeholder/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('CLI apply 目录 --out：生成同名文件、源目录不变、零原值', async () => {
  const dir = makeBatchDir();
  const outDir = path.join(dir, 'out');
  try {
    const t = makeIo();
    const code = await cli.run(['apply', dir, '--out', outDir], t.io, {});
    assert.equal(code, 1);
    assert.match(fs.readFileSync(path.join(outDir, 'secret.yaml'), 'utf8'), /DB_USER:\s*\*+/);
    assert.match(fs.readFileSync(path.join(outDir, 'app.env'), 'utf8'), /DB_PASSWORD=\*+/);
    assert.equal(fs.readFileSync(path.join(dir, 'secret.yaml'), 'utf8'), SECRET_FIXTURE);
    assert.doesNotMatch(t.stdout + t.stderr, /svc_user_placeholder|env_secret_placeholder/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('CLI apply 目录 --dry-run：不写任何文件，输出安全摘要与汇总', async () => {
  const dir = makeBatchDir();
  try {
    const t = makeIo();
    const code = await cli.run(['apply', dir, '--dry-run'], t.io, {});
    assert.equal(code, 0);
    assert.match(t.stdout, /\[REDACTED\]/);
    assert.match(t.stdout, /secret\.yaml/);
    assert.equal(fs.readFileSync(path.join(dir, 'secret.yaml'), 'utf8'), SECRET_FIXTURE);
    assert.doesNotMatch(t.stdout + t.stderr, /svc_user_placeholder/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('CLI apply 目录：目标文件已存在且无 --force 记入失败，不覆盖', async () => {
  const dir = makeBatchDir();
  const outDir = path.join(dir, 'out');
  try {
    fs.mkdirSync(outDir);
    writeFixture(outDir, 'secret.yaml', 'KEEP_ME\n');
    const t = makeIo();
    await cli.run(['apply', dir, '--out', outDir], t.io, {});
    assert.equal(fs.readFileSync(path.join(outDir, 'secret.yaml'), 'utf8'), 'KEEP_ME\n');
    const payload = JSON.parse(t.stdout);
    assert.ok(payload.failures.some((f) => path.basename(f.file) === 'secret.yaml'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('CLI apply 目录：拒绝无 --out 且非 --dry-run', async () => {
  const dir = makeBatchDir();
  try {
    const t = makeIo();
    const code = await cli.run(['apply', dir], t.io, {});
    assert.equal(code, 2);
    assert.match(t.stderr, /目录|directory/, '目录模式的拒绝提示必须针对目录，不能复用单文件错误');
    assert.ok(!fs.existsSync(path.join(dir, 'out')), '拒绝时不得创建输出目录');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------------------
// 组 3：M1 缺口修复（Wave 4）
// ---------------------------------------------------------------------------

test('YAML 空值行：walk 记 empty-value 且不记 finding', () => {
  const dir = tmpdir();
  try {
    const file = writeFixture(dir, 'empty.yaml', [
      'kind: Secret',
      'stringData:',
      '  EMPTY_TOKEN: ""',
      '  API_TOKEN: fake_token',
      ''
    ].join('\n'));
    const result = walk.readAndWalk(file, {});
    assert.ok(result.warnings.some((w) => w.code === 'empty-value' && w.line === 3));
    assert.ok(!result.findings.some((f) => f.key === 'EMPTY_TOKEN'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('YAML 空值行：render 原样保留空值与行内注释', () => {
  const dir = tmpdir();
  try {
    const source = [
      'kind: Secret',
      'stringData:',
      '  EMPTY_TOKEN: ""   # keep empty',
      '  API_TOKEN: fake_token',
      ''
    ].join('\n');
    const file = writeFixture(dir, 'empty.yaml', source);
    const written = render.redactFile(file, {}).redactedText;
    assert.match(written, /EMPTY_TOKEN:\s*""\s*# keep empty/);
    assert.match(written, /API_TOKEN:\s*\*+/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('YAML 文档分隔符 --- 不记 no-colon 警告', () => {
  const dir = tmpdir();
  try {
    const file = writeFixture(dir, 'multi.yaml', MULTIDOC_FIXTURE);
    const result = walk.readAndWalk(file, {});
    assert.ok(!result.warnings.some((w) => w.code === 'no-colon'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('多文档：仅 Secret 文档强制全遮，ConfigMap 文档按规则判断', () => {
  const dir = tmpdir();
  try {
    const file = writeFixture(dir, 'multi.yaml', [
      '---',
      'apiVersion: v1',
      'kind: ConfigMap',
      'data:',
      '  LOG_LEVEL: INFO',
      '---',
      'apiVersion: v1',
      'kind: Secret',
      'stringData:',
      '  DB_USER: svc_user_placeholder',
      ''
    ].join('\n'));
    const result = walk.readAndWalk(file, {});
    assert.ok(result.findings.some((f) => f.key === 'DB_USER' && f.matchBy === 'secret'));
    assert.ok(!result.findings.some((f) => f.key === 'LOG_LEVEL'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
