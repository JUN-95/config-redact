'use strict';

const { WORKLOAD_KINDS } = require('./parse');

function checkRequired(manifest) {
  const findings = [];
  if (!manifest) return findings;
  const docIndex = manifest.docIndex || 0;
  const base = manifest.startLine || 1;

  const push = (rule, severity, line, message, extra = {}) => {
    findings.push({ severity, rule, docIndex, line, message, ...extra });
  };

  if (!manifest.apiVersion) {
    push('REQUIRED_API_VERSION', 'high', manifest.lineMap.kind || base, '缺少 apiVersion');
  }
  if (!manifest.metadata || !manifest.metadata.name) {
    push('REQUIRED_NAME', 'high', manifest.lineMap.name || manifest.lineMap.metadata || base, '缺少 metadata.name');
  }

  // 未知 kind（含 CRD）放行 + 标记，只跑通用规则，不报 spec 缺失。
  if (!manifest.knownKind) {
    findings.push({
      severity: 'info',
      code: 'unknown-kind',
      rule: 'UNKNOWN_KIND',
      docIndex,
      line: manifest.lineMap.kind || base,
      message: `未知 kind ${manifest.kind}，只跑通用规则`
    });
    return findings;
  }

  if (WORKLOAD_KINDS.has(manifest.kind) && !manifest.spec) {
    push('REQUIRED_SPEC', 'high', manifest.lineMap.kind || base, `${manifest.kind} 缺少 spec`);
  }
  return findings;
}

module.exports = { checkRequired };
