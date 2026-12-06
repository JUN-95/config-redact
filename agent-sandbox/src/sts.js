'use strict';

const APPROVAL_SH = '# 需人工审批后执行：请先核对角色、资源与时间窗；本工具不会自动执行';
const APPROVAL_PS = '# 需人工审批后执行：请先核对角色、资源与时间窗；本工具不会自动执行';

function renderSh(template, seconds) {
  return `#!/usr/bin/env bash
${APPROVAL_SH}
set -euo pipefail

# 只输出 STS 临时凭证到当前会话环境变量，不写入任何长期密钥文件
: "\${ROLE_ARN:?请设置 ROLE_ARN 后再执行}"
SESSION_NAME="\${SESSION_NAME:-agentsbx-${template.name}}"
DURATION_SECONDS=${seconds}

json_field() {
  node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const c=JSON.parse(s);process.stdout.write(String(c[process.argv[1]]||""));})' "$1"
}

creds="$(aws sts assume-role --role-arn "$ROLE_ARN" --role-session-name "$SESSION_NAME" --duration-seconds "$DURATION_SECONDS" --query Credentials --output json)"
export AWS_ACCESS_KEY_ID="$(printf '%s' "$creds" | json_field AccessKeyId)"
export AWS_SECRET_ACCESS_KEY="$(printf '%s' "$creds" | json_field SecretAccessKey)"
export AWS_SESSION_TOKEN="$(printf '%s' "$creds" | json_field SessionToken)"
export AWS_SESSION_EXPIRATION="$(printf '%s' "$creds" | json_field Expiration)"
trap 'unset AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN AWS_SESSION_EXPIRATION' EXIT

echo "临时凭证已注入会话，${seconds} 秒后过期；退出时自动清理。"
`;
}

function renderPs(template, seconds) {
  return `#Requires -Version 5.1
${APPROVAL_PS}
$ErrorActionPreference = 'Stop'

# 只输出 STS 临时凭证到当前会话环境变量，不写入任何长期密钥文件
if (-not $env:ROLE_ARN) { throw '请设置 ROLE_ARN 后再执行' }
$sessionName = if ($env:SESSION_NAME) { $env:SESSION_NAME } else { 'agentsbx-${template.name}' }
$durationSeconds = ${seconds}

$creds = aws sts assume-role --role-arn $env:ROLE_ARN --role-session-name $sessionName --duration-seconds $durationSeconds --query Credentials --output json | ConvertFrom-Json
$env:AWS_ACCESS_KEY_ID = $creds.AccessKeyId
$env:AWS_SECRET_ACCESS_KEY = $creds.SecretAccessKey
$env:AWS_SESSION_TOKEN = $creds.SessionToken
$env:AWS_SESSION_EXPIRATION = $creds.Expiration

Write-Output "临时凭证已注入会话，${seconds} 秒后过期；请在本任务结束后手动清理环境变量。"
`;
}

function renderRunSh(template, seconds) {
  return `#!/usr/bin/env bash
${APPROVAL_SH}
set -euo pipefail

# 只注入本次会话所需环境变量；退出时清理，不执行任何任务命令
export SANDBOX_TASK="${template.name}"
export SANDBOX_DURATION_SECONDS="${seconds}"
: "\${ROLE_ARN:?请先设置 ROLE_ARN 后再执行}"

cleanup() {
  unset SANDBOX_TASK SANDBOX_DURATION_SECONDS
  unset AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN AWS_SESSION_EXPIRATION
}
trap cleanup EXIT

echo "沙箱环境变量已就绪：任务=${template.name}，时长=${seconds} 秒；按审批范围执行任务。"
`;
}

function renderRunPs(template, seconds) {
  return `#Requires -Version 5.1
${APPROVAL_PS}
$ErrorActionPreference = 'Stop'

# 只注入本次会话所需环境变量；退出时清理，不执行任何任务命令
$env:SANDBOX_TASK = '${template.name}'
$env:SANDBOX_DURATION_SECONDS = '${seconds}'
if (-not $env:ROLE_ARN) { throw '请设置 ROLE_ARN 后再执行' }

Write-Output "沙箱环境变量已就绪：任务=${template.name}，时长=${seconds} 秒；按审批范围执行任务。"
# 本任务结束后请清理本次会话注入的环境变量
`;
}

module.exports = { APPROVAL_SH, APPROVAL_PS, renderSh, renderPs, renderRunSh, renderRunPs };
