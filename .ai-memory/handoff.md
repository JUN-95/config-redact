# 交接检查点

**更新时间**: 2026-12-01 21:22
**当前目标**: env-drift 项目 Wave 3（`check` 接入 CI，输出 PR 评论 markdown）
**当前阶段**: 交付完成（Wave 3 收口）
**完成度**: 100% · (1/1)×100%

## 已完成项（带验证证据）

- `check` 子命令落地：`src/cli.js` 新增 `CHECK_HELP` / `runCheck` / 共享 `executeRun`（DEC-CLI-2）；`--show-values` 拒绝且退出码 2
- markdown 渲染落地：`src/report.js` 新增 `renderMarkdown` 与 `sanitizeReport` 的 `safeErrors` / `deterministic` 开关（DEC-RPT-3）；只列非 ok 项、转义 `|`、无时间戳、无 `errors[].message`
- 全量验证：`npm run check` 通过；`node --test` **47/47**（既有 33 + 新增 14）
- 真实 CLI：consistent=0 / drift=1 / missing_args=2 / show_values=2；drift markdown 含 7 行表格与来源状态
- 安全：secret 场景 json 搜不到完整 `API_TOKEN`；云命令失败来源 `failed (nonzero-exit)` 且无 stderr 原文回显
- 确定性：markdown/json 两次执行逐字一致；json 无 `generatedAt` / `readAt`
- 规划与文档：`Plan/3. Wave3_check模式_plan.md` 状态已完成并归档实测证据；README 更新至 Wave 3；`git diff --check` 无空白错误

## 相关文件

- `env-drift/src/cli.js`、`env-drift/src/report.js`
- `env-drift/test/check.red.test.js`（14 项，独立于既有 3 个测试文件）
- `env-drift/README.md`、`Plan/3. Wave3_check模式_plan.md`
- `.ai-memory/project_memory.md`（DEC-CLI-2 / DEC-RPT-3）

## 未完成项（下一步）

- 无。`TECH.md` §10 的 M3「来源插件化」仅在确有第 4 类来源需求时启动，当前不提前实现
- 回滚点：基线 `fa55949`；Wave 3 提交 `c6fd855`（含蒸馏后 project_memory.md / handoff.md、Plan/3 plan、check.red.test.js、README、cli.js、report.js，共 7 文件）
- 已蒸馏：`daily.md` 8199 → 2497 字符，原文留 `daily.md.bak`（忽略目录，不入库）

## 阻塞项

- 无。本轮唯一读取受限的是既有 `test/e2e.red.test.js`（安全策略拦截）；未重试、未改动该文件，改用新增独立测试文件覆盖 Wave 3，既有 33 项全量回归通过

## 目标对齐

用户指令「可以，先做 Wave 3」已完成：CI 门禁退出码、PR 评论 markdown、密钥零泄露与确定性输出均已落地并有真实 CLI 证据。
