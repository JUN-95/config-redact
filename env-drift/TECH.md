# 技术设计：环境变量漂移检测器

> 定位：优先做 · 痛点普遍、MVP 小、可直接复用 FormatHub 已有能力
> 文档类型：技术设计文档 · 读者：开发者与维护者 · 语言：中文
> 提示词版本见 `tool-ideas/env-drift/PROMPT.md`。本文描述"怎么设计与验证"，提示词描述"让 AI 怎么实现"。

## 1. 概述

### 1.1 一句话目标

本地读取 .env、CI 配置、云环境变量三处来源，输出缺失/多余/值不同的差异报告，不上传任何值。

### 1.2 痛点

- 新增一个变量，本地和预发都加了，生产漏了 → 部署后运行时 500。
- 同一个变量在 CI、云控制台、.env 里各有一份，没人知道哪份是准的。
- 手动逐个打开三个地方核对，容易漏且无法在 PR 中自动检查。

### 1.3 差异化来源

Doppler / Infisical 等是付费 SaaS 且要求把密钥托管到云端；本地零上传的三方对比工具几乎没有。

## 2. 需求边界

### 2.1 必须实现（MVP）

1. 读取 .env 与 .env.*，解析 KEY=VALUE，忽略注释与空行
1. 读取 CI 配置中声明的环境变量名（GitHub Actions 的 env / with，不读取 CI 平台密钥值）
1. 通过用户提供的云 CLI 命令读取云端变量名（如 vercel env ls / gcloud run services describe）
1. 三方键名集合对比，分类 missing / extra / value-diff
1. 值默认只输出 SHA-256 前 8 位，不输出明文；键名可完整输出
1. 退出码：0=无漂移，1=有漂移，2=输入错误

### 2.2 非目标（明确不做）

- 不修改任何远端配置
- 不解密任何值
- 不做密钥轮换
- 不上传文件内容

边界判定原则：任何写操作、联网上传、自动安装、自动执行生成物，都不在 MVP 内；需要时另立任务并先过安全确认。

## 3. 架构与模块

| 模块 | 职责 |
| --- | --- |
| src/sources/env-file.js | 读取并解析 .env 系列文件 |
| src/sources/ci.js | 从 CI YAML 中抽取变量名（不取值） |
| src/sources/cloud.js | 执行用户指定的云 CLI 命令并解析变量名 |
| src/compare.js | 集合并集排序、presence 位图、值哈希比对 |
| src/mask.js | 值哈希与敏感字段识别 |
| src/report.js | table / json 两种输出 |

架构约束：与 FormatHub 同构（Node.js 18+ / CommonJS / 单命令单任务）；模块之间只通过第 4 节的数据结构传递，不共享隐式全局状态。

## 4. 数据模型

| 结构 | 职责 | 字段 |
| --- | --- | --- |
| EnvSource | 单个来源的采集结果 | name, type(env\|ci\|cloud), keys[], values{}, readAt |
| DriftItem | 单个键的漂移结论 | key, presence{env,ci,cloud}, valueHash{}, status(missing\|extra\|value-diff\|ok) |
| DriftReport | 整体报告 | sources[], items[], summary{countByStatus}, generatedAt |

字段约定：
- 时间统一用 ISO 8601 字符串，带时区偏移；内部计算用 UTC。
- 路径统一用绝对路径字符串，由 `path.resolve` 生成，禁止拼接硬编码盘符。
- 任何可能含敏感值的字段都标记为 sensitive，渲染层负责遮蔽（见第 8 节）。

## 5. 接口设计

```text
envdrift scan --local .env --ci .github/workflows/app.yml --cloud "vercel env ls" --format table|json
exit 0 = 三方一致；exit 1 = 存在漂移；exit 2 = 输入或解析错误
envdrift scan --help（列出所有来源参数与格式）
```

接口纪律：
- 退出码语义固定：0 成功、1 有命中/有违规、2 输入或环境错误。
- stdout 只输出结构化结果；警告、进度、人工审批提示一律走 stderr。
- 支持 `--format json` 的机器可读输出，字段与第 4 节一致。

## 6. 关键算法

1. 归一化键名：去 BOM、Trim 首尾空白，保留大小写（默认大小写敏感，--ignore-case 可切换）
1. 逐来源采集：文件直接读；CI 走 YAML 解析；云端执行用户命令并解析输出，超时 10s
1. 对全部来源键名取并集并排序，逐键生成 presence 位图
1. 对每个存在的值计算 SHA-256 前 8 位（不保存明文），比较哈希判定 value-diff
1. 按 status 分类渲染；--show-values 时输出明文并打印红色警告到 stderr

算法纪律：不臆测缺失信息；信息不足时返回 unknown 并在报告中标注，禁止用默认值静默填充后当作事实。

## 7. 失败模式与处置

| 失败场景 | 处置档位与动作 |
| --- | --- |
| 云 CLI 命令不存在或退出码非 0 | 拒绝该来源，其余来源继续，汇总上报命令与 stderr 摘要 |
| 云 CLI 超时 | 放行+标记该来源 timeout，报告顶部显著提示 |
| .env 文件为空或仅注释 | 放行+标记 empty，视为存在但无键 |
| CI YAML 语法错误 | 拒绝该来源，汇总上报行号 |
| 键名为空或含控制字符 | 拒绝该行，汇总上报行号 |

档位定义：
- **拒绝**：阻断当前项并报错，不产出部分结果（用于语法错误、缺依赖、非法输入）。
- **放行 + 标记**：继续产出，但结果中显著标注，供下游消费（用于缺字段、超时、未知类型）。
- **汇总上报**：在报告末尾统一列出，不逐条中断流程（用于批量处理中的局部失败）。

禁止：整批因单条失败静默中止；全部降级为警告而无"拒绝"档。

## 8. 安全与隐私

- 值默认只输出哈希前缀；明文输出需显式 --show-values 且警告写 stderr
- 所有文件只读打开，不写回；云 CLI 只读命令由用户指定，工具不拼装写操作
- 报告中若出现疑似密钥值（键名含 token/secret/key 且值长度 > 20），无论 --show-values 一律掩码
- 云 CLI 的 stderr 只保留前 500 字符，防止命令回显泄露凭据

威胁面小结：本工具处理的文件/日志/配置可能含凭据；主要风险是"输出侧泄露"与"越权写操作"。缓解手段是默认只读、默认掩码、写操作显式授权与二次确认。

## 9. 测试策略

### 9.1 必测用例

| 用例 | 预期 |
| --- | --- |
| 三类来源齐全，含一个 missing、一个 value-diff | status 分类正确，退出码 1 |
| 三方完全一致 | 退出码 0，报告无漂移 |
| 云命令缺失 | 该来源标记 failed，其余来源仍产出报告 |
| 同名不同值但键名含 SECRET | 即使 --show-values 也掩码 |
| 空 .env 与超长值（10k 字符） | 不崩溃，超长值只输出哈希 |

### 9.2 分层验证

1. 单元测试：纯函数（解析、归一、规则判定、渲染）用 `node --test` 覆盖正常态与异常态。
2. 集成测试：真实输入文件 → 命令执行 → 退出码与输出断言。
3. 边界/反例：至少一条"看起来像命中但不该命中"的反例，防止规则过宽。
4. 幂等：写回类命令重复执行结果一致；只读类命令重复执行输出一致。
5. 全量回归：与 FormatHub 同仓库时须跑 `npm test` 与 `npm run check`，确认无新增失败。

## 10. 路线图

| 阶段 | 范围 |
| --- | --- |
| M0 | .env + CI 两来源对比，table 输出 |
| M1 | 云 CLI 来源 + json 输出 + 退出码 |
| M2 | --check 模式接入 CI，输出 PR 评论格式 markdown |
| M3 | 来源插件化（**已实现**，2026-12-02；用户指令解除原「仅在确有第 4 类来源需求时才做」的前置条件） |

M0 是可验证最小闭环；后续阶段必须在前一阶段有真实使用证据后才启动。插件化、多厂商扩展等"未来可能"不得提前实现。

M3 落地说明（用户裁决变更，显式披露）：
- 范围裁决：仅内置可插拔——新增来源只在 `src/sources/registry.js` 注册一处，不加载外部代码，零新增安全面
- 基准裁决：保持 cloud 基准（DEC-CMP-2 不变），插件来源只扩展 presence 位图与键名并集，不改 status 判定
- 实现要点：`registry.js` 注册表 + 内置 json 来源（第 4 类）+ `--source <type>=<input>` 可重复参数 + compare/report 动态类型
- 验证证据：`Plan/4. M3来源插件化_plan.md`；62/62 测试；真实 CLI 多来源输出、密钥零泄露、默认输出逐字不变

## 11. 已知限制

- CI 平台托管的密钥值无法读取，只能比对"变量名是否存在"
- 云 CLI 输出格式因厂商/版本而异，需要用户指定命令并可能调整解析规则
- 不做跨环境语义等价判断（如同一个值的不同编码）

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
