'use strict';

const CONTRACT_KEYS = ['counts', 'risks', 'source', 'changes', 'warnings'];

function safeSummary(summary) {
  const s = summary || {};
  // changes 只输出契约字段，before/after 非枚举本就不会进 JSON；这里显式挑字段防未来误加。
  const changes = (s.changes || []).map((c) => ({
    address: c.address,
    type: c.type,
    name: c.name,
    actions: c.actions,
    mode: c.mode,
    providerName: c.providerName,
    afterUnknownKeys: c.afterUnknownKeys || [],
    afterSensitiveKeys: c.afterSensitiveKeys || []
  }));
  return {
    counts: s.counts || { create: 0, update: 0, delete: 0, replace: 0, noop: 0, total: 0 },
    risks: s.risks || [],
    source: s.source || '',
    changes,
    warnings: s.warnings || []
  };
}

function emitJson(summary) {
  return JSON.stringify(safeSummary(summary), null, 2) + '\n';
}

function emitMd(summary) {
  const s = safeSummary(summary);
  const lines = [];
  lines.push('# Terraform Plan 风险摘要');
  lines.push('');
  lines.push(`- 来源：${s.source || '（stdin）'}`);
  lines.push(`- 变更总数：${s.counts.total || 0}（新增 ${s.counts.create || 0} / 更新 ${s.counts.update || 0} / 删除 ${s.counts.delete || 0} / 替换 ${s.counts.replace || 0} / 无操作 ${s.counts.noop || 0}）`);
  lines.push('');

  if (!s.risks.length) {
    lines.push('## 高危项');
    lines.push('');
    lines.push('无高危项。');
  } else {
    lines.push(`## 高危项（${s.risks.length}）`);
    lines.push('');
    lines.push('| LEVEL | RULE | ADDRESS | REASON |');
    lines.push('| --- | --- | --- | --- |');
    for (const risk of s.risks) {
      const cell = (v) => String(v == null ? '' : v).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
      lines.push(`| ${cell(risk.level)} | ${cell(risk.rule)} | ${cell(risk.address)} | ${cell(risk.reason)} |`);
    }
  }
  lines.push('');

  if (s.counts.total === 0) {
    lines.push('本次 plan **无变更**。');
    lines.push('');
  }

  if (s.changes.length) {
    lines.push('## 变更清单');
    lines.push('');
    lines.push('| ACTION | TYPE | ADDRESS |');
    lines.push('| --- | --- | --- |');
    for (const change of s.changes) {
      const kind = (change.actions || []).includes('delete') && (change.actions || []).includes('create')
        ? 'replace'
        : (change.actions || []).join(',');
      const cell = (v) => String(v == null ? '' : v).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
      lines.push(`| ${cell(kind)} | ${cell(change.type)} | ${cell(change.address)} |`);
    }
    lines.push('');
  }

  if (s.warnings.length) {
    lines.push('## 提示');
    lines.push('');
    for (const warning of s.warnings) lines.push(`- ${warning.code}：${warning.message || ''}`);
    lines.push('');
  }

  lines.push('> 本报告不输出资源属性值；敏感字段仅标注键名。');
  return lines.join('\n') + '\n';
}

module.exports = { emitMd, emitJson, safeSummary, CONTRACT_KEYS };
