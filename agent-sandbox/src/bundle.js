'use strict';

const templates = require('./templates');
const policy = require('./policy');
const guard = require('./guard');
const sts = require('./sts');
const audit = require('./audit');

function bundleError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function generate(options = {}) {
  const task = options.task;
  const duration = options.duration || '1h';
  const maxDuration = options.maxDuration || guard.DEFAULT_MAX_DURATION;
  const template = templates.get(task);
  const parsed = guard.parseDuration(duration, maxDuration);

  const policyDoc = policy.generate(template);
  const check = guard.checkPolicy(policyDoc);
  if (!check.ok) {
    throw bundleError('POLICY_GUARD_FAILED', `policy 自检未通过：${check.violations.join(', ')}`);
  }

  const files = {
    'policy.json': `${JSON.stringify(policyDoc, null, 2)}\n`,
    'assume-role.sh': sts.renderSh(template, parsed.seconds),
    'assume-role.ps1': sts.renderPs(template, parsed.seconds),
    'run.sh': sts.renderRunSh(template, parsed.seconds),
    'run.ps1': sts.renderRunPs(template, parsed.seconds),
    'audit.md': audit.render(template, parsed.seconds)
  };

  for (const [name, text] of Object.entries(files)) {
    if (guard.scanSecretPatterns(text).length) {
      throw bundleError('SECRET_PATTERN_DETECTED', `产物 ${name} 命中长期密钥特征，拒绝生成`);
    }
  }

  return {
    task: template.name,
    duration: parsed.value,
    seconds: parsed.seconds,
    policy: policyDoc,
    files,
    warnings: [...template.notes]
  };
}

module.exports = { generate };
