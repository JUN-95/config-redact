'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const REQUIRED_FIELDS = ['format_version', 'terraform_version', 'resource_changes'];

// 从 PATH 或 PLANX_TERRAFORM 找 terraform；不硬编码本机路径。
function findTerraform(options = {}) {
  if (options.terraformPath) return path.resolve(String(options.terraformPath));
  if (process.env.PLANX_TERRAFORM) return path.resolve(process.env.PLANX_TERRAFORM);
  const name = process.platform === 'win32' ? 'terraform.exe' : 'terraform';
  const paths = String(process.env.PATH || '').split(path.delimiter);
  for (const dir of paths) {
    if (!dir) continue;
    const candidate = path.join(dir, name);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function parseJsonText(text, label) {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`${label} JSON 解析失败：${error.message}`);
  }
}

function loadPlan(input, options = {}) {
  if (input === undefined || input === null || String(input).trim() === '') {
    throw new Error('缺少 plan 文件参数（或用 --stdin 从标准输入读取）');
  }
  const absolute = path.resolve(String(input));
  if (!fs.existsSync(absolute)) {
    throw new Error(`plan 文件不存在：${absolute}`);
  }
  const ext = path.extname(absolute).toLowerCase();
  if (ext === '.json') {
    return parseJsonText(fs.readFileSync(absolute, 'utf8'), `plan 文件 ${absolute}`);
  }
  // 二进制 plan：调用 terraform show -json；全程只读，不执行 apply。
  const terraform = findTerraform(options);
  if (!terraform) {
    throw new Error('terraform 不在 PATH（可设 PLANX_TERRAFORM 指定二进制），或直接用 .json / --stdin 提供 show -json 输出');
  }
  let stdout;
  try {
    stdout = execFileSync(terraform, ['show', '-json', absolute], {
      encoding: 'utf8',
      timeout: 30000,
      maxBuffer: 64 * 1024 * 1024,
      windowsHide: true
    });
  } catch (error) {
    throw new Error(`terraform show -json 失败：${error.message}`);
  }
  return parseJsonText(stdout, 'terraform show -json 输出');
}

function validatePlan(plan) {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) {
    throw new Error('plan JSON 必须是对象');
  }
  const missing = REQUIRED_FIELDS.filter((key) => !(key in plan));
  if (missing.length) {
    throw new Error(`plan JSON 缺少必需字段：${missing.join(', ')}`);
  }
  if (!Array.isArray(plan.resource_changes)) {
    throw new Error('plan JSON 的 resource_changes 必须是数组');
  }
  const warnings = [];
  if (!plan.terraform_version) {
    warnings.push({ code: 'version-unknown', message: 'terraform_version 缺失，仍按现有规则解析' });
  }
  return { ok: true, warnings };
}

function flattenChange(raw, index) {
  const change = raw.change && typeof raw.change === 'object' ? raw.change : {};
  const actions = Array.isArray(change.actions) ? change.actions.slice() : [];
  const afterUnknown = change.after_unknown && typeof change.after_unknown === 'object' ? change.after_unknown : {};
  const afterSensitive = change.after_sensitive && typeof change.after_sensitive === 'object' ? change.after_sensitive : {};

  // before/after 仅内部参与规则判定；设为非枚举属性，保证 JSON.stringify 不外泄。
  const entry = {
    address: String(raw.address || `resource[${index}]`),
    type: String(raw.type || 'unknown'),
    name: String(raw.name || ''),
    actions,
    mode: String(raw.mode || 'managed'),
    providerName: String(raw.provider_name || ''),
    afterUnknownKeys: Object.keys(afterUnknown),
    afterSensitiveKeys: Object.keys(afterSensitive)
  };
  Object.defineProperty(entry, 'before', { value: change.before, enumerable: false, writable: false });
  Object.defineProperty(entry, 'after', { value: change.after, enumerable: false, writable: false });
  return entry;
}

function normalizePlan(plan, options = {}) {
  const validation = validatePlan(plan);
  const source = options.source ? path.resolve(String(options.source)) : '';
  const rawChanges = plan.resource_changes || [];
  const changes = rawChanges.map((raw, index) => flattenChange(raw, index));

  // counts 由调用方（classify.js）填充；这里提供零值骨架保持契约一致。
  const counts = { create: 0, update: 0, delete: 0, replace: 0, noop: 0, total: changes.length };
  return {
    source,
    formatVersion: String(plan.format_version || ''),
    terraformVersion: String(plan.terraform_version || ''),
    changes,
    counts,
    risks: [],
    warnings: validation.warnings
  };
}

module.exports = { loadPlan, validatePlan, normalizePlan, findTerraform, parseJsonText };
