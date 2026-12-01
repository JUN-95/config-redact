# 提示词：配置脱敏器

> 定位：优先做 · 痛点普遍、MVP 小、可直接复用 FormatHub 已有能力
> 用法：把本文件全文复制给 AI 编码代理（Claude Code / Copilot / WorkBuddy 等）作为首条指令。
> 配套技术设计见 `tool-ideas/config-redact/TECH.md`；本文件是可直接执行的任务书，不是概念介绍。

## 1. 角色与目标

你是资深 Node.js 工具链开发者。请按本任务书从零实现一个名为 `config-redact` 的本地小工具。

一句话目标：本地识别 YAML / JSON / .env / K8s manifest 中的敏感字段值并遮盖，保留结构供贴工单、写文档、发截图。

## 2. 背景与痛点

- 把配置贴到工单或文档前手动打码，漏一个字段就是一次泄露。
- 在线脱敏工具要求上传配置内容，本身就成了新的泄露面。
- 简单正则会把普通字段也打码，破坏可读性，导致人们干脆不脱敏。

## 3. 为什么值得自造

现有方案要么是在线服务（需上传），要么是编辑器插件（规则单一、不支持批量与 diff）。

## 4. 任务范围

### 4.1 必须实现（MVP）

1. 支持 .env / .yaml/.yml / .json / .toml / K8s Secret manifest
1. 双规则命中：键名关键词（password/secret/token/key/credential/private）+ 值特征（AKIA / sk- / ghp_ / 长 base64）
1. 保留缩进、键序与注释；替换值时保持字符串类型
1. --dry-run 输出 unified diff，不写文件；--out 指定输出路径
1. 幂等：再次运行已脱敏文件无变化

### 4.2 明确不做

- 不解密
- 不保证识别所有可能的密钥
- 不上传任何内容
- 不修改原文件（除非显式 --out 指向原路径并备份）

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
| Rule | 一条脱敏规则 | type(key\|value), pattern, flags, severity, note |
| Finding | 一处命中 | path, line, key, value, matchBy(key\|value\|both) |
| RedactResult | 整体结果 | file, findings[], redactedText, warnings[] |

## 7. 接口契约

```text
redact scan <file> --format json|table
redact apply <file> --out <file> [--dry-run] [--show-original]
redact rules --list（查看当前规则集）
```

## 8. 核心算法

1. 按扩展名选择解析器；未知扩展名直接拒绝，不猜测内容
1. 逐节点遍历：键名走关键词规则，值走特征规则，两者都记录命中来源
1. 嵌套对象与数组递归；K8s Secret 的 data/stringData 全部字段强制命中
1. 用固定长度掩码替换值（如 ********），字符串保持引号风格
1. 渲染回原格式并生成 diff；--dry-run 只输出 diff

## 9. 失败模式与处置

每一条失败必须落到明确档位：拒绝（阻断并报错）、放行 + 标记（产出中显著标注）、汇总上报（统一报告列出）。

| 失败场景 | 处置动作 |
| --- | --- |
| 目标格式解析失败 | 拒绝整个文件，不产出部分脱敏结果（防止误改） |
| 未知扩展名或二进制文件 | 拒绝并提示支持格式列表 |
| 存在未识别的注释语法 | 放行+标记 comment-dropped，在 warnings 中列出行号 |
| 输出路径已存在 | 拒绝覆盖，除非显式 --force |

## 10. 安全边界

- 默认不输出原值；--show-original 仅用于 scan 且有 stderr 警告
- 输出到 stdout 时提示"重定向到文件可能被日志采集"，建议用 --out
- 规则文件本身可编辑，但禁止从远程 URL 加载规则
- 处理 K8s Secret 时即使键名不敏感也全部遮盖

## 11. 测试与验收

### 11.1 必须覆盖的用例

| 用例 | 预期 |
| --- | --- |
| .env 含 DB_PASSWORD=sk_live_xxx | 值被遮盖，键名保留，diff 正确 |
| YAML 嵌套对象 + 行内注释 | 结构、注释、键序保留 |
| JSON 中键名含 key 但值不是密钥 | 按值规则不命中，不误报（可配置放宽） |
| K8s Secret stringData | 全部字段强制遮盖 |
| 对已脱敏文件再运行一次 | 输出与输入字节一致（幂等） |

### 11.2 验收标准

1. 真实样本脱敏后，用原密钥串全文搜索无残留
1. 脱敏后文件仍可被对应解析器解析
1. 幂等性与 --dry-run 不写文件均有用例

### 11.3 验证方式

- 单元测试：Node 内置 `node --test`，与 FormatHub 的 `test/*.test.js` 同构。
- 真实样本：至少一条基于真实输入（真实 `.env` / plan JSON / 日志等）的端到端用例；禁止只用自造的最小样本。
- 静态检查：`node --check` 全部源文件；新增依赖须 `npm audit` 无高危。
- 无证据不算完成：交付时给出命令 + 退出码 + 输出摘要。

## 12. 交付物清单

- `src/rules.js` — 键名与值特征规则集
- `src/walk.js` — 按格式解析并遍历节点，记录 path/line
- `src/render.js` — 按原格式回写，保留缩进与注释
- `src/diff.js` — unified diff 生成
- `src/cli.js` — scan / apply 子命令
- `test/config-redact.test.js` — 覆盖第 11.1 节全部用例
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
