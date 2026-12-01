# 提示词：PR 云成本快评

> 定位：值得投入 · 痛点大，需调用云 CLI 或理解权限模型，但无账号/付费依赖
> 用法：把本文件全文复制给 AI 编码代理（Claude Code / Copilot / WorkBuddy 等）作为首条指令。
> 配套技术设计见 `tool-ideas/cost-diff/TECH.md`；本文件是可直接执行的任务书，不是概念介绍。

## 1. 角色与目标

你是资深 Node.js 工具链开发者。请按本任务书从零实现一个名为 `cost-diff` 的本地小工具。

一句话目标：读取 terraform plan JSON 的资源变更，用本地价格表估算月成本增量，把"这个 PR 每月多花多少钱"贴进评审意见。

## 2. 背景与痛点

- 成本问题往往要等月度账单才暴露，那时变更早已合入。
- 云效率数据显示平均约三分之一支出是浪费，多环境 sprawl 是主要来源之一。
- 完整成本工具偏商业化，个人开发者与小团队缺少离线极简方案。

## 3. 为什么值得自造

Infracost 等有免费额度但功能与资源覆盖有限；完全离线、价格表自备的极简估算工具少。

## 4. 任务范围

### 4.1 必须实现（MVP）

1. 读取 terraform show -json 的 resource_changes
1. 内置可编辑的本地价格表 JSON（常见 EC2 / S3 / RDS / Lambda 等）
1. 按 region 选价，计算 create/delete/update 的月成本增量
1. 未定价资源标记 unpriced，不静默按 0 处理
1. 输出 markdown 表格，可直接贴 PR

### 4.2 明确不做

- 不联网拉价格
- 不生成精确账单
- 不支持全部资源类型
- 不调用云 API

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
| PriceItem | 一条价格 | type, region, unit(hour\|gb\|request), price, note |
| Estimate | 单资源估算 | address, action, delta, monthly, priced(bool), note |
| CostReport | 整体报告 | region, items[], totalMonthly, unpriced[], assumptions[] |

## 7. 接口契约

```text
costx <plan.json> --prices prices.json --region ap-east-1 --format md|json
costx prices --validate <file>
exit 0 = 估算完成；exit 1 = 价格表缺失或非法；exit 2 = plan 输入错误
```

## 8. 核心算法

1. 解析 plan JSON，过滤 no-op 变更
1. 按资源 type + region 匹配价格表；匹配不到则 priced=false 并计入 unpriced
1. 按资源常见字段推导用量：实例按 instance_type 小时价 × 730；存储按 gb；Lambda 按 request
1. create 记正增量，delete 记负增量，update 比较 before/after 用量差
1. 汇总 totalMonthly，渲染时显式列出假设与 unpriced 清单

## 9. 失败模式与处置

每一条失败必须落到明确档位：拒绝（阻断并报错）、放行 + 标记（产出中显著标注）、汇总上报（统一报告列出）。

| 失败场景 | 处置动作 |
| --- | --- |
| 价格表缺失或 JSON 非法 | 拒绝，提示 prices --validate |
| 资源类型未定价 | 放行+标记 unpriced，报告顶部列出 |
| 用量字段缺失 | 放行+标记 estimated，使用保守默认值并写明假设 |
| region 在价格表中不存在 | 拒绝，列出可用 region |

## 10. 安全边界

- 纯本地，价格表由用户提供，不联网下载
- 报告只含资源类型与估算金额，不输出配置细节
- 不执行 plan 中的任何操作

## 11. 测试与验收

### 11.1 必须覆盖的用例

| 用例 | 预期 |
| --- | --- |
| 新增一台按小时计费实例 | monthly 与手算一致 |
| 删除 S3 存储桶 | 负增量正确 |
| 未知资源类型 | unpriced 列出，total 不含它 |
| 价格表字段缺失 | prices --validate 报错，costx 拒绝运行 |
| region 不存在 | 退出码 1，列出可用 region |

### 11.2 验收标准

1. 手算核对 3 个典型资源的月成本，误差在约定范围内
1. unpriced 与 estimated 标记在报告中显著可见
1. 报告明确写"估算，非账单"

### 11.3 验证方式

- 单元测试：Node 内置 `node --test`，与 FormatHub 的 `test/*.test.js` 同构。
- 真实样本：至少一条基于真实输入（真实 `.env` / plan JSON / 日志等）的端到端用例；禁止只用自造的最小样本。
- 静态检查：`node --check` 全部源文件；新增依赖须 `npm audit` 无高危。
- 无证据不算完成：交付时给出命令 + 退出码 + 输出摘要。

## 12. 交付物清单

- `src/price.js` — 加载与校验价格表，按 type/region 匹配
- `src/estimate.js` — 从变更推导用量差并月化
- `src/report.js` — markdown / json 输出
- `prices/default.json` — 可编辑默认价格表
- `test/cost-diff.test.js` — 覆盖第 11.1 节全部用例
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
