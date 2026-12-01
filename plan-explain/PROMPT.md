# 提示词：Terraform plan 人话翻译器

> 定位：优先做 · 痛点普遍、MVP 小、可直接复用 FormatHub 已有能力
> 用法：把本文件全文复制给 AI 编码代理（Claude Code / Copilot / WorkBuddy 等）作为首条指令。
> 配套技术设计见 `tool-ideas/plan-explain/TECH.md`；本文件是可直接执行的任务书，不是概念介绍。

## 1. 角色与目标

你是资深 Node.js 工具链开发者。请按本任务书从零实现一个名为 `plan-explain` 的本地小工具。

一句话目标：把 terraform plan 的 JSON 输出转成人类可读的风险摘要，一眼看出会不会删生产库、有没有开放 0.0.0.0/0。

## 2. 背景与痛点

- plan 输出几百行，评审时容易漏掉关键的 delete 与 replace。
- AI 生成 IaC 让变更量上涨，人工审查跟不上节奏。
- 安全组、IAM 通配符这类高危改动和普通 tag 变更混在一起，视觉权重相同。

## 3. 为什么值得自造

Scalr / Infracost 等偏商业化且绑定账号；本地纯文本摘要 + 风险分级的轻量工具少。

## 4. 任务范围

### 4.1 必须实现（MVP）

1. 调用 terraform show -json <plan> 获取结构化变更，或直接读已有 JSON
1. 遍历 resource_changes，分类 create / update / delete / replace
1. 高危规则：删除数据库/存储桶、安全组开放 0.0.0.0/0、IAM Action 或 Resource 为 *
1. 输出统计摘要 + 按风险等级排序的变更列表，支持 md / json
1. 退出码：0=无高危，1=有高危，2=输入错误

### 4.2 明确不做

- 不执行 apply
- 不联网
- 不计算成本（交给 cost-diff）
- 不修改 plan 文件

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
| Change | 单个资源变更 | address, type, name, actions[], before, after |
| Risk | 一条风险命中 | level(high\|medium\|low), reason, address, rule |
| PlanSummary | 整体摘要 | counts{}, risks[], changes[], source |

## 7. 接口契约

```text
planx <plan-file> --format md|json
planx --stdin < plan.json
exit 0 = 无高危；exit 1 = 有高危；exit 2 = plan 文件损坏或 terraform 缺失
```

## 8. 核心算法

1. 若给定 plan 二进制文件，执行 terraform show -json 得到结构化 JSON
1. 校验 required_version / terraform_version / resource_changes 字段存在
1. actions 映射：["no-op"]→noop，["create"]→create，["delete"]→delete，["delete","create"]→replace
1. 逐变更跑高危规则：type 为数据库/存储且 delete → high；ingress cidr 0.0.0.0/0 → high；IAM * → high
1. 按 risk level 降序、address 升序排序，渲染摘要与明细

## 9. 失败模式与处置

每一条失败必须落到明确档位：拒绝（阻断并报错）、放行 + 标记（产出中显著标注）、汇总上报（统一报告列出）。

| 失败场景 | 处置动作 |
| --- | --- |
| terraform 不在 PATH | 拒绝，提示安装命令；--stdin 模式不受影响 |
| plan JSON 损坏或字段缺失 | 拒绝，汇总上报缺失字段 |
| 未知 terraform_version | 放行+标记 version-unknown，仍按现有规则解析 |
| after 中含 sensitive 值 | 只输出 after_unknown 的键名，不输出值 |

## 10. 安全边界

- 全程只读；不执行 terraform apply 或任何写操作
- 不输出 sensitive 字段的值，只标注存在
- 不联网，不调用云 API
- 报告不含完整资源属性值，避免配置细节外泄

## 11. 测试与验收

### 11.1 必须覆盖的用例

| 用例 | 预期 |
| --- | --- |
| plan 含 delete RDS 实例 | high 风险命中，退出码 1 |
| 安全组 ingress cidr_blocks 含 0.0.0.0/0 | high 命中并指出 address |
| 纯新增 + tag 修改 | 无高危，退出码 0 |
| 无变更 plan | counts 全 0，报告明确写"无变更" |
| 大 plan（500+ 资源） | 在 5s 内完成，内存不异常 |

### 11.2 验收标准

1. 用真实 terraform plan 生成 JSON 后，人工核对的高危项全部命中
1. 退出码分支与敏感值遮蔽均有用例
1. 输出 md 可直接粘贴到 PR 评审意见

### 11.3 验证方式

- 单元测试：Node 内置 `node --test`，与 FormatHub 的 `test/*.test.js` 同构。
- 真实样本：至少一条基于真实输入（真实 `.env` / plan JSON / 日志等）的端到端用例；禁止只用自造的最小样本。
- 静态检查：`node --check` 全部源文件；新增依赖须 `npm audit` 无高危。
- 无证据不算完成：交付时给出命令 + 退出码 + 输出摘要。

## 12. 交付物清单

- `src/plan.js` — 调用 terraform show -json 并校验 JSON 结构
- `src/classify.js` — actions 数组映射到变更类型
- `src/risk.js` — 高危规则集与等级判定
- `src/report.js` — md / json 渲染
- `test/plan-explain.test.js` — 覆盖第 11.1 节全部用例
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
