'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { splitDocuments, parseManifest } = require('../src/parse');
const { checkRequired } = require('../src/builtin');
const { defaultRules, loadRules, applyRules } = require('../src/policy');
const { emitMd, emitJson } = require('../src/report');
const { run } = require('../src/cli');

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

function writeTemp(name, content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kv-m1-'));
  const file = path.join(dir, name);
  fs.writeFileSync(file, content);
  return { dir, file };
}

function manifest(lines) {
  return parseManifest(splitDocuments(lines.join('\n'))[0]);
}

function withRules(m, ruleIds) {
  const rules = defaultRules().filter((r) => ruleIds.includes(r.id));
  return applyRules(m, rules);
}

function compliant() {
  return manifest([
    'apiVersion: apps/v1',
    'kind: Deployment',
    'metadata:',
    '  name: web',
    '  labels:',
    '    app: web',
    'spec:',
    '  template:',
    '    spec:',
    '      containers:',
    '        - name: web',
    '          image: nginx:1.25',
    '          resources:',
    '            requests: {cpu: 100m}',
    '            limits: {cpu: 500m}',
    '          readinessProbe: {}',
    '          livenessProbe: {}'
  ]);
}

test('M1-01 合规 Deployment 无规范 finding', () => {
  assert.deepEqual(withRules(compliant(), ['NO_LATEST_IMAGE', 'REQUIRE_RESOURCES', 'REQUIRE_PROBES', 'REQUIRE_LABELS']), []);
});

test('M1-02 latest 镜像命中 NO_LATEST_IMAGE / high', () => {
  const m = manifest([
    'apiVersion: apps/v1', 'kind: Deployment', 'metadata:', '  name: web', '  labels:', '    app: web',
    'spec:', '  template:', '    spec:', '      containers:', '        - name: web', '          image: nginx:latest'
  ]);
  const findings = withRules(m, ['NO_LATEST_IMAGE']);
  assert.ok(findings.some((f) => f.rule === 'NO_LATEST_IMAGE' && f.severity === 'high'));
});

test('M1-03 缺 tag 镜像也命中 NO_LATEST_IMAGE', () => {
  const m = manifest([
    'apiVersion: apps/v1', 'kind: Deployment', 'metadata:', '  name: web',
    'spec:', '  template:', '    spec:', '      containers:', '        - name: web', '          image: nginx'
  ]);
  assert.ok(withRules(m, ['NO_LATEST_IMAGE']).some((f) => f.rule === 'NO_LATEST_IMAGE'));
});

test('M1-04 缺 resources 命中 REQUIRE_RESOURCES / medium', () => {
  const m = manifest([
    'apiVersion: apps/v1', 'kind: Deployment', 'metadata:', '  name: web', '  labels:', '    app: web',
    'spec:', '  template:', '    spec:', '      containers:', '        - name: web', '          image: nginx:1.25'
  ]);
  const findings = withRules(m, ['REQUIRE_RESOURCES']);
  assert.ok(findings.some((f) => f.rule === 'REQUIRE_RESOURCES' && f.severity === 'medium'));
});

test('M1-05 缺探针命中 REQUIRE_PROBES', () => {
  const m = manifest([
    'apiVersion: apps/v1', 'kind: Deployment', 'metadata:', '  name: web', '  labels:', '    app: web',
    'spec:', '  template:', '    spec:', '      containers:', '        - name: web', '          image: nginx:1.25',
    '          resources:', '            requests: {cpu: 100m}', '            limits: {cpu: 500m}'
  ]);
  assert.ok(withRules(m, ['REQUIRE_PROBES']).some((f) => f.rule === 'REQUIRE_PROBES'));
});

test('M1-06 缺 labels 命中 REQUIRE_LABELS / low', () => {
  const m = manifest([
    'apiVersion: apps/v1', 'kind: Deployment', 'metadata:', '  name: web',
    'spec:', '  template:', '    spec:', '      containers:', '        - name: web', '          image: nginx:1.25'
  ]);
  assert.ok(withRules(m, ['REQUIRE_LABELS']).some((f) => f.rule === 'REQUIRE_LABELS' && f.severity === 'low'));
});

test('M1-07 ConfigMap 不跑容器规则（反例不误报）', () => {
  const m = manifest([
    'apiVersion: v1', 'kind: ConfigMap', 'metadata:', '  name: cfg',
    '  labels:', '    app: web', 'data:', '  IMAGE: nginx:latest'
  ]);
  assert.deepEqual(withRules(m, ['NO_LATEST_IMAGE', 'REQUIRE_RESOURCES', 'REQUIRE_PROBES']), []);
});

test('M1-08 defaultRules 含四条规则且无脚本字段', () => {
  const rules = defaultRules();
  assert.deepEqual(rules.map((r) => r.id).sort(), ['NO_LATEST_IMAGE', 'REQUIRE_LABELS', 'REQUIRE_PROBES', 'REQUIRE_RESOURCES']);
  assert.ok(rules.every((r) => !('script' in r) && !('exec' in r)));
});

test('M1-09 loadRules 接受只含 enabled 数组的规则文件（禁用 labels）', () => {
  const { dir, file } = writeTemp('rules.json', JSON.stringify({ enabled: ['NO_LATEST_IMAGE', 'REQUIRE_RESOURCES', 'REQUIRE_PROBES'] }));
  try {
    const rules = loadRules(file);
    assert.ok(!rules.some((r) => r.id === 'REQUIRE_LABELS'));
    assert.equal(rules.length, 3);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M1-10 loadRules 拒绝含 script 字段的规则文件', () => {
  const { dir, file } = writeTemp('rules.json', JSON.stringify({ enabled: ['NO_LATEST_IMAGE'], script: 'process.exit(1)' }));
  try {
    assert.throws(() => loadRules(file), /script|脚本|非法字段/i);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M1-11 loadRules 拒绝格式错误的规则文件', () => {
  const { dir, file } = writeTemp('rules.json', '{bad json');
  try {
    assert.throws(() => loadRules(file), /JSON|规则/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M1-12 emitJson 输出契约字段且 Findings 含行号', () => {
  const m = manifest([
    'apiVersion: apps/v1', 'kind: Deployment', 'metadata:', '  name: web',
    'spec:', '  template:', '    spec:', '      containers:', '        - name: web', '          image: nginx:latest'
  ]);
  const report = { file: 'deploy.yaml', findings: withRules(m, ['NO_LATEST_IMAGE']), counts: { total: 1 }, warnings: [] };
  const payload = JSON.parse(emitJson(report));
  assert.deepEqual(Object.keys(payload).sort(), ['counts', 'file', 'findings', 'warnings']);
  assert.ok(payload.findings[0].line > 0);
});

test('M1-13 emitMd 输出含文件/严重度/规则/行号', () => {
  const m = manifest([
    'apiVersion: apps/v1', 'kind: Deployment', 'metadata:', '  name: web',
    'spec:', '  template:', '    spec:', '      containers:', '        - name: web', '          image: nginx:latest'
  ]);
  const report = { file: 'deploy.yaml', findings: withRules(m, ['NO_LATEST_IMAGE']), counts: { total: 1 }, warnings: [] };
  const md = emitMd(report);
  assert.match(md, /deploy\.yaml/);
  assert.match(md, /high/);
  assert.match(md, /NO_LATEST_IMAGE/);
});

test('M1-14 合规 Deployment CLI 退出 0', async () => {
  const { dir, file } = writeTemp('deploy.yaml', [
    'apiVersion: apps/v1', 'kind: Deployment', 'metadata:', '  name: web', '  labels:', '    app: web',
    'spec:', '  template:', '    spec:', '      containers:', '        - name: web', '          image: nginx:1.25',
    '          resources:', '            requests: {cpu: 100m}', '            limits: {cpu: 500m}',
    '          readinessProbe: {}', '          livenessProbe: {}'
  ].join('\n'));
  try {
    const t = makeIo();
    const code = await run([file, '--format', 'json'], t.io, {});
    assert.equal(code, 0);
    assert.equal(JSON.parse(t.state.stdout).findings.length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M1-15 latest + 缺 resources 两条 finding 且行号准确', async () => {
  const lines = [
    'apiVersion: apps/v1', 'kind: Deployment', 'metadata:', '  name: web',
    'spec:', '  template:', '    spec:', '      containers:', '        - name: web', '          image: nginx:latest'
  ];
  const { dir, file } = writeTemp('deploy.yaml', lines.join('\n'));
  try {
    const t = makeIo();
    const code = await run([file, '--format', 'json'], t.io, {});
    assert.equal(code, 1);
    const p = JSON.parse(t.state.stdout);
    assert.ok(p.findings.some((f) => f.rule === 'NO_LATEST_IMAGE'));
    assert.ok(p.findings.some((f) => f.rule === 'REQUIRE_RESOURCES'));
    const img = p.findings.find((f) => f.rule === 'NO_LATEST_IMAGE');
    assert.equal(img.line, 10);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M1-16 多文档含语法错误文档：错误文档拒绝，其余继续检查', async () => {
  const text = [
    'apiVersion: apps/v1',
    'kind: Deployment',
    'metadata:',
    '  name: web',
    '---',
    'apiVersion: v1',
    'kind: [invalid yaml',
    '---',
    'apiVersion: v1',
    'kind: ConfigMap',
    'metadata:',
    '  name: cfg'
  ].join('\n');
  const { dir, file } = writeTemp('multi.yaml', text);
  try {
    const t = makeIo();
    const code = await run([file, '--format', 'json'], t.io, {});
    assert.equal(code, 1);
    const p = JSON.parse(t.state.stdout);
    assert.ok(p.warnings.some((w) => /parse|解析/i.test(w.code + w.message)));
    assert.ok(p.findings.length > 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M1-17 非 K8s YAML（Ansible）不误报，退出 0', async () => {
  const text = ['- name: install', '  hosts: all', '  tasks:', '    - yum: {name: httpd}'].join('\n');
  const { dir, file } = writeTemp('ansible.yaml', text);
  try {
    const t = makeIo();
    const code = await run([file, '--format', 'json'], t.io, {});
    assert.equal(code, 0);
    assert.equal(JSON.parse(t.state.stdout).findings.length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M1-18 自定义规则禁用 labels：该项不再命中', async () => {
  const { dir, file } = writeTemp('deploy.yaml', [
    'apiVersion: apps/v1', 'kind: Deployment', 'metadata:', '  name: web',
    'spec:', '  template:', '    spec:', '      containers:', '        - name: web', '          image: nginx:1.25',
    '          resources:', '            requests: {cpu: 100m}', '            limits: {cpu: 500m}',
    '          readinessProbe: {}', '          livenessProbe: {}'
  ].join('\n'));
  const rulesFile = path.join(dir, 'rules.json');
  fs.writeFileSync(rulesFile, JSON.stringify({ enabled: ['NO_LATEST_IMAGE', 'REQUIRE_RESOURCES', 'REQUIRE_PROBES'] }));
  try {
    const t = makeIo();
    const code = await run([file, '--rules', rulesFile, '--format', 'json'], t.io, {});
    assert.equal(code, 0);
    assert.ok(!JSON.parse(t.state.stdout).findings.some((f) => f.rule === 'REQUIRE_LABELS'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M1-19 目录批量：逐文件结果 + 汇总 + 退出码', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kv-batch-'));
  try {
    fs.writeFileSync(path.join(dir, 'good.yaml'), [
      'apiVersion: apps/v1', 'kind: Deployment', 'metadata:', '  name: web', '  labels:', '    app: web',
      'spec:', '  template:', '    spec:', '      containers:', '        - name: web', '          image: nginx:1.25',
      '          resources: {requests: {cpu: 100m}, limits: {cpu: 500m}}',
      '          readinessProbe: {}', '          livenessProbe: {}'
    ].join('\n'));
    fs.writeFileSync(path.join(dir, 'bad.yaml'), [
      'apiVersion: apps/v1', 'kind: Deployment', 'metadata:', '  name: web',
      'spec:', '  template:', '    spec:', '      containers:', '        - name: web', '          image: nginx:latest'
    ].join('\n'));
    fs.writeFileSync(path.join(dir, 'ignore.txt'), 'not yaml');
    const t = makeIo();
    const code = await run([dir, '--format', 'json'], t.io, {});
    assert.equal(code, 1);
    const p = JSON.parse(t.state.stdout);
    assert.equal(p.files.length, 2);
    assert.equal(p.summary.files, 2);
    assert.ok(p.summary.totalFindings > 0);
    assert.ok(!JSON.stringify(p).includes('not yaml'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M1-20 rules --print-default 输出默认规则集且不执行脚本', async () => {
  const t = makeIo();
  const code = await run(['rules', '--print-default'], t.io, {});
  assert.equal(code, 0);
  const rules = JSON.parse(t.state.stdout);
  assert.equal(rules.length, 4);
  assert.ok(rules.every((r) => !('script' in r)));
});

test('M1-21 --format 非法值拒绝，退出码 2', async () => {
  const { dir, file } = writeTemp('deploy.yaml', 'apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: cfg\n');
  try {
    const t = makeIo();
    const code = await run([file, '--format', 'xml'], t.io, {});
    assert.equal(code, 2);
    assert.match(t.state.stderr, /format/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M1-22 同一输入重复执行输出字节一致（幂等）', async () => {
  const { dir, file } = writeTemp('deploy.yaml', [
    'apiVersion: apps/v1', 'kind: Deployment', 'metadata:', '  name: web',
    'spec:', '  template:', '    spec:', '      containers:', '        - name: web', '          image: nginx:latest'
  ].join('\n'));
  try {
    const t1 = makeIo();
    const t2 = makeIo();
    await run([file, '--format', 'md'], t1.io, {});
    await run([file, '--format', 'md'], t2.io, {});
    assert.equal(t1.state.stdout, t2.state.stdout);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M1-23 报告不含镜像名与配置值（零原值）', async () => {
  const { dir, file } = writeTemp('deploy.yaml', [
    'apiVersion: apps/v1', 'kind: Deployment', 'metadata:', '  name: super-secret-app',
    'spec:', '  template:', '    spec:', '      containers:', '        - name: web',
    '          image: private.registry.example/team/nginx:latest',
    '          env:', '            - name: TOKEN', '              value: SYNTHETIC_SECRET_VALUE'
  ].join('\n'));
  try {
    const t = makeIo();
    await run([file, '--format', 'json'], t.io, {});
    assert.ok(!t.state.stdout.includes('SYNTHETIC_SECRET_VALUE'));
    assert.ok(!t.state.stdout.includes('private.registry.example'));
    assert.ok(!t.state.stdout.includes('super-secret-app'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
