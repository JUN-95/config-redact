# 技术设计：配置脱敏器

> 定位：优先做 · 痛点普遍、MVP 小、可直接复用 FormatHub 已有能力
> 文档类型：技术设计文档 · 读者：开发者与维护者 · 语言：中文
> 提示词版本见 `tool-ideas/config-redact/PROMPT.md`。本文描述"怎么设计与验证"，提示词描述"让 AI 怎么实现"。

## 1. 概述

### 1.1 一句话目标

本地识别 YAML / JSON / .env / K8s manifest 中的敏感字段值并遮盖，保留结构供贴工单、写文档、发截图。

### 1.2 痛点

- 把配置贴到工单或文档前手动打码，漏一个字段就是一次泄露。
- 在线脱敏工具要求上传配置内容，本身就成了新的泄露面。
- 简单正则会把普通字段也打码，破坏可读性，导致人们干脆不脱敏。

### 1.3 差异化来源

现有方案要么是在线服务（需上传），要么是编辑器插件（规则单一、不支持批量与 diff）。

## 2. 需求边界

### 2.1 必须实现（MVP）

1. 支持 .env / .yaml/.yml / .json / .toml / K8s Secret manifest
1. 双规则命中：键名关键词（password/secret/token/key/credential/private）+ 值特征（AKIA / sk- / ghp_ / 长 base64）
1. 保留缩进、键序与注释；替换值时保持字符串类型
1. --dry-run 输出 unified diff，不写文件；--out 指定输出路径
1. 幂等：再次运行已脱敏文件无变化

### 2.2 非目标（明确不做）

- 不解密
- 不保证识别所有可能的密钥
- 不上传任何内容
- 不修改原文件（除非显式 --out 指向原路径并备份）

边界判定原则：任何写操作、联网上传、自动安装、自动执行生成物，都不在 MVP 内；需要时另立任务并先过安全确认。

## 3. 架构与模块

| 模块 | 职责 |
| --- | --- |
| src/rules.js | 键名与值特征规则集 |
| src/walk.js | 按格式解析并遍历节点，记录 path/line |
| src/render.js | 按原格式回写，保留缩进与注释 |
| src/diff.js | unified diff 生成 |
| src/cli.js | scan / apply 子命令 |

架构约束：与 FormatHub 同构（Node.js 18+ / CommonJS / 单命令单任务）；模块之间只通过第 4 节的数据结构传递，不共享隐式全局状态。

## 4. 数据模型

| 结构 | 职责 | 字段 |
| --- | --- | --- |
| Rule | 一条脱敏规则 | type(key\|value), pattern, flags, severity, note |
| Finding | 一处命中 | path, line, key, value, matchBy(key\|value\|both) |
| RedactResult | 整体结果 | file, findings[], redactedText, warnings[] |

字段约定：
- 时间统一用 ISO 8601 字符串，带时区偏移；内部计算用 UTC。
- 路径统一用绝对路径字符串，由 `path.resolve` 生成，禁止拼接硬编码盘符。
- 任何可能含敏感值的字段都标记为 sensitive，渲染层负责遮蔽（见第 8 节）。

## 5. 接口设计

```text
redact scan <file> --format json|table
redact apply <file> --out <file> [--dry-run] [--show-original]
redact rules --list（查看当前规则集）
```

接口纪律：
- 退出码语义固定：0 成功、1 有命中/有违规、2 输入或环境错误。
- stdout 只输出结构化结果；警告、进度、人工审批提示一律走 stderr。
- 支持 `--format json` 的机器可读输出，字段与第 4 节一致。

## 6. 关键算法

1. 按扩展名选择解析器；未知扩展名直接拒绝，不猜测内容
1. 逐节点遍历：键名走关键词规则，值走特征规则，两者都记录命中来源
1. 嵌套对象与数组递归；K8s Secret 的 data/stringData 全部字段强制命中
1. 用固定长度掩码替换值（如 ********），字符串保持引号风格
1. 渲染回原格式并生成 diff；--dry-run 只输出 diff

算法纪律：不臆测缺失信息；信息不足时返回 unknown 并在报告中标注，禁止用默认值静默填充后当作事实。

## 7. 失败模式与处置

| 失败场景 | 处置档位与动作 |
| --- | --- |
| 目标格式解析失败 | 拒绝整个文件，不产出部分脱敏结果（防止误改） |
| 未知扩展名或二进制文件 | 拒绝并提示支持格式列表 |
| 存在未识别的注释语法 | 放行+标记 comment-dropped，在 warnings 中列出行号 |
| 输出路径已存在 | 拒绝覆盖，除非显式 --force |

档位定义：
- **拒绝**：阻断当前项并报错，不产出部分结果（用于语法错误、缺依赖、非法输入）。
- **放行 + 标记**：继续产出，但结果中显著标注，供下游消费（用于缺字段、超时、未知类型）。
- **汇总上报**：在报告末尾统一列出，不逐条中断流程（用于批量处理中的局部失败）。

禁止：整批因单条失败静默中止；全部降级为警告而无"拒绝"档。

## 8. 安全与隐私

- 默认不输出原值；--show-original 仅用于 scan 且有 stderr 警告
- 输出到 stdout 时提示"重定向到文件可能被日志采集"，建议用 --out
- 规则文件本身可编辑，但禁止从远程 URL 加载规则
- 处理 K8s Secret 时即使键名不敏感也全部遮盖

威胁面小结：本工具处理的文件/日志/配置可能含凭据；主要风险是"输出侧泄露"与"越权写操作"。缓解手段是默认只读、默认掩码、写操作显式授权与二次确认。

## 9. 测试策略

### 9.1 必测用例

| 用例 | 预期 |
| --- | --- |
| .env 含 DB_PASSWORD=sk_live_xxx | 值被遮盖，键名保留，diff 正确 |
| YAML 嵌套对象 + 行内注释 | 结构、注释、键序保留 |
| JSON 中键名含 key 但值不是密钥 | 按值规则不命中，不误报（可配置放宽） |
| K8s Secret stringData | 全部字段强制遮盖 |
| 对已脱敏文件再运行一次 | 输出与输入字节一致（幂等） |

### 9.2 分层验证

1. 单元测试：纯函数（解析、归一、规则判定、渲染）用 `node --test` 覆盖正常态与异常态。
2. 集成测试：真实输入文件 → 命令执行 → 退出码与输出断言。
3. 边界/反例：至少一条"看起来像命中但不该命中"的反例，防止规则过宽。
4. 幂等：写回类命令重复执行结果一致；只读类命令重复执行输出一致。
5. 全量回归：与 FormatHub 同仓库时须跑 `npm test` 与 `npm run check`，确认无新增失败。

## 10. 路线图

| 阶段 | 范围 |
| --- | --- |
| M0 | .env + JSON，键名规则 |
| M1 | YAML / TOML + 值特征规则 + diff |
| M2 | K8s Secret 特化规则 + 批量目录模式 |
| M3 | 与 log-timeline 共用规则集（仅在确实需要时抽取） |

M0 是可验证最小闭环；后续阶段必须在前一阶段有真实使用证据后才启动。插件化、多厂商扩展等"未来可能"不得提前实现。

## 11. 已知限制

- YAML 锚点、合并键等复杂特性可能丢失注释，会明确标记
- 无法判断一个看起来像密钥的值是否真的有效
- 不处理二进制文件与压缩包内的配置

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
