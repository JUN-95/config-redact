# 云计算方向自造小工具：文档索引

本目录收录 11 个"市面上没有或要付费、但很有价值"的本地小工具设计，每个工具两份文档：

- **PROMPT.md**：可直接投喂给 AI 编码代理的任务书，含范围、数据契约、接口、算法、失败模式、安全与验收标准。
- **TECH.md**：人类可读的技术设计文档，含架构、数据模型、失败处置、测试策略与路线图。

## 工具清单

| # | 工具 | 优先级 | 一句话目标 | 技术设计 |
| --- | --- | --- | --- | --- |
| 01 | [环境变量漂移检测器](./env-drift/PROMPT.md) | 优先做 | 本地读取 .env、CI 配置、云环境变量三处来源，输出缺失/多余/值不同的差异报告，不上传任何值。 | [技术设计](./env-drift/TECH.md) |
| 02 | [开发环境指纹工具](./env-fingerprint/PROMPT.md) | 优先做 | 采集本机工具版本与关键配置快照，产出可 diff 的 JSON，两台机器一键定位"我机器上能跑"的差异。 | [技术设计](./env-fingerprint/TECH.md) |
| 03 | [配置脱敏器](./config-redact/PROMPT.md) | 优先做 | 本地识别 YAML / JSON / .env / K8s manifest 中的敏感字段值并遮盖，保留结构供贴工单、写文档、发截图。 | [技术设计](./config-redact/TECH.md) |
| 04 | [Terraform plan 人话翻译器](./plan-explain/PROMPT.md) | 优先做 | 把 terraform plan 的 JSON 输出转成人类可读的风险摘要，一眼看出会不会删生产库、有没有开放 0.0.0.0/0。 | [技术设计](./plan-explain/TECH.md) |
| 05 | [IAM 策略最小权限分析器](./iam-analyze/PROMPT.md) | 值得投入 | 输入 IAM policy JSON，标出过宽权限并给出可执行的收紧建议，用于 AI 生成 IaC 的提交前审查。 | [技术设计](./iam-analyze/TECH.md) |
| 06 | [AI Agent 云沙箱策略生成器](./agent-sandbox/PROMPT.md) | 值得投入 | 为 AI Agent 生成短期、最小权限、可审计的云访问配置模板，把"给 Agent 云权限"从口头约定变成可审查的产物。 | [技术设计](./agent-sandbox/TECH.md) |
| 07 | [PR 云成本快评](./cost-diff/PROMPT.md) | 值得投入 | 读取 terraform plan JSON 的资源变更，用本地价格表估算月成本增量，把"这个 PR 每月多花多少钱"贴进评审意见。 | [技术设计](./cost-diff/TECH.md) |
| 08 | [端口/进程占用扫描器](./port-scan/PROMPT.md) | 顺手做 | 扫描本机监听端口，关联 PID、进程名与启动目录，提供"确认后终止"的安全操作，替代零散的 netstat/taskkill 组合。 | [技术设计](./port-scan/TECH.md) |
| 09 | [配置格式统一器](./config-unify/PROMPT.md) | 顺手做 | 本地在 YAML / JSON / TOML 间互转，尽量保留键序与注释，并提供 --check 做格式一致性校验。 | [技术设计](./config-unify/TECH.md) |
| 10 | [K8s YAML 离线校验器](./k8s-validate/PROMPT.md) | 顺手做 | 本地离线校验 K8s manifest 的结构与团队规范，在部署前发现缺 resources、latest 镜像、缺探针等问题。 | [技术设计](./k8s-validate/TECH.md) |
| 11 | [多服务日志时间线对齐](./log-timeline/PROMPT.md) | 顺手做 | 把多份服务日志按时间合并成单一时间线，支持 trace id 分组，输出可直接贴进排查文档的 markdown / CSV。 | [技术设计](./log-timeline/TECH.md) |

## 优先级说明

- **优先做**：痛点普遍、MVP 小、可直接复用 FormatHub 已有能力
- **值得投入**：痛点大，需调用云 CLI 或理解权限模型，但无账号/付费依赖
- **顺手做**：开发量小，天花板较低，适合练手或补位

## 统一技术约定

- Node.js 18+，CommonJS，与 FormatHub 同构；零常驻服务，单条命令完成一个任务
- 本地优先：不上传文件/配置/密钥；网络访问仅限用户显式指定的云 CLI
- 编排而非重写：调用已有 CLI（terraform / aws / gcloud / k8s 工具），自身只做解析、判断、展示
- Windows 兼容：路径一律 path.join / path.resolve；.bat/.cmd 用 shell 模式；禁用硬编码本机绝对路径
- 依赖纪律：默认零新增依赖；确需引入须在 TECH.md 写明理由、许可证与审查结论，并精确锁定版本
- 验证纪律：沿用 FormatHub 教训——"检测可用 ≠ 能跑"，任何外部命令必须真实样本实跑

## 维护方式

1. 所有内容集中在 `tool-ideas/_data.js`，改完后运行 `node tool-ideas/_generate.js` 重新生成全部文档。
2. 不要在生成的 `PROMPT.md` / `TECH.md` 中手工修改后可复用的内容；需要改就改数据源再生成。
3. 新增工具：在 `_data.js` 的 `TOOLS` 数组追加一项，字段照现有条目填写，然后重新生成。
4. 每份文档末尾的"资料来源"指向本会话检索结论与 FormatHub 项目记忆；行业数据为方向参考，非权威统计。

## 与 FormatHub 的关系

这些工具是独立小项目，沿用 FormatHub 的四条工程约定：编排已有 CLI 而非重写引擎、本地优先零账号、检测可用必须实跑验证、单一痛点做到极致。它们不修改 FormatHub 现有代码。

## 资料来源

- 本会话上一轮「云计算开发效率工具栈」与「自造小工具机会矩阵」结论（2026-12-01）
- FormatHub 项目约定：.ai-memory/project_memory.md（检测可用≠能格式化、本地优先、零账号）
- 行业资料（外部检索，2026-12-01 访问，博客类来源仅作方向参考，非权威统计）：
-   - devhunt.org/free-alternatives：付费工具与开源替代对照
-   - ossalt.com/blog/open-source-devops-stack-complete-guide-2026：开源 DevOps 栈
-   - wpnews.pro/news/agentic-ai-security-starts-before-production：AI Agent 云访问调查摘要
-   - blog.nearsmarter.com/ai-infrastructure-debt-why-devops-teams-are-drowning-in-2026/：IaC 审查与成本治理数据
-   - techresolve.blog/2026/03/09/whats-your-biggest-pain-point-deploying-web-apps：环境变量漂移案例
-   - daily.dev/posts/why-it-worked-on-my-machine-still-happens-in-2026-wu83ivzac：环境漂移成本估算
