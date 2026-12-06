'use strict';

// 数据库/存储族资源类型前缀。命中即认为是"删生产库/存储桶"类高危。
const DB_STORE_PREFIXES = [
  'aws_db_', 'aws_rds_', 'aws_elasticache_', 'aws_dynamodb_', 'aws_s3_',
  'azurerm_mysql_', 'azurerm_postgresql_', 'azurerm_sql_', 'azurerm_mssql_', 'azurerm_storage_',
  'google_sql_', 'google_storage_', 'google_spanner_', 'google_bigtable_'
];

const LEVEL_ORDER = { high: 0, medium: 1, low: 2 };

function isDbOrStore(type) {
  const t = String(type || '').toLowerCase();
  return DB_STORE_PREFIXES.some((prefix) => t.startsWith(prefix));
}

// 只在形如 { ingress: [...] } 的结构里查 cidr_blocks；egress / tags 一律不算。
function findOpenCidr(after) {
  if (!after || typeof after !== 'object' || Array.isArray(after)) return false;
  const ingress = after.ingress;
  if (!Array.isArray(ingress)) return false;
  for (const rule of ingress) {
    if (!rule || typeof rule !== 'object') continue;
    for (const key of ['cidr_blocks', 'ipv6_cidr_blocks']) {
      const blocks = rule[key];
      if (!Array.isArray(blocks)) continue;
      if (blocks.some((b) => String(b) === '0.0.0.0/0' || String(b) === '::/0')) return true;
    }
  }
  return false;
}

// 提取 policy 文档（对象或 JSON 字符串）中的 Statement，检查 Action / Resource 通配符。
function findIamWildcard(value, depth = 0) {
  if (depth > 6 || value === null || value === undefined) return false;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return false;
    try {
      return findIamWildcard(JSON.parse(trimmed), depth + 1);
    } catch {
      return false;
    }
  }
  if (Array.isArray(value)) {
    return value.some((item) => (
      String(item) === '*' ||
      String(item).endsWith(':*') ||
      findIamWildcard(item, depth + 1)
    ));
  }
  if (typeof value !== 'object') return false;
  for (const [key, child] of Object.entries(value)) {
    if (key === 'Action' || key === 'Resource' || key === 'action' || key === 'resource') {
      if (typeof child === 'string' && (child === '*' || child.endsWith(':*'))) return true;
      if (Array.isArray(child) && child.some((item) => String(item) === '*' || String(item).endsWith(':*'))) return true;
    }
    if (findIamWildcard(child, depth + 1)) return true;
  }
  return false;
}

function detectRisks(summary) {
  const risks = [];
  const changes = (summary && summary.changes) || [];

  for (const change of changes) {
    const actions = Array.isArray(change.actions) ? change.actions : [];
    const after = change && Object.prototype.propertyIsEnumerable.call(change, 'after')
      ? change.after
      : undefined;
    // after 是非枚举内部属性，规则层显式读取（不进入 JSON.stringify 输出）。
    const internalAfter = after === undefined
      ? Object.getOwnPropertyDescriptor(change, 'after')
      : null;
    const value = after !== undefined ? after : (internalAfter ? internalAfter.value : null);

    if (isDbOrStore(change.type) && actions.includes('delete')) {
      risks.push({
        level: 'high',
        rule: 'R-DB-DELETE',
        reason: `数据库/存储类资源 ${change.type} 将被删除或重建`,
        address: change.address
      });
    }

    if (findOpenCidr(value)) {
      risks.push({
        level: 'high',
        rule: 'R-CIDR-OPEN',
        reason: '安全组 ingress 开放 0.0.0.0/0（或 ::/0）',
        address: change.address
      });
    }

    if (/iam|policy|role/i.test(String(change.type || '')) && findIamWildcard(value)) {
      risks.push({
        level: 'high',
        rule: 'R-IAM-WILDCARD',
        reason: 'IAM 策略包含 Action 或 Resource 通配符 *',
        address: change.address
      });
    }
  }

  risks.sort((a, b) => {
    const byLevel = (LEVEL_ORDER[a.level] ?? 9) - (LEVEL_ORDER[b.level] ?? 9);
    if (byLevel !== 0) return byLevel;
    return String(a.address).localeCompare(String(b.address));
  });
  return risks;
}

module.exports = { detectRisks, isDbOrStore, findOpenCidr, findIamWildcard };
