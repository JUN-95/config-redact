# 技术设计：Terraform plan 人话翻译器

> 定位：优先做 · 痛点普遍、MVP 小、可直接复用 FormatHub 已有能力
> 文档类型：技术设计文档 · 读者：开发者与维护者 · 语言：中文
> 提示词版本见 `tool-ideas/plan-explain/PROMPT.md`。本文描述"怎么设计与验证"，提示词描述"让 AI 怎么实现"。

## 1. 概述

### 1.1 一句话目标

把 terraform plan 的 JSON 输出转成人类可读的风险摘要，一眼看出会不会删生产库、有没有开放 0.0.0.0/0。

### 1.2 痛点

- plan 输出几百行，评审时容易漏掉关键的 delete 与 replace。
- AI 生成 IaC 让变更量上涨，人工审查跟不上节奏。
- 安全组、IAM 通配符这类高危改动和普通 tag 变更混在一起，视觉权重相同。

### 1.3 差异化来源

Scalr / Infracost 等偏商业化且绑定账号；本地纯文本摘要 + 风险分级的轻量工具少。

## 2. 需求边界

### 2.1 必须实现（MVP）

1. 调用 terraform show -json <plan> 获取结构化变更，或直接读已有 JSON
1. 遍历 resource_changes，分类 create / update / delete / replace
1. 高危规则：删除数据库/存储桶、安全组开放 0.0.0.0/0、IAM Action 或 Resource 为 *
1. 输出统计摘要 + 按风险等级排序的变更列表，支持 md / json
1. 退出码：0=无高危，1=有高危，2=输入错误

### 2.2 非目标（明确不做）

- 不执行 apply
- 不联网
- 不计算成本（交给 cost-diff）
- 不修改 plan 文件

边界判定原则：任何写操作、联网上传、自动安装、自动执行生成物，都不在 MVP 内；需要时另立任务并先过安全确认。

## 3. 架构与模块

| 模块 | 职责 |
| --- | --- |
| src/plan.js | 调用 terraform show -json 并校验 JSON 结构 |
| src/classify.js | actions 数组映射到变更类型 |
| src/risk.js | 高危规则集与等级判定 |
| src/report.js | md / json 渲染 |

架构约束：与 FormatHub 同构（Node.js 18+ / CommonJS / 单命令单任务）；模块之间只通过第 4 节的数据结构传递，不共享隐式全局状态。

## 4. 数据模型

| 结构 | 职责 | 字段 |
| --- | --- | --- |
| Change | 单个资源变更 | address, type, name, actions[], before, after |
| Risk | 一条风险命中 | level(high\|medium\|low), reason, address, rule |
| PlanSummary | 整体摘要 | counts{}, risks[], changes[], source |

字段约定：
- 时间统一用 ISO 8601 字符串，带时区偏移；内部计算用 UTC。
- 路径统一用绝对路径字符串，由 `path.resolve` 生成，禁止拼接硬编码盘符。
- 任何可能含敏感值的字段都标记为 sensitive，渲染层负责遮蔽（见第 8 节）。

## 5. 接口设计

```text
planx <plan-file> --format md|json
planx --stdin < plan.json
exit 0 = 无高危；exit 1 = 有高危；exit 2 = plan 文件损坏或 terraform 缺失
```

接口纪律：
- 退出码语义固定：0 成功、1 有命中/有违规、2 输入或环境错误。
- stdout 只输出结构化结果；警告、进度、人工审批提示一律走 stderr。
- 支持 `--format json` 的机器可读输出，字段与第 4 节一致。

## 6. 关键算法

1. 若给定 plan 二进制文件，执行 terraform show -json 得到结构化 JSON
1. 校验 required_version / terraform_version / resource_changes 字段存在
1. actions 映射：["no-op"]→noop，["create"]→create，["delete"]→delete，["delete","create"]→replace
1. 逐变更跑高危规则：type 为数据库/存储且 delete → high；ingress cidr 0.0.0.0/0 → high；IAM * → high
1. 按 risk level 降序、address 升序排序，渲染摘要与明细

算法纪律：不臆测缺失信息；信息不足时返回 unknown 并在报告中标注，禁止用默认值静默填充后当作事实。

## 7. 失败模式与处置

| 失败场景 | 处置档位与动作 |
| --- | --- |
| terraform 不在 PATH | 拒绝，提示安装命令；--stdin 模式不受影响 |
| plan JSON 损坏或字段缺失 | 拒绝，汇总上报缺失字段 |
| 未知 terraform_version | 放行+标记 version-unknown，仍按现有规则解析 |
| after 中含 sensitive 值 | 只输出 after_unknown 的键名，不输出值 |

档位定义：
- **拒绝**：阻断当前项并报错，不产出部分结果（用于语法错误、缺依赖、非法输入）。
- **放行 + 标记**：继续产出，但结果中显著标注，供下游消费（用于缺字段、超时、未知类型）。
- **汇总上报**：在报告末尾统一列出，不逐条中断流程（用于批量处理中的局部失败）。

禁止：整批因单条失败静默中止；全部降级为警告而无"拒绝"档。

## 8. 安全与隐私

- 全程只读；不执行 terraform apply 或任何写操作
- 不输出 sensitive 字段的值，只标注存在
- 不联网，不调用云 API
- 报告不含完整资源属性值，避免配置细节外泄

威胁面小结：本工具处理的文件/日志/配置可能含凭据；主要风险是"输出侧泄露"与"越权写操作"。缓解手段是默认只读、默认掩码、写操作显式授权与二次确认。

## 9. 测试策略

### 9.1 必测用例

| 用例 | 预期 |
| --- | --- |
| plan 含 delete RDS 实例 | high 风险命中，退出码 1 |
| 安全组 ingress cidr_blocks 含 0.0.0.0/0 | high 命中并指出 address |
| 纯新增 + tag 修改 | 无高危，退出码 0 |
| 无变更 plan | counts 全 0，报告明确写"无变更" |
| 大 plan（500+ 资源） | 在 5s 内完成，内存不异常 |

### 9.2 分层验证

1. 单元测试：纯函数（解析、归一、规则判定、渲染）用 `node --test` 覆盖正常态与异常态。
2. 集成测试：真实输入文件 → 命令执行 → 退出码与输出断言。
3. 边界/反例：至少一条"看起来像命中但不该命中"的反例，防止规则过宽。
4. 幂等：写回类命令重复执行结果一致；只读类命令重复执行输出一致。
5. 全量回归：与 FormatHub 同仓库时须跑 `npm test` 与 `npm run check`，确认无新增失败。

## 10. 路线图

| 阶段 | 范围 |
| --- | --- |
| M0 | 读取 JSON + 变更分类 + 统计摘要 |
| M1 | 高危规则 + md/json 输出 + 退出码 |
| M2 | 自定义规则文件（仅支持增删改规则，不支持脚本插件） |
| M3 | 与 cost-diff 共用同一份 plan JSON 输入 |

M0 是可验证最小闭环；后续阶段必须在前一阶段有真实使用证据后才启动。插件化、多厂商扩展等"未来可能"不得提前实现。

## 11. 已知限制

- 只理解 terraform show -json 的稳定字段，不保证覆盖所有 provider 私有字段
- 风险规则是启发式，不能替代完整策略引擎
- 不比较 plan 与远端实际状态（不做 drift 检测）

限制必须在 README 中逐条披露，禁止在 UI 或输出中宣称未实现的能力。

## 12. 资料来源

- 本会话上一轮「云计算开发效率工具栈」与「自造小工具机会矩阵」结论（2026-12-01）
- FormatHub 项目约定：.ai-memory/project_memory.md（检测可用≠能格式化、本地优先、零账号）
- 行业资料（外部检索，2026-12-01 访问，博客类来源仅作方向参考，非权威统计）：
-   - devhunt.org/free-alternatives：付费工具与开源替代对照
-   - ossalt.com/blog/open-source-devops-stack-complete-guide-2026：开源 DevOps 栈
-   - wpnews.pro/news/agentic-ai-security-starts-before-production：AI Agent 云访问调查摘要
-   - blog.nearsmarter.com/ai-infrastructure-debt-why-devops-teams-are-drowning-in-2026/：IaC 审查与成本治理数据
-   - techresolve.blog/2026/03/09/whats-your-biggest-pain-point-deploying-web-apps：环境变量漂移案例
-   - daily.dev/posts/why-it-worked-on-my-machine-still-happens-in-2026-wu83ivzac：环境漂移成本估算

资料性质声明：行业调查与博客数据仅用于说明痛点方向与优先级，不作为本工具功能正确性的依据；本设计的所有功能判据以第 2、6、7、9 节为准。
