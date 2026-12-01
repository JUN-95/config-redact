# 提示词：多服务日志时间线对齐

> 定位：顺手做 · 开发量小，天花板较低，适合练手或补位
> 用法：把本文件全文复制给 AI 编码代理（Claude Code / Copilot / WorkBuddy 等）作为首条指令。
> 配套技术设计见 `tool-ideas/log-timeline/TECH.md`；本文件是可直接执行的任务书，不是概念介绍。

## 1. 角色与目标

你是资深 Node.js 工具链开发者。请按本任务书从零实现一个名为 `log-timeline` 的本地小工具。

一句话目标：把多份服务日志按时间合并成单一时间线，支持 trace id 分组，输出可直接贴进排查文档的 markdown / CSV。

## 2. 背景与痛点

- 排查跨服务问题要在多个日志文件间来回对照时间戳，认知负担高。
- 不同服务的时间格式与时区不一致，手工对齐容易出错。
- 商业 APM 要账号且收费，本地日志合并工具少。

## 3. 为什么值得自造

APM 平台偏商业化；本地合并工具常忽略时区、坏行与 trace 关联。

## 4. 任务范围

### 4.1 必须实现（MVP）

1. 读取多份日志：JSON Lines 与"正则可解析的纯文本"两类
1. 解析 ISO 8601 / epoch 秒或毫秒时间戳，统一输出 UTC 或指定时区
1. 按时间归并排序，支持 --from/--to 时间窗与 --trace 过滤
1. 输出 markdown 表格或 CSV；每条保留来源文件与行号
1. 坏行不丢弃，按无法解析时间戳单独列出

### 4.2 明确不做

- 不采集新日志
- 不联网
- 不做全文检索
- 不修改原日志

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
| Entry | 单条日志 | ts, service, level, traceId, message, raw, source, line, tsStatus(ok\|unknown) |
| Timeline | 合并结果 | entries[], warnings[], range{from,to}, timezone |

## 7. 接口契约

```text
logline svc-a.log svc-b.log --from 2026-12-01T10:00:00Z --to 2026-12-01T11:00:00Z --format md
logline api.log worker.log --trace abc123 --timezone +08:00 --format csv
exit 0 = 成功；exit 1 = 全部行无法解析；exit 2 = 文件不存在
```

## 8. 核心算法

1. 逐文件流式读取（按行），按读取器规则提取时间戳、级别、trace id、消息
1. 时间戳解析：ISO 8601 优先，其次 epoch ms/s；带偏移的按偏移归一到目标时区
1. 每条记录保留原始行与行号；解析失败的 tsStatus=unknown，排在末尾并汇总
1. 多路归并：每文件一个游标，用小顶堆按 ts 取最小，避免一次性载入全部
1. 按 --from/--to 与 --trace 过滤后发射

## 9. 失败模式与处置

每一条失败必须落到明确档位：拒绝（阻断并报错）、放行 + 标记（产出中显著标注）、汇总上报（统一报告列出）。

| 失败场景 | 处置动作 |
| --- | --- |
| 单行无法解析时间戳 | 放行+标记 tsStatus=unknown，保留 raw 与行号 |
| 时间戳时区歧义（无偏移） | 放行+标记 assumed-utc，在报告顶部说明假设 |
| 文件不存在或不可读 | 拒绝该文件，其余继续，汇总上报 |
| 全部行均无法解析 | 退出码 1，输出诊断清单而非空结果 |

## 10. 安全边界

- 日志常含密钥：输出前可选 --redact 复用 config-redact 的规则集
- 不联网、不上传日志内容
- 只读原文件，不写回；大文件走流式读取并设总大小上限

## 11. 测试与验收

### 11.1 必须覆盖的用例

| 用例 | 预期 |
| --- | --- |
| 两种时间格式混排的文件 | 按时间正确排序 |
| 带 +08:00 偏移与 UTC 混排 | 归一后顺序正确 |
| --trace 过滤 | 只输出匹配 trace 的条目 |
| 含坏行 | 坏行在 unknown 区保留，不丢失 |
| 两个各 10 万行文件 | 流式处理不爆内存，耗时可接受 |

### 11.2 验收标准

1. 真实多服务日志合并后顺序与人工核对一致
1. 坏行零丢失，时区假设显式披露
1. 大文件流式处理有性能证据

### 11.3 验证方式

- 单元测试：Node 内置 `node --test`，与 FormatHub 的 `test/*.test.js` 同构。
- 真实样本：至少一条基于真实输入（真实 `.env` / plan JSON / 日志等）的端到端用例；禁止只用自造的最小样本。
- 静态检查：`node --check` 全部源文件；新增依赖须 `npm audit` 无高危。
- 无证据不算完成：交付时给出命令 + 退出码 + 输出摘要。

## 12. 交付物清单

- `src/readers/index.js` — JSON Lines 与正则文本两种读取器
- `src/ts.js` — 多格式时间戳解析与时区归一化
- `src/merge.js` — 流式归并排序，避免全量载入超大文件
- `src/group.js` — trace id 分组与时间窗过滤
- `src/emit.js` — md / csv 输出
- `test/log-timeline.test.js` — 覆盖第 11.1 节全部用例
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
