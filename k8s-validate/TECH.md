# 技术设计：K8s YAML 离线校验器

> 定位：顺手做 · 开发量小，天花板较低，适合练手或补位
> 文档类型：技术设计文档 · 读者：开发者与维护者 · 语言：中文
> 提示词版本见 `tool-ideas/k8s-validate/PROMPT.md`。本文描述"怎么设计与验证"，提示词描述"让 AI 怎么实现"。

## 1. 概述

### 1.1 一句话目标

本地离线校验 K8s manifest 的结构与团队规范，在部署前发现缺 resources、latest 镜像、缺探针等问题。

### 1.2 痛点

- 手写 manifest 没有集群校验，错误到部署时才暴露。
- kubeval 类工具偏 schema，团队规范（禁 latest、需 resources）要另配平台策略。
- 多文档 YAML 里定位出错行号很麻烦。

### 1.3 差异化来源

完整 schema 校验 + 团队规范检查的组合多为平台功能；本地离线、单命令、带行号的轻量工具少。

## 2. 需求边界

### 2.1 必须实现（MVP）

1. 解析多文档 YAML，按 kind 做基础必填字段校验（apiVersion / metadata.name / spec）
1. 规范规则：禁 latest 镜像、容器需 resources.requests/limits、需 readiness/liveness 探针、需标准 labels
1. 规则可通过 JSON 文件增删，但不加载脚本
1. 输出含文件、文档序号、行号、严重度
1. 退出码：0=通过，1=有违规，2=解析错误

### 2.2 非目标（明确不做）

- 不连接集群
- 不做完整 OpenAPI schema 校验
- 不联网拉 CRD
- 不执行模板中的命令

边界判定原则：任何写操作、联网上传、自动安装、自动执行生成物，都不在 MVP 内；需要时另立任务并先过安全确认。

## 3. 架构与模块

| 模块 | 职责 |
| --- | --- |
| src/parse.js | 多文档 YAML 分割与解析，保留行号 |
| src/builtin.js | 常见 kind 的必填字段校验 |
| src/policy.js | 团队规范规则集 |
| src/report.js | md / json 输出 |

架构约束：与 FormatHub 同构（Node.js 18+ / CommonJS / 单命令单任务）；模块之间只通过第 4 节的数据结构传递，不共享隐式全局状态。

## 4. 数据模型

| 结构 | 职责 | 字段 |
| --- | --- | --- |
| Manifest | 单个文档 | kind, apiVersion, metadata, spec, docIndex, startLine |
| Finding | 一条问题 | severity, rule, docIndex, line, message |
| ValidateReport | 整体结果 | file, findings[], counts{}, exitCode |

字段约定：
- 时间统一用 ISO 8601 字符串，带时区偏移；内部计算用 UTC。
- 路径统一用绝对路径字符串，由 `path.resolve` 生成，禁止拼接硬编码盘符。
- 任何可能含敏感值的字段都标记为 sensitive，渲染层负责遮蔽（见第 8 节）。

## 5. 接口设计

```text
k8scheck <file|dir> [--rules rules.json] --format md|json
k8scheck rules --print-default
exit 0 = 通过；exit 1 = 有违规；exit 2 = YAML 解析错误
```

接口纪律：
- 退出码语义固定：0 成功、1 有命中/有违规、2 输入或环境错误。
- stdout 只输出结构化结果；警告、进度、人工审批提示一律走 stderr。
- 支持 `--format json` 的机器可读输出，字段与第 4 节一致。

## 6. 关键算法

1. 按 --- 分割文档，逐文档解析并行的信息映射到节点行号
1. 基础校验：apiVersion / kind / metadata.name 必填，缺失即 high
1. 遍历 spec.template.spec.containers（或 initContainers）跑规范规则
1. 镜像 tag 为 latest 或缺失 → high；resources 缺失 → medium
1. 按 severity 排序，输出文件 + 文档序号 + 行号

算法纪律：不臆测缺失信息；信息不足时返回 unknown 并在报告中标注，禁止用默认值静默填充后当作事实。

## 7. 失败模式与处置

| 失败场景 | 处置档位与动作 |
| --- | --- |
| YAML 解析失败 | 拒绝该文档，其余文档继续，汇总上报行号 |
| 未知 kind（含 CRD） | 放行+标记 unknown-kind，只跑通用规则 |
| 缺 apiVersion | 拒绝该文档 |
| 规则文件格式错误 | 拒绝运行，提示 rules --print-default |

档位定义：
- **拒绝**：阻断当前项并报错，不产出部分结果（用于语法错误、缺依赖、非法输入）。
- **放行 + 标记**：继续产出，但结果中显著标注，供下游消费（用于缺字段、超时、未知类型）。
- **汇总上报**：在报告末尾统一列出，不逐条中断流程（用于批量处理中的局部失败）。

禁止：整批因单条失败静默中止；全部降级为警告而无"拒绝"档。

## 8. 安全与隐私

- 只读解析，不连接任何集群或 API
- 不执行 manifest 中的命令、钩子或模板表达式
- 规则文件只允许增删规则条目，禁止脚本字段

威胁面小结：本工具处理的文件/日志/配置可能含凭据；主要风险是"输出侧泄露"与"越权写操作"。缓解手段是默认只读、默认掩码、写操作显式授权与二次确认。

## 9. 测试策略

### 9.1 必测用例

| 用例 | 预期 |
| --- | --- |
| 合规 Deployment | 无 finding，exit 0 |
| 镜像 latest + 缺 resources | 两条 finding，行号准确 |
| 多文档含一个语法错误 | 错误文档拒绝，其余仍检查 |
| 未知 CRD kind | unknown-kind 标记，不误报 |
| 自定义规则禁用 labels 检查 | 该项不再命中 |

### 9.2 分层验证

1. 单元测试：纯函数（解析、归一、规则判定、渲染）用 `node --test` 覆盖正常态与异常态。
2. 集成测试：真实输入文件 → 命令执行 → 退出码与输出断言。
3. 边界/反例：至少一条"看起来像命中但不该命中"的反例，防止规则过宽。
4. 幂等：写回类命令重复执行结果一致；只读类命令重复执行输出一致。
5. 全量回归：与 FormatHub 同仓库时须跑 `npm test` 与 `npm run check`，确认无新增失败。

## 10. 路线图

| 阶段 | 范围 |
| --- | --- |
| M0 | 单文档基础校验 + latest 规则 |
| M1 | 多文档 + 规范规则集 + 行号 |
| M2 | 目录批量 + 自定义规则文件 |

M0 是可验证最小闭环；后续阶段必须在前一阶段有真实使用证据后才启动。插件化、多厂商扩展等"未来可能"不得提前实现。

## 11. 已知限制

- 不是完整 schema 校验器，不保证 manifest 能被集群接受
- CRD 资源只能跑通用规则
- 不做跨文档引用一致性检查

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
