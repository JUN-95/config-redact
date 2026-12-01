# 技术设计：PR 云成本快评

> 定位：值得投入 · 痛点大，需调用云 CLI 或理解权限模型，但无账号/付费依赖
> 文档类型：技术设计文档 · 读者：开发者与维护者 · 语言：中文
> 提示词版本见 `tool-ideas/cost-diff/PROMPT.md`。本文描述"怎么设计与验证"，提示词描述"让 AI 怎么实现"。

## 1. 概述

### 1.1 一句话目标

读取 terraform plan JSON 的资源变更，用本地价格表估算月成本增量，把"这个 PR 每月多花多少钱"贴进评审意见。

### 1.2 痛点

- 成本问题往往要等月度账单才暴露，那时变更早已合入。
- 云效率数据显示平均约三分之一支出是浪费，多环境 sprawl 是主要来源之一。
- 完整成本工具偏商业化，个人开发者与小团队缺少离线极简方案。

### 1.3 差异化来源

Infracost 等有免费额度但功能与资源覆盖有限；完全离线、价格表自备的极简估算工具少。

## 2. 需求边界

### 2.1 必须实现（MVP）

1. 读取 terraform show -json 的 resource_changes
1. 内置可编辑的本地价格表 JSON（常见 EC2 / S3 / RDS / Lambda 等）
1. 按 region 选价，计算 create/delete/update 的月成本增量
1. 未定价资源标记 unpriced，不静默按 0 处理
1. 输出 markdown 表格，可直接贴 PR

### 2.2 非目标（明确不做）

- 不联网拉价格
- 不生成精确账单
- 不支持全部资源类型
- 不调用云 API

边界判定原则：任何写操作、联网上传、自动安装、自动执行生成物，都不在 MVP 内；需要时另立任务并先过安全确认。

## 3. 架构与模块

| 模块 | 职责 |
| --- | --- |
| src/price.js | 加载与校验价格表，按 type/region 匹配 |
| src/estimate.js | 从变更推导用量差并月化 |
| src/report.js | markdown / json 输出 |
| prices/default.json | 可编辑默认价格表 |

架构约束：与 FormatHub 同构（Node.js 18+ / CommonJS / 单命令单任务）；模块之间只通过第 4 节的数据结构传递，不共享隐式全局状态。

## 4. 数据模型

| 结构 | 职责 | 字段 |
| --- | --- | --- |
| PriceItem | 一条价格 | type, region, unit(hour\|gb\|request), price, note |
| Estimate | 单资源估算 | address, action, delta, monthly, priced(bool), note |
| CostReport | 整体报告 | region, items[], totalMonthly, unpriced[], assumptions[] |

字段约定：
- 时间统一用 ISO 8601 字符串，带时区偏移；内部计算用 UTC。
- 路径统一用绝对路径字符串，由 `path.resolve` 生成，禁止拼接硬编码盘符。
- 任何可能含敏感值的字段都标记为 sensitive，渲染层负责遮蔽（见第 8 节）。

## 5. 接口设计

```text
costx <plan.json> --prices prices.json --region ap-east-1 --format md|json
costx prices --validate <file>
exit 0 = 估算完成；exit 1 = 价格表缺失或非法；exit 2 = plan 输入错误
```

接口纪律：
- 退出码语义固定：0 成功、1 有命中/有违规、2 输入或环境错误。
- stdout 只输出结构化结果；警告、进度、人工审批提示一律走 stderr。
- 支持 `--format json` 的机器可读输出，字段与第 4 节一致。

## 6. 关键算法

1. 解析 plan JSON，过滤 no-op 变更
1. 按资源 type + region 匹配价格表；匹配不到则 priced=false 并计入 unpriced
1. 按资源常见字段推导用量：实例按 instance_type 小时价 × 730；存储按 gb；Lambda 按 request
1. create 记正增量，delete 记负增量，update 比较 before/after 用量差
1. 汇总 totalMonthly，渲染时显式列出假设与 unpriced 清单

算法纪律：不臆测缺失信息；信息不足时返回 unknown 并在报告中标注，禁止用默认值静默填充后当作事实。

## 7. 失败模式与处置

| 失败场景 | 处置档位与动作 |
| --- | --- |
| 价格表缺失或 JSON 非法 | 拒绝，提示 prices --validate |
| 资源类型未定价 | 放行+标记 unpriced，报告顶部列出 |
| 用量字段缺失 | 放行+标记 estimated，使用保守默认值并写明假设 |
| region 在价格表中不存在 | 拒绝，列出可用 region |

档位定义：
- **拒绝**：阻断当前项并报错，不产出部分结果（用于语法错误、缺依赖、非法输入）。
- **放行 + 标记**：继续产出，但结果中显著标注，供下游消费（用于缺字段、超时、未知类型）。
- **汇总上报**：在报告末尾统一列出，不逐条中断流程（用于批量处理中的局部失败）。

禁止：整批因单条失败静默中止；全部降级为警告而无"拒绝"档。

## 8. 安全与隐私

- 纯本地，价格表由用户提供，不联网下载
- 报告只含资源类型与估算金额，不输出配置细节
- 不执行 plan 中的任何操作

威胁面小结：本工具处理的文件/日志/配置可能含凭据；主要风险是"输出侧泄露"与"越权写操作"。缓解手段是默认只读、默认掩码、写操作显式授权与二次确认。

## 9. 测试策略

### 9.1 必测用例

| 用例 | 预期 |
| --- | --- |
| 新增一台按小时计费实例 | monthly 与手算一致 |
| 删除 S3 存储桶 | 负增量正确 |
| 未知资源类型 | unpriced 列出，total 不含它 |
| 价格表字段缺失 | prices --validate 报错，costx 拒绝运行 |
| region 不存在 | 退出码 1，列出可用 region |

### 9.2 分层验证

1. 单元测试：纯函数（解析、归一、规则判定、渲染）用 `node --test` 覆盖正常态与异常态。
2. 集成测试：真实输入文件 → 命令执行 → 退出码与输出断言。
3. 边界/反例：至少一条"看起来像命中但不该命中"的反例，防止规则过宽。
4. 幂等：写回类命令重复执行结果一致；只读类命令重复执行输出一致。
5. 全量回归：与 FormatHub 同仓库时须跑 `npm test` 与 `npm run check`，确认无新增失败。

## 10. 路线图

| 阶段 | 范围 |
| --- | --- |
| M0 | 单价表 + 按小时资源估算 + md 输出 |
| M1 | 存储与请求类资源 + unpriced 标记 |
| M2 | 与 plan-explain 共用 plan JSON，一次输入两份报告 |
| M3 | 价格表版本管理（仅在用户有维护需求时） |

M0 是可验证最小闭环；后续阶段必须在前一阶段有真实使用证据后才启动。插件化、多厂商扩展等"未来可能"不得提前实现。

## 11. 已知限制

- 价格表需人工维护，不保证与云厂商实时价格一致
- 不覆盖折扣、预留实例、免费额度与复杂计费模型
- 估算结果不能用于财务对账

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
