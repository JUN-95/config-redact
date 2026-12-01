# 提示词：开发环境指纹工具

> 定位：优先做 · 痛点普遍、MVP 小、可直接复用 FormatHub 已有能力
> 用法：把本文件全文复制给 AI 编码代理（Claude Code / Copilot / WorkBuddy 等）作为首条指令。
> 配套技术设计见 `tool-ideas/env-fingerprint/TECH.md`；本文件是可直接执行的任务书，不是概念介绍。

## 1. 角色与目标

你是资深 Node.js 工具链开发者。请按本任务书从零实现一个名为 `env-fingerprint` 的本地小工具。

一句话目标：采集本机工具版本与关键配置快照，产出可 diff 的 JSON，两台机器一键定位"我机器上能跑"的差异。

## 2. 背景与痛点

- "我机器上能跑"的根因常是 Node 版本、PATH 顺序、某个 CLI 装没装。
- 新人配环境要花半天到两天，问题分散在多个小任务里，不出现在任何看板上。
- 出问题时凭记忆说"我这边是 20"，无法给出可对照的证据。

## 3. 为什么值得自造

商业团队有内部脚本，开源方案多绑定 CI 或容器；本地两机快照对比的轻量工具少。

## 4. 任务范围

### 4.1 必须实现（MVP）

1. 工具注册表：node / npm / docker / terraform / aws / gcloud / kubectl / git 等
1. 逐工具执行 version 探测（超时 3s），记录版本字符串与解析到的可执行文件路径
1. 采集 OS / arch / Node 版本 / PATH 顺序（去重、规范化）
1. 输出 fp.json 快照；diff 两个快照输出表格（新增/缺失/版本不同/PATH 顺序不同）
1. 主机名可选匿名化（--anonymous）

### 4.2 明确不做

- 不采集环境变量的值
- 不自动修复差异
- 不上传快照
- 不做版本合规策略判定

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
| ToolEntry | 单个工具采集结果 | name, version, path, status(ok\|missing\|timeout\|error) |
| Fingerprint | 快照 | host, os, arch, node, tools[], path[], capturedAt |
| DiffResult | 单字段差异 | key, a, b, status(same\|added\|removed\|changed) |

## 7. 接口契约

```text
envfp capture --out fp.json [--anonymous]
envfp diff base.json current.json --format table|json
exit 0 = 无差异；exit 1 = 有差异；exit 2 = 快照文件损坏
```

## 8. 核心算法

1. 读工具注册表，逐项用 execFile 执行版本命令，超时 3s 即标记 timeout
1. PATH 按分号/冒号拆分，去空项、去重、展开 ~，保持原始顺序
1. 版本字符串只做轻量语义化归一（去 v 前缀、切分 numerically），不做完整 semver 比较
1. diff 时工具按 name 对齐，PATH 按有序序列比较并指出首个位置差异
1. 渲染时把 missing / version-changed 排在前面

## 9. 失败模式与处置

每一条失败必须落到明确档位：拒绝（阻断并报错）、放行 + 标记（产出中显著标注）、汇总上报（统一报告列出）。

| 失败场景 | 处置动作 |
| --- | --- |
| 工具未安装 | 放行+标记 missing（这是正常采集结果，不是错误） |
| 版本命令超时 | 放行+标记 timeout |
| 快照 JSON 损坏或字段缺失 | 拒绝该文件，汇总上报路径与解析错误 |
| 无写权限 | 拒绝写回，提示 --out 换路径 |

## 10. 安全边界

- 不记录环境变量值，只记录变量名可配置的白名单（默认空）
- --anonymous 时 host 替换为固定字符串，路径中的用户名脱敏
- 快照文件属用户本地产物，工具不上传、不回传遥测

## 11. 测试与验收

### 11.1 必须覆盖的用例

| 用例 | 预期 |
| --- | --- |
| 固定 PATH fixture，含重复项与空项 | 规范化后顺序与去重结果正确 |
| 某工具缺失、某工具超时 | status 分别为 missing / timeout，不中断采集 |
| 两快照版本不同 + PATH 顺序不同 | diff 两项均输出，排序正确 |
| 非法 JSON 快照 | exit 2，错误信息含文件路径 |
| --anonymous | 输出中不含真实主机名与用户名 |

### 11.2 验收标准

1. 在两台真实机器上采集并 diff，能定位到已知的一处版本差异
1. 快照中搜不到任何环境变量值
1. 探测总耗时有上限（工具数 × 3s，可并行）

### 11.3 验证方式

- 单元测试：Node 内置 `node --test`，与 FormatHub 的 `test/*.test.js` 同构。
- 真实样本：至少一条基于真实输入（真实 `.env` / plan JSON / 日志等）的端到端用例；禁止只用自造的最小样本。
- 静态检查：`node --check` 全部源文件；新增依赖须 `npm audit` 无高危。
- 无证据不算完成：交付时给出命令 + 退出码 + 输出摘要。

## 12. 交付物清单

- `src/registry.js` — 工具注册表与探测命令定义
- `src/collect.js` — 并行探测工具版本与路径（带超时）
- `src/normalize.js` — 版本字符串与 PATH 规范化
- `src/diff.js` — 两快照逐字段对比
- `src/cli.js` — capture / diff 两个子命令
- `test/env-fingerprint.test.js` — 覆盖第 11.1 节全部用例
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
