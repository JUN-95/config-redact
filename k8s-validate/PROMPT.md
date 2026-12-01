# 提示词：K8s YAML 离线校验器

> 定位：顺手做 · 开发量小，天花板较低，适合练手或补位
> 用法：把本文件全文复制给 AI 编码代理（Claude Code / Copilot / WorkBuddy 等）作为首条指令。
> 配套技术设计见 `tool-ideas/k8s-validate/TECH.md`；本文件是可直接执行的任务书，不是概念介绍。

## 1. 角色与目标

你是资深 Node.js 工具链开发者。请按本任务书从零实现一个名为 `k8s-validate` 的本地小工具。

一句话目标：本地离线校验 K8s manifest 的结构与团队规范，在部署前发现缺 resources、latest 镜像、缺探针等问题。

## 2. 背景与痛点

- 手写 manifest 没有集群校验，错误到部署时才暴露。
- kubeval 类工具偏 schema，团队规范（禁 latest、需 resources）要另配平台策略。
- 多文档 YAML 里定位出错行号很麻烦。

## 3. 为什么值得自造

完整 schema 校验 + 团队规范检查的组合多为平台功能；本地离线、单命令、带行号的轻量工具少。

## 4. 任务范围

### 4.1 必须实现（MVP）

1. 解析多文档 YAML，按 kind 做基础必填字段校验（apiVersion / metadata.name / spec）
1. 规范规则：禁 latest 镜像、容器需 resources.requests/limits、需 readiness/liveness 探针、需标准 labels
1. 规则可通过 JSON 文件增删，但不加载脚本
1. 输出含文件、文档序号、行号、严重度
1. 退出码：0=通过，1=有违规，2=解析错误

### 4.2 明确不做

- 不连接集群
- 不做完整 OpenAPI schema 校验
- 不联网拉 CRD
- 不执行模板中的命令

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
| Manifest | 单个文档 | kind, apiVersion, metadata, spec, docIndex, startLine |
| Finding | 一条问题 | severity, rule, docIndex, line, message |
| ValidateReport | 整体结果 | file, findings[], counts{}, exitCode |

## 7. 接口契约

```text
k8scheck <file|dir> [--rules rules.json] --format md|json
k8scheck rules --print-default
exit 0 = 通过；exit 1 = 有违规；exit 2 = YAML 解析错误
```

## 8. 核心算法

1. 按 --- 分割文档，逐文档解析并行的信息映射到节点行号
1. 基础校验：apiVersion / kind / metadata.name 必填，缺失即 high
1. 遍历 spec.template.spec.containers（或 initContainers）跑规范规则
1. 镜像 tag 为 latest 或缺失 → high；resources 缺失 → medium
1. 按 severity 排序，输出文件 + 文档序号 + 行号

## 9. 失败模式与处置

每一条失败必须落到明确档位：拒绝（阻断并报错）、放行 + 标记（产出中显著标注）、汇总上报（统一报告列出）。

| 失败场景 | 处置动作 |
| --- | --- |
| YAML 解析失败 | 拒绝该文档，其余文档继续，汇总上报行号 |
| 未知 kind（含 CRD） | 放行+标记 unknown-kind，只跑通用规则 |
| 缺 apiVersion | 拒绝该文档 |
| 规则文件格式错误 | 拒绝运行，提示 rules --print-default |

## 10. 安全边界

- 只读解析，不连接任何集群或 API
- 不执行 manifest 中的命令、钩子或模板表达式
- 规则文件只允许增删规则条目，禁止脚本字段

## 11. 测试与验收

### 11.1 必须覆盖的用例

| 用例 | 预期 |
| --- | --- |
| 合规 Deployment | 无 finding，exit 0 |
| 镜像 latest + 缺 resources | 两条 finding，行号准确 |
| 多文档含一个语法错误 | 错误文档拒绝，其余仍检查 |
| 未知 CRD kind | unknown-kind 标记，不误报 |
| 自定义规则禁用 labels 检查 | 该项不再命中 |

### 11.2 验收标准

1. 对真实 manifest 能检出 latest 与缺 resources
1. 行号与源文件对应准确
1. 退出码三分支均有测试

### 11.3 验证方式

- 单元测试：Node 内置 `node --test`，与 FormatHub 的 `test/*.test.js` 同构。
- 真实样本：至少一条基于真实输入（真实 `.env` / plan JSON / 日志等）的端到端用例；禁止只用自造的最小样本。
- 静态检查：`node --check` 全部源文件；新增依赖须 `npm audit` 无高危。
- 无证据不算完成：交付时给出命令 + 退出码 + 输出摘要。

## 12. 交付物清单

- `src/parse.js` — 多文档 YAML 分割与解析，保留行号
- `src/builtin.js` — 常见 kind 的必填字段校验
- `src/policy.js` — 团队规范规则集
- `src/report.js` — md / json 输出
- `test/k8s-validate.test.js` — 覆盖第 11.1 节全部用例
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
