'use strict';

function cell(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ');
}

function money(value) {
  const number = typeof value === 'number' && Number.isFinite(value) ? value : 0;
  const text = number.toFixed(2);
  return text === '-0.00' ? '0.00' : text;
}

function safeReport(report) {
  const r = report || {};
  return {
    region: String(r.region || ''),
    items: (r.items || []).map((item) => ({
      address: String(item.address || ''),
      action: String(item.action || ''),
      delta: typeof item.delta === 'number' ? item.delta : 0,
      monthly: typeof item.monthly === 'number' ? item.monthly : 0,
      priced: Boolean(item.priced),
      estimated: Boolean(item.estimated),
      note: String(item.note || '')
    })),
    totalMonthly: typeof r.totalMonthly === 'number' && Number.isFinite(r.totalMonthly) ? r.totalMonthly : 0,
    unpriced: (r.unpriced || []).map(String),
    assumptions: (r.assumptions || []).map(String),
    warnings: (r.warnings || []).map((warning) => ({
      code: String(warning.code || ''),
      address: String(warning.address || ''),
      message: String(warning.message || '')
    })),
    source: String(r.source || '')
  };
}

function safeRiskSummary(summary) {
  const s = summary || {};
  return {
    counts: s.counts || { create: 0, update: 0, delete: 0, replace: 0, noop: 0, total: 0 },
    risks: (s.risks || []).map((risk) => ({
      level: String(risk.level || ''),
      rule: String(risk.rule || ''),
      reason: String(risk.reason || ''),
      address: String(risk.address || '')
    })),
    source: String(s.source || '(stdin)'),
    changes: (s.changes || []).map((change) => ({
      address: String(change.address || ''),
      type: String(change.type || ''),
      name: String(change.name || ''),
      actions: Array.isArray(change.actions) ? change.actions : [],
      mode: String(change.mode || ''),
      providerName: String(change.providerName || ''),
      afterUnknownKeys: (change.afterUnknownKeys || []).map(String),
      afterSensitiveKeys: (change.afterSensitiveKeys || []).map(String)
    })),
    warnings: (s.warnings || []).map((warning) => (
      warning && typeof warning === 'object'
        ? {
            code: String(warning.code || ''),
            message: String(warning.message || '')
          }
        : String(warning)
    ))
  };
}

function emitCostMd(report) {
  const r = safeReport(report);
  const lines = [];
  lines.push('## PR 云成本快评（估算，非账单）');
  lines.push('');
  lines.push(`- region：${r.region}`);
  if (r.source) lines.push(`- 来源：${cell(r.source)}`);
  lines.push('');
  lines.push('| 资源 | 动作 | 月增量(USD) | 状态 | 说明 |');
  lines.push('| --- | --- | --- | --- | --- |');
  for (const item of r.items) {
    const status = !item.priced ? 'unpriced' : (item.estimated ? 'estimated' : 'priced');
    const monthly = item.priced ? money(item.monthly) : '—';
    lines.push(`| ${cell(item.address)} | ${cell(item.action)} | ${monthly} | ${status} | ${cell(item.note)} |`);
  }
  if (!r.items.length) lines.push('| （无变更） | — | 0.00 | — | 本次 plan 无成本变更 |');
  lines.push('');
  lines.push(`**合计月增量：${money(r.totalMonthly)} USD**（未定价资源不计入合计）`);
  lines.push('');

  lines.push('### 假设');
  lines.push('');
  for (const assumption of r.assumptions) lines.push(`- ${assumption}`);
  lines.push('');

  if (r.unpriced.length) {
    lines.push('### 未定价资源（未计入合计）');
    lines.push('');
    for (const address of r.unpriced) lines.push(`- ${cell(address)}`);
    lines.push('');
  }

  lines.push('> 本报告为本地估算，不是账单；价格表需人工维护。');
  return lines.join('\n') + '\n';
}

function emitCostJson(report) {
  return JSON.stringify(safeReport(report), null, 2) + '\n';
}

function emitCombinedMd(costReport, riskMdText) {
  return `${emitCostMd(costReport)}\n${String(riskMdText || '')}\n`;
}

function emitCombinedJson(costReport, riskSummary) {
  return JSON.stringify({
    cost: safeReport(costReport),
    risk: safeRiskSummary(riskSummary)
  }, null, 2) + '\n';
}

module.exports = { emitCostMd, emitCostJson, emitCombinedMd, emitCombinedJson };
