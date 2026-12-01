# 提示词：环境变量漂移检测器

> 定位：优先做 · 痛点普遍、MVP 小、可直接复用 FormatHub 已有能力
> 用法：把本文件全文复制给 AI 编码代理（Claude Code / Copilot / WorkBuddy 等）作为首条指令。
> 配套技术设计见 `tool-ideas/env-drift/TECH.md`；本文件是可直接执行的任务书，不是概念介绍。

## 1. 角色与目标

你是资深 Node.js 工具链开发者。请按本任务书从零实现一个名为 `env-drift` 的本地小工具。

一句话目标：本地读取 .env、CI 配置、云环境变量三处来源，输出缺失/多余/值不同的差异报告，不上传任何值。

## 2. 背景与痛点

- 新增一个变量，本地和预发都加了，生产漏了 → 部署后运行时 500。
- 同一个变量在 CI、云控制台、.env 里各有一份，没人知道哪份是准的。
- 手动逐个打开三个地方核对，容易漏且无法在 PR 中自动检查。

## 3. 为什么值得自造

Doppler / Infisical 等是付费 SaaS 且要求把密钥托管到云端；本地零上传的三方对比工具几乎没有。

## 4. 任务范围

### 4.1 必须实现（MVP）

1. 读取 .env 与 .env.*，解析 KEY=VALUE，忽略注释与空行
1. 读取 CI 配置中声明的环境变量名（GitHub Actions 的 env / with，不读取 CI 平台密钥值）
1. 通过用户提供的云 CLI 命令读取云端变量名（如 vercel env ls / gcloud run services describe）
1. 三方键名集合对比，分类 missing / extra / value-diff
1. 值默认只输出 SHA-256 前 8 位，不输出明文；键名可完整输出
1. 退出码：0=无漂移，1=有漂移，2=输入错误

### 4.2 明确不做

- 不修改任何远端配置
- 不解密任何值
- 不做密钥轮换
- 不上传文件内容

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
| EnvSource | 单个来源的采集结果 | name, type(env\|ci\|cloud), keys[], values{}, readAt |
| DriftItem | 单个键的漂移结论 | key, presence{env,ci,cloud}, valueHash{}, status(missing\|extra\|value-diff\|ok) |
| DriftReport | 整体报告 | sources[], items[], summary{countByStatus}, generatedAt |

## 7. 接口契约

```text
envdrift scan --local .env --ci .github/workflows/app.yml --cloud "vercel env ls" --format table|json
exit 0 = 三方一致；exit 1 = 存在漂移；exit 2 = 输入或解析错误
envdrift scan --help（列出所有来源参数与格式）
```

## 8. 核心算法

1. 归一化键名：去 BOM、Trim 首尾空白，保留大小写（默认大小写敏感，--ignore-case 可切换）
1. 逐来源采集：文件直接读；CI 走 YAML 解析；云端执行用户命令并解析输出，超时 10s
1. 对全部来源键名取并集并排序，逐键生成 presence 位图
1. 对每个存在的值计算 SHA-256 前 8 位（不保存明文），比较哈希判定 value-diff
1. 按 status 分类渲染；--show-values 时输出明文并打印红色警告到 stderr

## 9. 失败模式与处置

每一条失败必须落到明确档位：拒绝（阻断并报错）、放行 + 标记（产出中显著标注）、汇总上报（统一报告列出）。

| 失败场景 | 处置动作 |
| --- | --- |
| 云 CLI 命令不存在或退出码非 0 | 拒绝该来源，其余来源继续，汇总上报命令与 stderr 摘要 |
| 云 CLI 超时 | 放行+标记该来源 timeout，报告顶部显著提示 |
| .env 文件为空或仅注释 | 放行+标记 empty，视为存在但无键 |
| CI YAML 语法错误 | 拒绝该来源，汇总上报行号 |
| 键名为空或含控制字符 | 拒绝该行，汇总上报行号 |

## 10. 安全边界

- 值默认只输出哈希前缀；明文输出需显式 --show-values 且警告写 stderr
- 所有文件只读打开，不写回；云 CLI 只读命令由用户指定，工具不拼装写操作
- 报告中若出现疑似密钥值（键名含 token/secret/key 且值长度 > 20），无论 --show-values 一律掩码
- 云 CLI 的 stderr 只保留前 500 字符，防止命令回显泄露凭据

## 11. 测试与验收

### 11.1 必须覆盖的用例

| 用例 | 预期 |
| --- | --- |
| 三类来源齐全，含一个 missing、一个 value-diff | status 分类正确，退出码 1 |
| 三方完全一致 | 退出码 0，报告无漂移 |
| 云命令缺失 | 该来源标记 failed，其余来源仍产出报告 |
| 同名不同值但键名含 SECRET | 即使 --show-values 也掩码 |
| 空 .env 与超长值（10k 字符） | 不崩溃，超长值只输出哈希 |

### 11.2 验收标准

1. 用真实 fixture 扫描后，diff 结果与手工核对一致
1. 报告中搜不到任何完整密钥值字符串
1. 三个退出码分支均有测试覆盖

### 11.3 验证方式

- 单元测试：Node 内置 `node --test`，与 FormatHub 的 `test/*.test.js` 同构。
- 真实样本：至少一条基于真实输入（真实 `.env` / plan JSON / 日志等）的端到端用例；禁止只用自造的最小样本。
- 静态检查：`node --check` 全部源文件；新增依赖须 `npm audit` 无高危。
- 无证据不算完成：交付时给出命令 + 退出码 + 输出摘要。

## 12. 交付物清单

- `src/sources/env-file.js` — 读取并解析 .env 系列文件
- `src/sources/ci.js` — 从 CI YAML 中抽取变量名（不取值）
- `src/sources/cloud.js` — 执行用户指定的云 CLI 命令并解析变量名
- `src/compare.js` — 集合并集排序、presence 位图、值哈希比对
- `src/mask.js` — 值哈希与敏感字段识别
- `src/report.js` — table / json 两种输出
- `test/env-drift.test.js` — 覆盖第 11.1 节全部用例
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
