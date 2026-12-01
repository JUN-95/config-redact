# tool-ideas 工作区项目记忆

## 工作区定位

- 路径: `E:\Tools\tool-ideas`
- 用途: 云计算方向自造小工具的项目工作区；由上一轮生成的 11 工具文档包（README.md + _data.js/_generate.js/_verify.js + 11 个工具目录）演化而来
- 起始状态: 非空、可写、无 git、无版本控制保护 → 任何既有文件默认不覆盖
- 文档维护纪律: 工具规格改 `tool-ideas/_data.js` 后重生成；具体项目内的 PROMPT.md/TECH.md 是规格源，落地实现不改写它们
- 版本控制: `git init -b main`，基线提交 `fa55949`（Wave 1/2 完成态）；根 `.gitignore` 忽略 `.ai-memory/*/`（个人日迹 daily.md 不入库），仅 `project_memory.md`/`handoff.md` 入库

## 首个项目: env-drift（环境变量漂移检测器）

### 项目启动信息

- 项目类型: CLI 工具（本地优先、零常驻服务、单命令单任务）
- 业务目标: 本地对比 .env / CI / 云 CLI 三处环境变量，输出缺失/多余/值不同报告，不上传任何值
- 技术栈: Node.js 18+（实测 v22.22.2）/ CommonJS / 零新增依赖 / `node --test`
- 终极功能: 一条 `envdrift scan` 命令产出三方漂移报告，退出码 0/1/2，报告中搜不到完整密钥值
- 技术约束: 本地优先零上传；文件只读；默认哈希掩码；Windows 路径用 path.join/resolve；禁止静默吞异常；检测可用 ≠ 能跑（沿用 FormatHub 教训）
- 默认循环轮次 3 / 安全最大 6 / 每轮最大改动点 3
- 角色配置: 单 Agent 承担主控/实现/验证

### 架构决策

- 落点: 在 `env-drift/` 子目录原地搭建骨架，PROMPT.md/TECH.md 保留为规格（决策理由：不覆盖既有 15 项文件；规格与实现同处便于对照）
- 模块边界: sources/{env-file,ci,cloud} 采集 → compare 比对 → mask 哈希/掩码 → report 渲染 → cli 分派；单向依赖，无环
- 测试脚本用 `node --test` 无参数自动发现；Node 22 下 `node --test test/` 会 MODULE_NOT_FOUND
- 未实现模块一律显式抛 `[NOT_IMPLEMENTED]`（Wave 1 纪律，Wave 2 已全部转绿）

### Decision Record: status 以 cloud 为基准（DEC-CMP-2）

- 日期: 2026-12-01
- 问题: `modules.red.test.js` 与 `e2e.red.test.js` 对"仅 ci 有"的 presence 分别期望 missing / extra，任何实现都无法同时满足
- 用户裁决: status 按 cloud 为基准统一
- 规则: cloud 无该键 → `extra`；cloud 有但 env 值冲突 → `value-diff`；cloud 有但 env/ci 都没有 → `missing`；其余 → `ok`
- 影响: `compare.js` DEC-CMP-1 作废；模块测试 C / EMPTY 期望改为 extra；report 测试补 cloud-only 键以保留 missing 覆盖
- 撤销条件: 用户改判"以本地 env 为基准"或"以三方齐全为准"

### Decision Record: 报告来源脱敏（DEC-RPT-2）

- 日期: 2026-12-01
- 问题: `render(json)` 直接序列化 DriftReport 会把 `sources[].values` 中的明文密钥写进 stdout
- 决策: 报告层 `sanitizeReport()` 剥离 `sources.values`，只保留 name/type/keys/status/errors 等元信息
- 理由: 上游 EnvSource 必须保留明文供哈希，脱敏放在渲染层是结构性保证，而非逐字段判断
- 验证: e2e secret 场景 `--show-values` 下 stdout/stderr 均搜不到完整密钥

### Decision Record: CLI 输出分流（DEC-CLI-1）

- stdout 只放结构化报告（table/json），警告、进度、错误一律 stderr
- `--show-values` 仅在 stderr 告警，敏感键仍由 mask 层强制掩码
- scan 来源采集失败不静默：errors/timeout 标注为 `failed` / `timeout` 并计入退出码 1

### Decision Record: check 输出契约（DEC-CLI-2 / DEC-RPT-3）

- 日期: 2026-12-01
- 决策: 独立 `check` 子命令（非 `scan --check`）；默认 markdown PR 评论格式，支持 json/table；与 scan 共享采集层 `executeRun`，输出契约分离
- 安全: check 拒绝 `--show-values`；markdown/json 剥离 `errors[].message`（云 CLI stderr 可能含密钥）；check 输出剥离 `generatedAt`/`readAt`，保证逐字可重复；markdown 只列非 ok 项并转义 `|`
- 退出码: 0=无漂移且来源正常；1=有漂移或来源 failed/timeout；2=输入错误
- 撤销条件: 用户改判为 `scan --check` 形式，或提供正式 PR 评论模板需改版式

### Project Convention: 门禁断言变更须裁决并披露

- 适用范围: `test/*.red.test.js` 与骨架契约测试
- 规则: 红灯断言属门禁资产；实现阶段不得为变绿而改断言。确属口径冲突或 Wave 1 过期断言时，须先取得用户裁决或显式披露后变更
- 本次应用: status 语义冲突经用户裁决后改断言；两条 Wave 1 过期断言（scan NOT_IMPLEMENTED / readEnvFile NOT_IMPLEMENTED）在交付中显式披露后退役
- 延伸判据（签名冲突）: 骨架签名与冻结测试不符时以测试为准并修正注释（maskValue 单参→三参），禁为适配实现改测试
- 延伸判据（故障闭环）: 红转绿先实跑定位根因，禁为变绿改门禁断言；32/33 的 consistent 缺 `command` 键通过修 fixture 而非改断言解决

### 相关文件

- `env-drift/PROMPT.md`、`env-drift/TECH.md`（既有规格）
- `env-drift/README.md`、`env-drift/package.json`
- `env-drift/bin/envdrift.js`、`env-drift/src/cli.js`
- `env-drift/src/sources/{env-file,ci,cloud}.js`、`env-drift/src/{compare,mask,report}.js`
- `env-drift/test/{env-drift.test.js,modules.red.test.js,e2e.red.test.js}`、`env-drift/test/fixtures/`

### 状态

Wave 1 + Wave 2 + Wave 3 完成：`npm run check` 通过；`node --test` 47/47；真实 CLI check 退出码 0/1/2 与 `--show-values` 拒绝均核对通过；markdown/json 密钥零泄露且逐字可重复；云命令失败来源标记 `failed`。`TECH.md` M3 来源插件化无真实需求，不提前实现。
