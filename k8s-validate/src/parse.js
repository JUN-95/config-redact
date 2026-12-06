'use strict';

// 剥离行尾注释（# 前需有空白或行首），但保留引号内的 #（镜像/名称可含 #）。
// 供各字段解析共用，避免有的路径处理注释、有的不处理（BUG-5 根因）。
function stripComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === quote && line[i - 1] !== '\\') quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
}

// YAML 文档分隔符：允许 `---` 后跟空白与注释（BUG-6：`--- # second doc`）。
function isDocSeparator(line) {
  return /^---\s*$/.test(line) || /^---\s+#.*$/.test(line);
}

// 按行首 --- 分割文档；startLine 是文档内容在源文件中的物理行号（1-based）。
// --- 分隔符自身不计入任何文档内容，也不产生 no-colon 噪声。
function splitDocuments(text) {
  const source = String(text == null ? '' : text);
  const lines = source.split(/\r?\n/);
  const docs = [];
  let current = [];
  let startLine = 1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (isDocSeparator(line)) {
      if (current.some((l) => l.trim() !== '')) {
        docs.push({ text: current.join('\n'), lines: current.slice(), startLine, docIndex: docs.length });
      }
      current = [];
      startLine = i + 2;
      continue;
    }
    current.push(line);
  }
  if (current.some((l) => l.trim() !== '')) {
    docs.push({ text: current.join('\n'), lines: current.slice(), startLine, docIndex: docs.length });
  }
  return docs;
}

const WORKLOAD_KINDS = new Set(['Deployment', 'StatefulSet', 'DaemonSet', 'Job', 'CronJob', 'ReplicaSet', 'Pod']);
const KNOWN_KINDS = new Set([
  'Deployment', 'StatefulSet', 'DaemonSet', 'Job', 'CronJob', 'ReplicaSet', 'Pod',
  'Service', 'Ingress', 'ConfigMap', 'Secret', 'Namespace', 'ServiceAccount',
  'PersistentVolume', 'PersistentVolumeClaim', 'Role', 'RoleBinding',
  'ClusterRole', 'ClusterRoleBinding', 'HorizontalPodAutoscaler', 'NetworkPolicy'
]);

function topLevelValue(lines, key) {
  const re = new RegExp(`^${key}:\\s*(.*?)\\s*$`);
  for (let i = 0; i < lines.length; i++) {
    const m = re.exec(stripComment(lines[i]));
    if (m) return { value: m[1].trim(), line: i + 1 };
  }
  return null;
}

// 从 metadata 段取 name / labels；缩进宽度无关（BUG-1：4 空格缩进），
// 只要比 metadata: 本身缩进更深即视为其子字段（BUG-5：metadata: # inline）。
function metadataInfo(lines, base) {
  let inMeta = false;
  let metaIndent = -1;
  const result = {
    name: null, nameLine: null, metadataLine: null,
    hasLabels: false, labelsLine: null, hasAppLabel: false
  };
  for (let i = 0; i < lines.length; i++) {
    const clean = stripComment(lines[i]);
    const metaHit = /^(\s*)metadata:\s*(.*)$/.exec(clean);
    if (metaHit) {
      // 顶层 metadata（缩进 0）；嵌套的 template.metadata 缩进 > 0，不当作根 metadata。
      if (metaHit[1].length === 0) {
        inMeta = true;
        metaIndent = 0;
        if (result.metadataLine === null) result.metadataLine = base + i;
      }
      continue;
    }
    if (clean.trim() === '') continue;
    const indent = /^\s*/.exec(clean)[0].length;
    if (indent <= metaIndent) { inMeta = false; continue; }
    if (!inMeta) continue;

    const name = /^(\s*)name:\s*(.+)$/.exec(clean);
    if (name && name[1].length > metaIndent && result.name === null) {
      result.name = name[2].trim();
      result.nameLine = base + i;
    }
    const labels = /^(\s*)labels:\s*(.*)$/.exec(clean);
    if (labels && labels[1].length > metaIndent) {
      result.hasLabels = true;
      result.labelsLine = base + i;
    }
    // labels 子键（app: ...）只认比 labels 缩进更深的行（BUG-7）。
    if (result.hasLabels && result.labelsLine !== null) {
      const app = /^(\s*)app:\s*\S/.exec(clean);
      if (app && labels === null) {
        const labelsIndent = /^\s*/.exec(lines[result.labelsLine - base])[0].length;
        if (app[1].length > labelsIndent) result.hasAppLabel = true;
      }
    }
  }
  return result;
}

function hasSpec(lines) {
  return lines.some((l) => /^spec:\s*$/.test(l) || /^spec:\s*\S/.test(l));
}

// 只认 K8s 文档：必须有顶层 kind。只有 apiVersion 无 kind 的片段跳过（Plan/18 实测）。
function parseManifest(doc) {
  if (!doc || !Array.isArray(doc.lines)) return null;
  const base = doc.startLine || 1;
  const kindHit = topLevelValue(doc.lines, 'kind');
  if (!kindHit || !kindHit.value) return null;

  const apiHit = topLevelValue(doc.lines, 'apiVersion');
  const meta = metadataInfo(doc.lines, base);
  const lineMap = { kind: base + kindHit.line - 1 };
  if (apiHit) lineMap.apiVersion = base + apiHit.line - 1;
  if (meta.nameLine) lineMap.name = meta.nameLine;
  if (meta.metadataLine) lineMap.metadata = meta.metadataLine;

  const imageLines = [];
  for (let i = 0; i < doc.lines.length; i++) {
    const m = /^\s*image:\s*(.+?)\s*$/.exec(stripComment(doc.lines[i]));
    if (m) imageLines.push({ value: m[1].trim(), line: base + i });
  }
  if (imageLines.length) lineMap.image = imageLines[0].line;

  const manifest = {
    kind: kindHit.value,
    apiVersion: apiHit ? apiHit.value : null,
    metadata: {
      name: meta.name, metadataLine: meta.metadataLine,
      hasLabels: meta.hasLabels, labelsLine: meta.labelsLine, hasAppLabel: meta.hasAppLabel
    },
    spec: hasSpec(doc.lines) ? {} : null,
    docIndex: doc.docIndex || 0,
    startLine: base,
    lineMap,
    knownKind: KNOWN_KINDS.has(kindHit.value),
    workload: WORKLOAD_KINDS.has(kindHit.value),
    rawLines: doc.lines,
    imageLines
  };
  return manifest;
}

module.exports = { splitDocuments, parseManifest, stripComment, isDocSeparator, WORKLOAD_KINDS, KNOWN_KINDS };
