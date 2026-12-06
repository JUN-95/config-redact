'use strict';

const TEMPLATES = [
  {
    name: 'read-s3',
    actions: ['s3:ListBucket', 's3:GetObject'],
    resources: ['arn:aws:s3:::REPLACE_WITH_BUCKET', 'arn:aws:s3:::REPLACE_WITH_BUCKET/*'],
    defaultDuration: '1h',
    notes: ['仅授予指定 bucket 的列举与读取权限', 'bucket 名称需人工替换并审批']
  },
  {
    name: 'write-log',
    actions: ['logs:CreateLogStream', 'logs:PutLogEvents'],
    resources: ['arn:aws:logs:REGION:ACCOUNT:log-group:REPLACE_WITH_LOG_GROUP'],
    defaultDuration: '1h',
    notes: ['只写指定日志组，不授予日志组创建或删除权限', 'REGION / ACCOUNT / 日志组名需人工填写']
  },
  {
    name: 'read-k8s',
    actions: ['eks:ListClusters', 'eks:DescribeCluster'],
    resources: ['arn:aws:eks:REGION:ACCOUNT:cluster/REPLACE_WITH_CLUSTER'],
    defaultDuration: '1h',
    notes: ['只覆盖 EKS 控制面只读描述，不授予 Kubernetes API 权限', 'K8s API 只读需另行配置 RBAC，本工具不生成 RBAC']
  },
  {
    name: 'deploy-test',
    actions: ['eks:DescribeCluster', 'ecs:DescribeServices', 'ecs:UpdateService'],
    resources: [
      'arn:aws:eks:REGION:ACCOUNT:cluster/REPLACE_WITH_CLUSTER',
      'arn:aws:ecs:REGION:ACCOUNT:service/REPLACE_WITH_CLUSTER/REPLACE_WITH_SERVICE'
    ],
    defaultDuration: '1h',
    notes: ['仅允许更新指定测试服务，禁止用于生产账号', '部署动作必须经人工审批后执行']
  }
];

function clone(template) {
  return {
    name: template.name,
    actions: [...template.actions],
    resources: [...template.resources],
    defaultDuration: template.defaultDuration,
    notes: [...template.notes]
  };
}

function list() {
  return TEMPLATES.map(clone);
}

function get(name) {
  const found = TEMPLATES.find((template) => template.name === name);
  if (!found) {
    const err = new Error(`未知任务模板：${name || '(空)'}；可用：${TEMPLATES.map((t) => t.name).join(', ')}`);
    err.code = 'UNKNOWN_TASK';
    throw err;
  }
  return clone(found);
}

module.exports = { list, get, TEMPLATES };
