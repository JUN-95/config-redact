# 技术设计：开发环境指纹工具

> 定位：优先做 · 痛点普遍、MVP 小、可直接复用 FormatHub 已有能力
> 文档类型：技术设计文档 · 读者：开发者与维护者 · 语言：中文
> 提示词版本见 `tool-ideas/env-fingerprint/PROMPT.md`。本文描述"怎么设计与验证"，提示词描述"让 AI 怎么实现"。

## 1. 概述

### 1.1 一句话目标

采集本机工具版本与关键配置快照，产出可 diff 的 JSON，两台机器一键定位"我机器上能跑"的差异。

### 1.2 痛点

- "我机器上能跑"的根因常是 Node 版本、PATH 顺序、某个 CLI 装没装。
- 新人配环境要花半天到两天，问题分散在多个小任务里，不出现在任何看板上。
- 出问题时凭记忆说"我这边是 20"，无法给出可对照的证据。

### 1.3 差异化来源

商业团队有内部脚本，开源方案多绑定 CI 或容器；本地两机快照对比的轻量工具少。

## 2. 需求边界

### 2.1 必须实现（MVP）

1. 工具注册表：node / npm / docker / terraform / aws / gcloud / kubectl / git 等
1. 逐工具执行 version 探测（超时 3s），记录版本字符串与解析到的可执行文件路径
1. 采集 OS / arch / Node 版本 / PATH 顺序（去重、规范化）
1. 输出 fp.json 快照；diff 两个快照输出表格（新增/缺失/版本不同/PATH 顺序不同）
1. 主机名可选匿名化（--anonymous）

### 2.2 非目标（明确不做）

- 不采集环境变量的值
- 不自动修复差异
- 不上传快照
- 不做版本合规策略判定

边界判定原则：任何写操作、联网上传、自动安装、自动执行生成物，都不在 MVP 内；需要时另立任务并先过安全确认。

## 3. 架构与模块

| 模块 | 职责 |
| --- | --- |
| src/registry.js | 工具注册表与探测命令定义 |
| src/collect.js | 并行探测工具版本与路径（带超时） |
| src/normalize.js | 版本字符串与 PATH 规范化 |
| src/diff.js | 两快照逐字段对比 |
| src/cli.js | capture / diff 两个子命令 |

架构约束：与 FormatHub 同构（Node.js 18+ / CommonJS / 单命令单任务）；模块之间只通过第 4 节的数据结构传递，不共享隐式全局状态。

## 4. 数据模型

| 结构 | 职责 | 字段 |
| --- | --- | --- |
| ToolEntry | 单个工具采集结果 | name, version, path, status(ok\|missing\|timeout\|error) |
| Fingerprint | 快照 | host, os, arch, node, tools[], path[], capturedAt |
| DiffResult | 单字段差异 | key, a, b, status(same\|added\|removed\|changed) |

字段约定：
- 时间统一用 ISO 8601 字符串，带时区偏移；内部计算用 UTC。
- 路径统一用绝对路径字符串，由 `path.resolve` 生成，禁止拼接硬编码盘符。
- 任何可能含敏感值的字段都标记为 sensitive，渲染层负责遮蔽（见第 8 节）。

## 5. 接口设计

```text
envfp capture --out fp.json [--anonymous]
envfp diff base.json current.json --format table|json
exit 0 = 无差异；exit 1 = 有差异；exit 2 = 快照文件损坏
```

接口纪律：
- 退出码语义固定：0 成功、1 有命中/有违规、2 输入或环境错误。
- stdout 只输出结构化结果；警告、进度、人工审批提示一律走 stderr。
- 支持 `--format json` 的机器可读输出，字段与第 4 节一致。

## 6. 关键算法

1. 读工具注册表，逐项用 execFile 执行版本命令，超时 3s 即标记 timeout
1. PATH 按分号/冒号拆分，去空项、去重、展开 ~，保持原始顺序
1. 版本字符串只做轻量语义化归一（去 v 前缀、切分 numerically），不做完整 semver 比较
1. diff 时工具按 name 对齐，PATH 按有序序列比较并指出首个位置差异
1. 渲染时把 missing / version-changed 排在前面

算法纪律：不臆测缺失信息；信息不足时返回 unknown 并在报告中标注，禁止用默认值静默填充后当作事实。

## 7. 失败模式与处置

| 失败场景 | 处置档位与动作 |
| --- | --- |
| 工具未安装 | 放行+标记 missing（这是正常采集结果，不是错误） |
| 版本命令超时 | 放行+标记 timeout |
| 快照 JSON 损坏或字段缺失 | 拒绝该文件，汇总上报路径与解析错误 |
| 无写权限 | 拒绝写回，提示 --out 换路径 |

档位定义：
- **拒绝**：阻断当前项并报错，不产出部分结果（用于语法错误、缺依赖、非法输入）。
- **放行 + 标记**：继续产出，但结果中显著标注，供下游消费（用于缺字段、超时、未知类型）。
- **汇总上报**：在报告末尾统一列出，不逐条中断流程（用于批量处理中的局部失败）。

禁止：整批因单条失败静默中止；全部降级为警告而无"拒绝"档。

## 8. 安全与隐私

- 不记录环境变量值，只记录变量名可配置的白名单（默认空）
- --anonymous 时 host 替换为固定字符串，路径中的用户名脱敏
- 快照文件属用户本地产物，工具不上传、不回传遥测

威胁面小结：本工具处理的文件/日志/配置可能含凭据；主要风险是"输出侧泄露"与"越权写操作"。缓解手段是默认只读、默认掩码、写操作显式授权与二次确认。

## 9. 测试策略

### 9.1 必测用例

| 用例 | 预期 |
| --- | --- |
| 固定 PATH fixture，含重复项与空项 | 规范化后顺序与去重结果正确 |
| 某工具缺失、某工具超时 | status 分别为 missing / timeout，不中断采集 |
| 两快照版本不同 + PATH 顺序不同 | diff 两项均输出，排序正确 |
| 非法 JSON 快照 | exit 2，错误信息含文件路径 |
| --anonymous | 输出中不含真实主机名与用户名 |

### 9.2 分层验证

1. 单元测试：纯函数（解析、归一、规则判定、渲染）用 `node --test` 覆盖正常态与异常态。
2. 集成测试：真实输入文件 → 命令执行 → 退出码与输出断言。
3. 边界/反例：至少一条"看起来像命中但不该命中"的反例，防止规则过宽。
4. 幂等：写回类命令重复执行结果一致；只读类命令重复执行输出一致。
5. 全量回归：与 FormatHub 同仓库时须跑 `npm test` 与 `npm run check`，确认无新增失败。

## 10. 路线图

| 阶段 | 范围 |
| --- | --- |
| M0 | node / npm / git / docker 四类采集 + capture |
| M1 | diff + json 输出 + 匿名化 |
| M2 | 复用 FormatHub detectTools 注册表，统一工具清单 |
| M3 | README 模板：把 diff 结果渲染成环境说明文档 |

M0 是可验证最小闭环；后续阶段必须在前一阶段有真实使用证据后才启动。插件化、多厂商扩展等"未来可能"不得提前实现。

## 11. 已知限制

- 版本命令输出格式因工具而异，新工具需手工登记规整规则
- 只反映"装了什么版本"，不反映配置内容差异
- 不做自动安装或修复，避免不可逆操作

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
