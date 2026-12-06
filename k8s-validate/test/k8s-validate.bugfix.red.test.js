'use strict';

// 8 条红灯：冻结 Plan/24 探测报告确认的 8 个真实缺陷。
// 修复前本文件应 8/8 fail；三波修复后应 8/8 pass，且既有 35 条保持全绿。

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { splitDocuments, parseManifest } = require('../src/parse');
const { checkRequired } = require('../src/builtin');
const { defaultRules, applyRules } = require('../src/policy');
const { run } = require('../src/cli');

function writeTemp(name, content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kv-bug-'));
  const file = path.join(dir, name);
  fs.writeFileSync(file, content);
  return { dir, file };
}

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

function findingsFor(name, content) {
  const { dir, file } = writeTemp(name, content);
  try {
    const text = fs.readFileSync(file, 'utf8');
    const docs = splitDocuments(text);
    const rules = defaultRules();
    const out = [];
    for (const doc of docs) {
      const m = parseManifest(doc);
      if (!m) continue;
      out.push(...checkRequired(m), ...applyRules(m, rules));
    }
    return out;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function noPod(name, content) {
  const { dir, file } = writeTemp(name, content);
  return { dir, file };
}

const HEADER = [
  'apiVersion: apps/v1',
  'kind: Deployment'
];

// BUG-1：metadata 4 空格缩进不应误报缺 name / 缺 labels
test('BUG-1: metadata 4 空格缩进能解析 name 与 labels，无误报', () => {
  const findings = findingsFor('indent4.yaml', `apiVersion: apps/v1
kind: Deployment
metadata:
    name: web
    labels:
      app: web
spec:
  template:
    metadata:
      labels:
        app: web
    spec:
      containers:
        - name: web
          image: nginx:1.25
          resources:
            requests: {cpu: 100m}
            limits: {cpu: 500m}
          readinessProbe: {}
          livenessProbe: {}
`);
  const rules = findings.map((f) => f.rule);
  assert.ok(!rules.includes('REQUIRED_NAME'), '不应误报 REQUIRED_NAME');
  assert.ok(!rules.includes('REQUIRE_LABELS'), '不应误报 REQUIRE_LABELS');
});

// BUG-2：Pod 紧凑写法（containers 同级 - name，resources 4 空格）不应误报缺 resources
test('BUG-2: Pod 紧凑缩进写法识别 resources，无误报', () => {
  const findings = findingsFor('pod.yaml', `apiVersion: v1
kind: Pod
metadata:
  name: p
  labels:
    app: p
spec:
  containers:
  - name: p
    image: nginx:1.25
    resources:
      requests: {cpu: 100m}
      limits: {cpu: 200m}
    readinessProbe: {}
    livenessProbe: {}
`);
  const rules = findings.map((f) => f.rule);
  assert.ok(!rules.includes('REQUIRE_RESOURCES'), '不应误报 REQUIRE_RESOURCES');
});

// BUG-3：引号包裹的 latest 镜像应命中 NO_LATEST_IMAGE
test('BUG-3: 引号包裹 latest 镜像仍命中 NO_LATEST_IMAGE', () => {
  const tmpl = (image) => `apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
  labels:
    app: web
spec:
  template:
    metadata:
      labels:
        app: web
    spec:
      containers:
        - name: web
          image: ${image}
          resources:
            requests: {cpu: 100m}
            limits: {cpu: 500m}
          readinessProbe: {}
          livenessProbe: {}
`;
  for (const image of ['"nginx:latest"', "'nginx:latest'"]) {
    const rules = findingsFor('quoted.yaml', tmpl(image)).map((f) => f.rule);
    assert.ok(rules.includes('NO_LATEST_IMAGE'), `${image} 应命中 NO_LATEST_IMAGE`);
  }
});

// BUG-4：注释掉的探针不能被当成真探针
test('BUG-4: 仅注释中的探针不视为存在，命中 REQUIRE_PROBES', () => {
  const findings = findingsFor('commentprobe.yaml', `apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
  labels:
    app: web
spec:
  template:
    metadata:
      labels:
        app: web
    spec:
      containers:
        - name: web
          image: nginx:1.25
          resources:
            requests: {cpu: 100m}
            limits: {cpu: 500m}
          # readinessProbe:
          # livenessProbe:
`);
  const rules = findings.map((f) => f.rule);
  assert.ok(rules.includes('REQUIRE_PROBES'), '注释探针不应算数，应命中 REQUIRE_PROBES');
});

// BUG-5：metadata 带行内注释不应连锁误报
test('BUG-5: metadata: # inline 能解析 name 与 labels，无误报', () => {
  const findings = findingsFor('metacomment.yaml', `apiVersion: apps/v1
kind: Deployment
metadata: # inline comment
  name: web
  labels:
    app: web
spec:
  template:
    metadata:
      labels:
        app: web
    spec:
      containers:
        - name: web
          image: nginx:1.25
          resources:
            requests: {cpu: 100m}
            limits: {cpu: 500m}
          readinessProbe: {}
          livenessProbe: {}
`);
  const rules = findings.map((f) => f.rule);
  assert.ok(!rules.includes('REQUIRED_NAME'), '不应误报 REQUIRED_NAME');
  assert.ok(!rules.includes('REQUIRE_LABELS'), '不应误报 REQUIRE_LABELS');
});

// BUG-6：--- # comment 分隔符应识别为多文档，第二个文档被检查
test('BUG-6: --- # comment 分隔符识别多文档，第二个文档被检查', () => {
  const { dir, file } = writeTemp('doccomment.yaml', `apiVersion: v1
kind: ConfigMap
metadata:
  name: a
--- # second doc
apiVersion: v1
kind: Service
metadata:
  name: b
spec:
  ports:
    - port: 80
`);
  try {
    const docs = splitDocuments(fs.readFileSync(file, 'utf8'));
    assert.equal(docs.length, 2, '应拆出 2 个文档');
    const kinds = docs.map((d) => parseManifest(d)).filter(Boolean).map((m) => m.kind);
    assert.deepEqual(kinds, ['ConfigMap', 'Service'], '两个文档都应被解析');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// BUG-7：labels 段存在但缺 app 键应命中 REQUIRE_LABELS
test('BUG-7: labels 缺 app 键命中 REQUIRE_LABELS', () => {
  const findings = findingsFor('noapp.yaml', `apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
  labels:
    foo: bar
spec:
  template:
    metadata:
      labels:
        app: web
    spec:
      containers:
        - name: web
          image: nginx:1.25
          resources:
            requests: {cpu: 100m}
            limits: {cpu: 500m}
          readinessProbe: {}
          livenessProbe: {}
`);
  const rules = findings.map((f) => f.rule);
  assert.ok(rules.includes('REQUIRE_LABELS'), 'labels 无 app 键应命中 REQUIRE_LABELS');
});

// BUG-8：语法错误文档应影响退出码，不能报告"未发现问题"后退出 0
test('BUG-8: 语法错误文档退出码非 0（不为 0 或报告含 parse-error）', async () => {
  const { dir, file } = writeTemp('syntax.yaml', `apiVersion: [
kind: Deployment
`);
  const captured = makeIo();
  try {
    const code = await run([file, '--format', 'json'], captured.io);
    assert.notEqual(code, 0, '语法错误不应退出 0');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
