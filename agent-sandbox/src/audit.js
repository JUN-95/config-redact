'use strict';

function render(template, seconds) {
  const minutes = Math.round(seconds / 60);
  return `# 沙箱审计清单

- 任务模板：${template.name}
- 临时凭证时长：${seconds} 秒（${minutes} 分钟）
- 生成方式：本地模板；未创建任何真实云资源，未执行任何脚本

## 记录事件清单

- AssumeRole 调用时间、角色 ARN、会话名与来源 IP
- 模板声明的每一项 Action 调用及其资源 ARN
- 人工审批人、审批时间与审批范围
- 脚本执行开始/结束时间与退出码

## 日志保留期

- 审计日志默认保留 90 天；到期按组织合规要求归档或删除。

## 告警条件

- 非审批时间窗内出现该角色的调用
- 调用的资源不在模板声明的 resources 内
- 同一任务的重试或写操作次数超过任务基线
- 临时凭证在到期后仍被使用

## 人工审批清单

- [ ] 已核对角色 ARN 与目标账号，确认不是生产账号
- [ ] 已将资源占位符替换为真实且最小范围的资源
- [ ] 已确认 duration 在审批时间窗内
- [ ] 已确认脚本不会自动执行，且执行后清理环境变量

## 模板说明

${template.notes.map((note) => `- ${note}`).join('\n')}
`;
}

module.exports = { render };
