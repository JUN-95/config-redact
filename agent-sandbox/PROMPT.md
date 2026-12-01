# 提示词：AI Agent 云沙箱策略生成器

> 定位：值得投入 · 痛点大，需调用云 CLI 或理解权限模型，但无账号/付费依赖
> 用法：把本文件全文复制给 AI 编码代理（Claude Code / Copilot / WorkBuddy 等）作为首条指令。
> 配套技术设计见 `tool-ideas/agent-sandbox/TECH.md`；本文件是可直接执行的任务书，不是概念介绍。

## 1. 角色与目标

你是资深 Node.js 工具链开发者。请按本任务书从零实现一个名为 `agent-sandbox` 的本地小工具。

一句话目标：为 AI Agent 生成短期、最小权限、可审计的云访问配置模板，把"给 Agent 云权限"从口头约定变成可审查的产物。

## 2. 背景与痛点

- 大量团队已让 AI Agent 接触云环境，其中部分甚至触及生产，凭据泄露与误操作成为主要担忧。
- 最小权限策略难写：写太紧 Agent 卡住，写太松等于给自动化系统 broad access。
- Agent 的重试循环会在测试环境反复创建资源，产生意外账单。

## 3. 为什么值得自造

云厂商的 AI 网关/沙箱方案需要账号且偏商业化；本地生成"策略 + 脚本 + 审计清单"的脚手架少。

## 4. 任务范围

### 4.1 必须实现（MVP）

1. 内置常见任务模板：读 S3、写日志、只读 K8s、部署到测试环境
1. 输出三件套：最小权限 IAM policy 草稿、STS assume-role 临时凭据脚本、隔离环境变量启动脚本
1. 强制短期凭证（默认 1h，上限可配置），不允许写入长期密钥
1. 输出审计清单：需要记录的事件、日志保留期、告警条件
1. 产出目录非空时拒绝覆盖

### 4.2 明确不做

- 不创建真实云资源
- 不存储长期密钥
- 不替代人工审批
- 不自动执行生成的脚本

## 5. 技术栈与硬约束

1. Node.js 18+，CommonJS，与 FormatHub 同构；零常驻服务，单条命令完成一个任务
1. 本地优先：不上传文件/配置/密钥；网络访问仅限用户显式指定的云 CLI
1. 编排而非重写：调用已有 CLI（terraform / aws / gcloud / k8s 工具），自身只做解析、判断、展示
1. Windows 兼容：路径一律 path.join / path.resolve；.bat/.cmd 用 shell 模式；禁用硬编码本机绝对路径
1. 依赖纪律：默认零新增依赖；确需引入须在 TECH.md 写明理由、许可证与审查结论，并精确锁定版本
1. 验证纪律：沿用 FormatHub 教训——"检测可用 ≠ 能跑"，任何外部命令必须真实样本实跑

## 6. 数据契约

| 结构 | 职责 | 字段 |
| --- | --- | --- |
| TaskTemplate | 任务模板 | name, actions[], resources[], defaultDuration, notes |
| SandboxBundle | 生成产物 | policy, assumeRoleScript, runScript, auditChecklist, warnings[] |
| Guard | 安全约束 | maxDuration, forbidLongLivedKeys, requireApproval |

## 7. 接口契约

```text
agentsbx templates --list
agentsbx generate --task read-s3 --duration 1h --out ./sandbox
exit 0 = 生成成功；exit 1 = 参数违规；exit 2 = 输出目录冲突或写入失败
```

## 8. 核心算法

1. 按 --task 选择模板，未知模板直接拒绝并列出可用项
1. 校验 duration：必须为正整数且不超过上限，超限拒绝
1. 生成 policy：仅模板声明的 action/resource，禁止 *；生成后跑 iam-analyze 规则自检
1. 生成 assume-role 脚本：显式 role arn 占位符、session name、duration，不写死任何密钥
1. 生成启动脚本：只注入本次会话所需环境变量，执行后清理；默认不执行
1. 输出审计清单与人工审批提示

## 9. 失败模式与处置

每一条失败必须落到明确档位：拒绝（阻断并报错）、放行 + 标记（产出中显著标注）、汇总上报（统一报告列出）。

| 失败场景 | 处置动作 |
| --- | --- |
| 未知任务模板 | 拒绝，列出可用模板 |
| duration 超限或非数字 | 拒绝，说明上限 |
| 输出目录非空 | 拒绝，不覆盖任何文件 |
| policy 自检发现通配符 | 拒绝生成，指出规则命中（生成器自身不得产出宽泛策略） |

## 10. 安全边界

- 强制短期凭证；产物中不得出现 AKIA / sk- 等长期密钥特征串
- 生成的脚本默认不自动执行，且在首行注释中写明需人工审批
- 不向任何服务上传模板或策略内容
- 审计清单作为产物之一，不允许 --no-audit 跳过

## 11. 测试与验收

### 11.1 必须覆盖的用例

| 用例 | 预期 |
| --- | --- |
| 各内置模板生成 | 三件套齐全，policy 无 * |
| duration 25h | 拒绝生成，退出码 1 |
| 输出目录已有文件 | 拒绝覆盖，原文件字节不变 |
| 产物全文搜索密钥特征串 | 无命中 |
| 未知 task | 拒绝并列出可用模板 |

### 11.2 验收标准

1. 生成物经 iam-analyze 自检为 0 finding
1. 所有脚本首行含人工审批提示
1. 长期密钥特征串零命中

### 11.3 验证方式

- 单元测试：Node 内置 `node --test`，与 FormatHub 的 `test/*.test.js` 同构。
- 真实样本：至少一条基于真实输入（真实 `.env` / plan JSON / 日志等）的端到端用例；禁止只用自造的最小样本。
- 静态检查：`node --check` 全部源文件；新增依赖须 `npm audit` 无高危。
- 无证据不算完成：交付时给出命令 + 退出码 + 输出摘要。

## 12. 交付物清单

- `src/templates/index.js` — 任务模板注册表
- `src/policy.js` — 按模板生成最小权限 policy，并调用 iam 规则自检
- `src/sts.js` — 生成 assume-role 命令模板
- `src/audit.js` — 生成审计清单
- `src/cli.js` — generate / templates 子命令
- `test/agent-sandbox.test.js` — 覆盖第 11.1 节全部用例
- `README.md` — 安装、命令示例、退出码、已知限制
- `TECH.md` 中"已知限制"逐条与本实现核对，不得宣称未实现的能力

## 13. 禁止事项

- 禁止把敏感值写进日志、stdout 或报告（除非用户显式传入 --show-values 并有警告）
- 禁止静默吞异常：每条失败必须有明确处置（拒绝 / 放行+标记 / 汇总上报）
- 禁止自动修改用户文件：写回必须显式参数 + 备份，默认只读
- 禁止臆测：信息不足时保持沉默并标注 unknown，不猜测语言、字段或资源类型
- 禁止过度设计：不为"未来可能"引入框架、插件机制或抽象层

## 14. 资料来源

- 本会话上一轮「云计算开发效率工具栈」与「自造小工具机会矩阵」结论（2026-12-01）
- FormatHub 项目约定：.ai-memory/project_memory.md（检测可用≠能格式化、本地优先、零账号）
- 行业资料（外部检索，2026-12-01 访问，博客类来源仅作方向参考，非权威统计）：
-   - devhunt.org/free-alternatives：付费工具与开源替代对照
-   - ossalt.com/blog/open-source-devops-stack-complete-guide-2026：开源 DevOps 栈
-   - wpnews.pro/news/agentic-ai-security-starts-before-production：AI Agent 云访问调查摘要
-   - blog.nearsmarter.com/ai-infrastructure-debt-why-devops-teams-are-drowning-in-2026/：IaC 审查与成本治理数据
-   - techresolve.blog/2026/03/09/whats-your-biggest-pain-point-deploying-web-apps：环境变量漂移案例
-   - daily.dev/posts/why-it-worked-on-my-machine-still-happens-in-2026-wu83ivzac：环境漂移成本估算

## 15. 开始执行

1. 先按第 6、7 节冻结数据契约与接口，再写代码。
2. 按第 11.1 节先写失败用例（红灯），再实现（绿灯）。
3. 实现完成后按第 11.2 节逐条自检，并把命令与输出写进交付说明。
4. 若第 4.2 节"明确不做"中出现实现冲动，停下来向人类确认，不要自行扩大范围。
