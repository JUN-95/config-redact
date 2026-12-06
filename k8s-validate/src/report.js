'use strict';

const SEVERITY_ORDER = { high: 0, medium: 1, low: 2, info: 3 };

function sortFindings(findings) {
  return (findings || []).slice().sort((a, b) => {
    const bySeverity = (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9);
    if (bySeverity !== 0) return bySeverity;
    const byDoc = (a.docIndex || 0) - (b.docIndex || 0);
    if (byDoc !== 0) return byDoc;
    return (a.line || 0) - (b.line || 0);
  });
}

function safeReport(report) {
  const r = report || {};
  const out = {
    file: r.file || '',
    findings: sortFindings(r.findings).map((f) => ({
      severity: f.severity,
      rule: f.rule,
      docIndex: f.docIndex,
      line: f.line,
      message: f.message,
      ...(f.code ? { code: f.code } : {})
    })),
    counts: r.counts || {},
    warnings: r.warnings || []
  };
  if (Array.isArray(r.files)) {
    out.files = r.files.map((f) => ({
      file: f.file,
      findings: sortFindings(f.findings).length,
      warnings: (f.warnings || []).length
    }));
  }
  if (r.summary) out.summary = r.summary;
  return out;
}

function emitJson(report) {
  return JSON.stringify(safeReport(report), null, 2) + '\n';
}

function emitMd(report) {
  const r = safeReport(report);
  const lines = [];
  lines.push('# K8s Manifest 校验报告');
  lines.push('');
  lines.push(`- 文件：${r.file || '（批量）'}`);
  lines.push(`- 问题数：${r.findings.length}`);
  lines.push('');
  if (!r.findings.length) {
    lines.push('未发现问题。');
  } else {
    lines.push('| SEVERITY | DOC | LINE | RULE | MESSAGE |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const f of r.findings) {
      const cell = (v) => String(v == null ? '' : v).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
      lines.push(`| ${cell(f.severity)} | ${cell(f.docIndex)} | ${cell(f.line)} | ${cell(f.rule)} | ${cell(f.message)} |`);
    }
  }
  lines.push('');
  if (r.files && r.files.length) {
    lines.push('## 文件汇总');
    lines.push('');
    lines.push('| FILE | FINDINGS | WARNINGS |');
    lines.push('| --- | --- | --- |');
    for (const f of r.files) {
      lines.push(`| ${cell(f.file)} | ${f.findings} | ${f.warnings} |`);
    }
    lines.push('');
  }
  if (r.warnings.length) {
    lines.push('## 提示');
    lines.push('');
    for (const w of r.warnings) lines.push(`- ${w.code || 'warning'}：${w.message || ''}`);
    lines.push('');
  }
  lines.push('> 报告不输出镜像名、资源名或配置值；只输出规则、行号与说明。');
  return lines.join('\n') + '\n';

  function cell(v) {
    return String(v == null ? '' : v).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
  }
}

module.exports = { emitMd, emitJson, safeReport, sortFindings };
