'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { splitDocuments, parseManifest } = require('../src/parse');
const { checkRequired } = require('../src/builtin');

function writeTemp(name, content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kv-m0-'));
  const file = path.join(dir, name);
  fs.writeFileSync(file, content);
  return { dir, file };
}

const DEPLOYMENT = [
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
].join('\n');

test('M0-01 导出面齐全且可调用（骨架阶段应失败）', () => {
  assert.equal(typeof splitDocuments, 'function');
  assert.equal(typeof parseManifest, 'function');
  assert.equal(typeof checkRequired, 'function');
  const docs = splitDocuments(DEPLOYMENT);
  assert.equal(docs.length, 1);
  assert.equal(docs[0].startLine, 1);
});

test('M0-02 splitDocuments 按 --- 分割多文档并记录物理行号', () => {
  const text = [
    '# 注释',
    'apiVersion: v1',
    'kind: ConfigMap',
    '---',
    'apiVersion: apps/v1',
    'kind: Deployment',
    'metadata:',
    '  name: web'
  ].join('\n');
  const docs = splitDocuments(text);
  assert.equal(docs.length, 2);
  assert.equal(docs[0].startLine, 1);
  assert.equal(docs[1].startLine, 5);
  assert.equal(docs[1].lines[0], 'apiVersion: apps/v1');
});

test('M0-03 splitDocuments 忽略文档分隔符自身的 no-colon', () => {
  const text = ['---', 'apiVersion: v1', 'kind: Namespace', '---'].join('\n');
  const docs = splitDocuments(text);
  assert.equal(docs.length, 1);
  assert.equal(docs[0].startLine, 2);
});

test('M0-04 parseManifest 提取 kind/apiVersion/metadata.name/spec', () => {
  const { dir, file } = writeTemp('deploy.yaml', DEPLOYMENT);
  try {
    const docs = splitDocuments(fs.readFileSync(file, 'utf8'));
    const m = parseManifest(docs[0]);
    assert.equal(m.kind, 'Deployment');
    assert.equal(m.apiVersion, 'apps/v1');
    assert.equal(m.metadata.name, 'web');
    assert.ok(m.spec);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M0-05 parseManifest 记录每个文档的物理行号映射', () => {
  const docs = splitDocuments(DEPLOYMENT);
  const m = parseManifest(docs[0]);
  assert.equal(m.startLine, 1);
  assert.equal(m.lineMap.kind, 2);
  assert.equal(m.lineMap.apiVersion, 1);
  assert.equal(m.lineMap.image, 12);
});

test('M0-06 parseManifest 对无 kind 的非 K8s YAML 返回 null（防误报）', () => {
  const ansible = ['- name: install httpd', '  hosts: all', '  tasks:', '    - name: Install', '      yum: {name: httpd}'].join('\n');
  const m = parseManifest(splitDocuments(ansible)[0]);
  assert.equal(m, null);
});

test('M0-07 parseManifest 对只有 apiVersion 无 kind 的片段返回 null', () => {
  const m = parseManifest(splitDocuments('apiVersion: v1\nfoo: bar\n')[0]);
  assert.equal(m, null);
});

test('M0-08 checkRequired 缺 apiVersion / metadata.name 记 high finding', () => {
  const docs = splitDocuments(['kind: Deployment', 'metadata:', '  labels:', '    app: web', 'spec: {}'].join('\n'));
  const m = parseManifest(docs[0]);
  const findings = checkRequired(m);
  assert.ok(findings.some((f) => f.rule === 'REQUIRED_API_VERSION' && f.severity === 'high'));
  assert.ok(findings.some((f) => f.rule === 'REQUIRED_NAME' && f.severity === 'high'));
});

test('M0-09 checkRequired 合规 Deployment 无 finding', () => {
  const m = parseManifest(splitDocuments(DEPLOYMENT)[0]);
  assert.deepEqual(checkRequired(m), []);
});

test('M0-10 checkRequired 对未知 kind 标记 unknown-kind 而不报必填缺失', () => {
  const m = parseManifest(splitDocuments(['apiVersion: example.com/v1', 'kind: Widget', 'metadata:', '  name: w1'].join('\n'))[0]);
  const findings = checkRequired(m);
  assert.ok(findings.some((f) => f.code === 'unknown-kind'));
  assert.ok(!findings.some((f) => f.rule === 'REQUIRED_SPEC'));
});

test('M0-11 checkRequired 工作负载缺 spec 记 high finding', () => {
  const m = parseManifest(splitDocuments(['apiVersion: apps/v1', 'kind: Deployment', 'metadata:', '  name: web'].join('\n'))[0]);
  const findings = checkRequired(m);
  assert.ok(findings.some((f) => f.rule === 'REQUIRED_SPEC' && f.severity === 'high'));
});

test('M0-12 Finding 含 docIndex 与准确物理行号', () => {
  const text = ['apiVersion: v1', 'kind: ConfigMap', '# comment', 'metadata:', '  labels:', '    app: web'].join('\n');
  const m = parseManifest(splitDocuments(text)[0]);
  const findings = checkRequired(m);
  const nameFinding = findings.find((f) => f.rule === 'REQUIRED_NAME');
  assert.ok(nameFinding);
  assert.equal(nameFinding.docIndex, 0);
  assert.equal(nameFinding.line, 4);
});
