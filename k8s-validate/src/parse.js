'use strict';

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
    if (/^---\s*$/.test(line)) {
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
  const re = new RegExp(`^${key}:\\s*(.*?)\\s*(?:#.*)?$`);
  for (let i = 0; i < lines.length; i++) {
    const m = re.exec(lines[i]);
    if (m) return { value: m[1].trim(), line: i + 1 };
  }
  return null;
}

// 从 metadata 段（缩进 2 空格）取 name / labels 存在性。
function metadataInfo(lines, base) {
  let inMeta = false;
  const result = { name: null, nameLine: null, metadataLine: null, hasLabels: false, labelsLine: null };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^metadata:\s*$/.test(line)) {
      inMeta = true;
      if (result.metadataLine === null) result.metadataLine = base + i;
      continue;
    }
    if (/^\S/.test(line)) inMeta = false;
    if (!inMeta) continue;
    const name = /^\s{2}name:\s*(.+?)\s*(?:#.*)?$/.exec(line);
    if (name && result.name === null) {
      result.name = name[1].trim();
      result.nameLine = base + i;
    }
    if (/^\s{2}labels:\s*$/.test(line)) {
      result.hasLabels = true;
      result.labelsLine = base + i;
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
    const m = /^\s*image:\s*(.+?)\s*(?:#.*)?$/.exec(doc.lines[i]);
    if (m) imageLines.push({ value: m[1].trim(), line: base + i });
  }
  if (imageLines.length) lineMap.image = imageLines[0].line;

  const manifest = {
    kind: kindHit.value,
    apiVersion: apiHit ? apiHit.value : null,
    metadata: { name: meta.name, metadataLine: meta.metadataLine, hasLabels: meta.hasLabels, labelsLine: meta.labelsLine },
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

module.exports = { splitDocuments, parseManifest, WORKLOAD_KINDS, KNOWN_KINDS };
