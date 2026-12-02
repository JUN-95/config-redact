# envdrift — 环境变量漂移检测器

> 项目状态：**Wave 3 + M3 来源插件化完成**。`scan`、CI 门禁 `check` 与插件来源均可用，全量测试 **62/62** 通过。
> 规格来源：`PROMPT.md`（任务书）/ `TECH.md`（技术设计）；M3 状态在 `TECH.md` §10 标记为已实现（用户 2026-12-02 裁决解除前置条件）。

## 一句话目标

本地读取 `.env`、CI 配置、云环境变量三处来源，输出缺失 / 多余 / 值不同的差异报告，**不上传任何值**。

## 为什么自造

Doppler / Infisical 等方案是付费 SaaS，且要求把密钥托管到云端。本工具本地运行、零账号、零上传，只做对比与报告。

## 使用方式

```bash
node bin/envdrift.js --help
node bin/envdrift.js --version
node bin/envdrift.js scan --help

node bin/envdrift.js scan \
  --local .env \
  --ci .github/workflows/app.yml \
  --cloud "<只读云CLI命令>" \
  --format json            # 或 table（默认）

# CI 门禁：默认输出 PR 评论 markdown
node bin/envdrift.js check \
  --local .env \
  --ci .github/workflows/app.yml \
  --cloud "<只读云CLI命令>" \
  --format markdown        # 或 json / table

# 追加插件来源（M3，可重复；当前内置 json）
node bin/envdrift.js scan \
  --local .env --ci .github/workflows/app.yml --cloud "<只读云CLI命令>" \
  --source json=config.json --format json

npm test                   # 62/62
npm run check              # 全文件语法检查
```

| 退出码 | 含义 |
| --- | --- |
| 0 | 三方一致，无漂移 |
| 1 | 存在漂移，或某个来源采集失败/超时 |
| 2 | 输入或环境错误（缺参数、文件不存在、YAML 错误、未知来源类型） |

`check` 的退出码 1 还包含来源采集失败或超时，可直接用作 CI 步骤的失败条件。

## CI 门禁：`check`

- 默认输出可直接贴进 PR 的 markdown：结论、分类统计、非 `ok` 项表格、来源状态、生成标记。
- 无漂移输出 `✅ 未发现环境变量漂移。`；有漂移输出 `❌ 发现 N 项漂移。` 并列出明细。
- `check` 拒绝 `--show-values`；markdown/json 均不含时间戳与错误原文，重复执行逐字一致。
- 云命令失败时来源标为 `failed`（或 `timeout`），退出码 1，报告不回显 stderr 原文。

```markdown
## envdrift 环境变量漂移检查

❌ 发现 7 项漂移。

统计：extra=4  missing=1  ok=2  value-diff=2

| 状态 | 变量 | env | ci | cloud | 哈希 |
| --- | --- | --- | --- | --- | --- |
| value-diff | DATABASE_URL | Y | - | Y | a023d581 |
```

## status 判定（以 cloud 为基准）

| 情形 | status |
| --- | --- |
| cloud 无该键（env/ci 有） | `extra` |
| cloud 有，且 env 值哈希不同 | `value-diff` |
| cloud 有，但 env / ci 都没有 | `missing` |
| 其余（含 cloud+ci 且无值冲突） | `ok` |

CI 只提供键名不提供值，因此 `with` / `env` 声明的变量名可以被追踪，但无法比对值。插件来源只扩展 presence 位图与键名并集，**不改变 status 基准判定**；插件值不参与 value-diff。

## 来源插件化（M3）

- 扩展点唯一：新增来源只需在 `src/sources/registry.js` 注册一处（`registerSource(type, { read })`），不改 `compare.js` / `cli.js` 分支。
- 范围：**仅内置可插拔**——不加载外部代码，零新增安全面；禁止重复注册静默覆盖。
- CLI 用 `--source <type>=<input>` 追加来源，可重复；未知类型退出码 2 并列出可用类型。
- 当前内置来源：`env`、`ci`、`cloud`、`json`。
- `json` 来源：读扁平 JSON 对象（PaaS 常见 env 导出格式），嵌套值记入 errors 并跳过；文件不存在抛错，非法 JSON 显式报错。
- 默认三方扫描的输出（表头、presence 三键）逐字不变；仅当存在插件来源时，table / markdown 动态追加列。

新增来源示例（在 registry.js 加一处）：
```js
registerSource('vault', { type: 'vault', read: (input, options) => readVault(input, options) });
// CLI: --source vault=<input>
```

## 已完成（Wave 1 + Wave 2 + Wave 3 + M3）

1. `.env` 解析：注释/空行/BOM/trim、空值保留、非法键行号汇总、10k 值不截断
2. CI 变量名抽取：零依赖缩进解析 `env` / `with`，方括号语法闸门，不读取密钥值
3. 云 CLI 采集：shell 执行、KEY=VALUE 解析、超时标记、命令缺失汇总、stderr 单行截断 500 字
4. 哈希与掩码：SHA-256 前 8 位、敏感键 + 长值判定、强制掩码
5. 三方比对：并集排序、presence 位图、cloud 基准 status、`--ignore-case`
6. 报告渲染：table / json；`sources` 剥离 `values`，结构上杜绝明文外泄
7. `cli.scan`：参数校验、三来源采集、来源 status 标注、stdout/stderr 分流、退出码 0/1/2
8. Wave 3：`cli.check` CI 门禁、PR 评论 markdown、错误原文剥离与确定性输出
9. M3：来源注册表（registry）、第 4 类 json 来源、`--source` 参数、动态 presence/渲染列（62/62 测试）

## 核心功能范围（MVP）

- 三类来源采集与键名并集比对
- 分类 `missing` / `extra` / `value-diff` / `ok`
- 默认只输出键名与 SHA-256 前 8 位；`--show-values` 时仍强制掩码敏感键
- 退出码语义固定为 0 / 1 / 2

## 明确不做

- 不修改任何远端配置
- 不解密任何值
- 不做密钥轮换
- 不上传文件内容

## 目录结构

```text
env-drift/
├── bin/envdrift.js             CLI 入口
├── src/
│   ├── cli.js                  参数分派 + scan / check 实现
│   ├── sources/
│   │   ├── registry.js         来源注册表（M3 唯一扩展点）
│   │   ├── env-file.js         .env 解析
│   │   ├── ci.js               CI 变量名抽取
│   │   ├── cloud.js            云 CLI 采集
│   │   └── json.js             JSON 扁平 env 来源（M3 验证样本）
│   ├── compare.js              多来源比对（cloud 基准，动态 presence）
│   ├── mask.js                 哈希与敏感字段
│   └── report.js               table / json / markdown 渲染 + 来源脱敏
├── test/
│   ├── env-drift.test.js       骨架契约（7 项）
│   ├── modules.red.test.js     模块层（18 项）
│   ├── e2e.red.test.js         端到端（7 项）
│   ├── check.red.test.js       CI 门禁（14 项）
│   ├── plugins.red.test.js     插件化（16 项）
│   └── fixtures/               .env / workflow.yml / 云 CLI / JSON 样本
├── PROMPT.md                   规格（未改动）
├── TECH.md                     规格（M3 状态更新为已实现）
└── package.json
```

## 安全边界

- 值默认只输出哈希前缀；`--show-values` 的警告写 stderr，敏感键仍掩码
- 所有文件只读打开；云 CLI 只读命令由用户指定，工具不拼装写操作
- 键名含 token / secret / key 且值长度 > 20 时，即使 `--show-values` 也掩码
- 云 CLI 的 stderr 只保留前 500 字符，报告中的 `sources.values` 被剥离

## 已知限制

- CI 平台托管的密钥值无法读取，只能比对变量名是否存在
- 云 CLI 输出格式因厂商 / 版本而异，需用户指定命令并可能调整解析规则
- 不做跨环境语义等价判断

## 下一步

无强制待办。M3 已完成，`TECH.md` §10 全部阶段落地。若未来需要第 5 类来源，按「来源插件化」章节在 registry.js 注册一处即可。
