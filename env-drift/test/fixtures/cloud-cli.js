'use strict';

// 模拟用户指定的只读云 CLI：按 KEY=VALUE 逐行输出环境变量。
// 用法: node cloud-cli.js [consistent|drift|secret]
// - consistent: 与 app.env + workflow.yml 完全一致
// - drift: 含值差异与仅云端存在的键（默认）
// - secret: 含与本地不同值的敏感键，用于验证 --show-values 仍掩码

const mode = process.argv[2] || 'drift';

const outputs = {
  consistent: [
    'NODE_ENV=staging',
    'PORT=3000',
    'DATABASE_URL=postgres://user:pass@localhost:5432/app',
    'API_TOKEN=abcdefghijklmnopqrstuvwxyz0123456789',
    'EMPTY_VALUE=',
    'SPACED_KEY=same-value',
    'CI_ONLY_FLAG=true',
    'command=deploy --prod',
  ],
  drift: [
    'NODE_ENV=staging',
    'PORT=9999',
    'DATABASE_URL=cloud-value',
    'CLOUD_ONLY_KEY=cloud-only-value',
    'SPACED_KEY=same-value',
  ],
  secret: [
    'NODE_ENV=staging',
    'PORT=3000',
    'API_TOKEN=ZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZ',
    'SPACED_KEY=same-value',
  ],
};

for (const line of outputs[mode] || []) {
  process.stdout.write(`${line}\n`);
}
