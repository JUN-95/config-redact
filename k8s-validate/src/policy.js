'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { stripComment } = require('./parse');

const RULE_DEFS = [
  { id: 'NO_LATEST_IMAGE', severity: 'high', description: '容器镜像不得为 latest 或缺 tag' },
  { id: 'REQUIRE_RESOURCES', severity: 'medium', description: '容器需 resources.requests 与 limits' },
  { id: 'REQUIRE_PROBES', severity: 'medium', description: '工作负载需 readiness 与 liveness 探针' },
  { id: 'REQUIRE_LABELS', severity: 'low', description: 'metadata 需标准 labels（app）' }
];

const RULE_IDS = new Set(RULE_DEFS.map((r) => r.id));
const FORBIDDEN_KEYS = ['script', 'exec', 'eval', 'command', 'run', 'code'];

function defaultRules() {
  return RULE_DEFS.map((r) => ({ ...r }));
}

// 规则文件只允许 { enabled: [...] } 白名单；任何脚本/执行字段一律拒绝，不加载脚本。
function loadRules(file) {
  const absolute = path.resolve(String(file));
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(absolute, 'utf8'));
  } catch (error) {
    throw new Error(`规则文件 JSON 解析失败：${error.message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('规则文件必须是对象（含 enabled 数组）');
  }
  for (const key of Object.keys(parsed)) {
    if (FORBIDDEN_KEYS.includes(String(key).toLowerCase())) {
      throw new Error(`规则文件含禁止的脚本字段 ${key}，拒绝加载`);
    }
  }
  if (!Array.isArray(parsed.enabled)) {
    throw new Error('规则文件缺少 enabled 数组，参考 rules --print-default');
  }
  const unknown = parsed.enabled.filter((id) => !RULE_IDS.has(id));
  if (unknown.length) {
    throw new Error(`规则文件含未知规则 ID：${unknown.join(', ')}`);
  }
  return RULE_DEFS.filter((r) => parsed.enabled.includes(r.id)).map((r) => ({ ...r }));
}

// 镜像值归一：剥离包裹引号（BUG-3：image: "nginx:latest"）。
// 只处理成对的首尾引号，不改动 tag 内字符。
function unquoteImage(value) {
  const v = String(value == null ? '' : value).trim();
  if (v.length >= 2 && ((v[0] === '"' && v[v.length - 1] === '"') || (v[0] === "'" && v[v.length - 1] === "'"))) {
    return v.slice(1, -1).trim();
  }
  return v;
}

function containerInfo(manifest) {
  const lines = (manifest.rawLines || []).map(stripComment);
  const images = manifest.imageLines || [];
  // 缩进无关：只要出现 resources/requests/limits 键即视为存在（BUG-2：Pod 紧凑 4 空格）。
  const hasResources = lines.some((l) => /^\s*resources:\s*(\S|$)/.test(l));
  const hasRequests = lines.some((l) => /^\s*requests:\s*(\S|$)/.test(l));
  const hasLimits = lines.some((l) => /^\s*limits:\s*(\S|$)/.test(l));
  const hasReadiness = lines.some((l) => /^\s*readinessProbe:/.test(l));
  const hasLiveness = lines.some((l) => /^\s*livenessProbe:/.test(l));
  return { images, hasResources: hasResources && hasRequests && hasLimits, hasReadiness, hasLiveness };
}

function applyRules(manifest, rules) {
  const findings = [];
  if (!manifest || !Array.isArray(rules)) return findings;
  const enabled = new Set(rules.map((r) => r.id));
  const docIndex = manifest.docIndex || 0;
  const base = manifest.startLine || 1;
  const push = (rule, severity, line, message) => {
    findings.push({ severity, rule, docIndex, line, message });
  };

  // 非工作负载（ConfigMap/Secret/RBAC/Ingress 等）不跑容器与探针规则。
  if (!manifest.workload) return findings;
  const info = containerInfo(manifest);

  if (enabled.has('NO_LATEST_IMAGE')) {
    for (const img of info.images) {
      const value = unquoteImage(img.value);
      const bare = !/:/.test(value.split('/').pop());
      const latest = /:\s*latest\s*$/.test(value);
      if (bare || latest) {
        push('NO_LATEST_IMAGE', 'high', img.line, '容器镜像为 latest 或缺 tag');
      }
    }
  }
  if (enabled.has('REQUIRE_RESOURCES') && info.images.length && !info.hasResources) {
    push('REQUIRE_RESOURCES', 'medium', info.images[0].line, '容器缺少 resources.requests 或 limits');
  }
  if (enabled.has('REQUIRE_PROBES') && info.images.length && (!info.hasReadiness || !info.hasLiveness)) {
    push('REQUIRE_PROBES', 'medium', info.images[0].line, '工作负载缺少 readinessProbe 或 livenessProbe');
  }
  if (enabled.has('REQUIRE_LABELS') && !(manifest.metadata && manifest.metadata.hasAppLabel)) {
    push('REQUIRE_LABELS', 'low', manifest.lineMap.metadata || base, 'metadata 缺少标准 labels（app）');
  }
  return findings;
}

module.exports = { defaultRules, loadRules, applyRules, RULE_DEFS };
