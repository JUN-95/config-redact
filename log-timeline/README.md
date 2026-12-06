# log-timeline · 多服务日志时间线对齐

> 当前实现：**M0 / M1 / M2 全部完成**（JSON Lines + 纯文本、ISO/epoch、时区归一、md/csv/json、流式逐行读取、trace 过滤与分组 API、`--redact`）。
> 本地只读工具：不联网、不采集、不修改原日志、零新增依赖。
> 规格来源：`PROMPT.md` / `TECH.md`（只读）；真实证据：`Plan/14`；实现方案：`Plan/15`。

## 1. 环境与安装

- Node.js 18+（本机实测 v22.23.4），CommonJS，无 npm 依赖。
- 入口：`node bin/logline.js <file>... [选项]`。

```bash
cd E:/Tools/tool-ideas/log-timeline
node bin/logline.js svc-a.log svc-b.log --format md
```

## 2. 当前范围

### 2.1 输入格式

- **JSON Lines**：每行一个 JSON 对象；时间戳字段依次尝试 `ts` / `timestamp` / `time` / `@timestamp`；service / level / traceId / message 支持常见别名。
- **纯文本**：行首 ISO 8601（`YYYY-MM-DDTHH:MM:SS[.sss][Z|±HH:MM]`，空格分隔无偏移亦可）或 epoch 秒/毫秒；剩余文本提取级别词与显式 trace（`[trace=id]` / `trace=id`）。
- 按首行是否 `{` 自动判定格式；未知扩展名不拒绝（不依赖扩展名判断）。
- 真实样本：20 个 `vmware.log` 的 73642 行 100% 为 ISO 8601 UTC；真实样本**没有** JSON Lines 与 epoch 行，这两类由合成样本验证（`Plan/14`）。

### 2.2 解析纪律

- 无偏移时间戳按 UTC 解析并在 md 顶部标注 `assumed-utc`，不静默当作事实。
- 真实 VMware 日志无稳定 level 列：识别不到就留空，**不臆测**。
- 方括号内容多为 PID：只按显式 `trace=` 模式提取 traceId，不把任意 `[123]` 当 trace。
- 坏行不丢弃：`tsStatus=unknown`，保留 `raw` 与行号，排在时间线末尾并在 md 单列一节。

### 2.3 输出

- `--format md`（默认）：表格 `TIME / SERVICE / LEVEL / TRACE / SOURCE / LINE / MESSAGE`，含 assumed-utc 说明与 unknown 区。
- `--format csv`：RFC4180 转义（逗号、引号、换行），首行为字段名。
- `--format json`：`{ entries, warnings, range, timezone }`，字段与 `TECH.md` §4 一致。
- 每条保留绝对路径 `source` 与 1-based `line`；输出按 UTC epoch 升序，unknown 末尾。

### 2.4 规则集复用与安全

- 默认对 `message` / `raw` 调用 `config-redact` 的 `rulekit.maskText` 遮盖凭据片段（AKIA / `sk-` / `ghp_` / URI 口令 / 长 base64 形态），只遮命中片段、保留上下文。
- `--redact` 是显式开关，语义与默认一致（便于脚本声明意图）。
- `--show-values` 才输出原值，stderr 打印警告；请勿把输出重定向到日志或共享位置。
- 真实日志凭据命中为 0（`Plan/12`）；遮盖能力由合成注入验证，标注"非真实泄露"。

## 3. 命令

```bash
# 多文件按时间归并，输出 markdown
node bin/logline.js svc-a.log svc-b.log --from 2026-12-01T10:00:00Z --to 2026-12-01T11:00:00Z --format md

# trace 过滤 + 指定时区 + CSV
node bin/logline.js api.log worker.log --trace abc123 --timezone +08:00 --format csv

# 机器可读输出（默认已脱敏）
node bin/logline.js deploy.log --format json

# 显式查看原值（有警告）
node bin/logline.js deploy.log --show-values
```

参数：`--from` / `--to`（ISO 时间窗，含端点）、`--trace`（精确匹配 traceId）、`--timezone`（`Z` 或 `±HH:MM`）、`--format`（`md|csv|json`）、`--redact`、`--show-values`。

## 4. 退出码

| 码 | 含义 |
| --- | --- |
| `0` | 成功（含部分坏行放行） |
| `1` | 全部行均无法解析（输出 unknown 诊断清单） |
| `2` | 输入或环境错误（缺参、非法格式/时区、所有文件不可用） |

单文件不存在时拒绝该文件、其余继续，warnings 汇总上报；全部文件不可用才退出 2。警告与错误走 stderr，stdout 只输出结构化结果。

## 5. 分组 API

`src/group.js` 的 `groupByTrace(entries)` 返回 `Map<traceId, Entry[]>`，无 trace 的条目归入 `'(none)'` 组。该 API 供程序调用，不是 CLI 子命令；CLI 侧用 `--trace` 做过滤。

## 6. 失败处置

| 场景 | 档位 |
| --- | --- |
| 单行时间戳无法解析 | 放行 + 标记 `tsStatus=unknown`，保留 raw 与行号 |
| 无偏移时间戳 | 放行 + `assumed-utc`，报告顶部说明假设 |
| 文件不存在/不可读 | 拒绝该文件，其余继续，汇总上报 |
| 全部行无法解析 | 退出 1，输出诊断清单 |

## 7. 验证

```bash
npm run check        # 7 个源文件语法检查
npm test             # node --test，37 条断言全绿（M0 16 + M1 13 + M2 8）
```

真实证据：20 个 `vmware.log` / 73642 行全量合并，100% ISO 解析、全局升序、20 来源、级别未臆测、PID 未误当 trace、源文件未改动。性能：10 万行/3.8MB 约 0.8s。

## 8. 已知限制

- **内存非恒定**：读取器是惰性逐行（分块 Buffer），但全局时间排序与 md/csv/json 输出必须持有结果集；10 万行实测 RSS 约 196MB，超大文件需分批或外部排序。
- 不做跨服务时钟偏移自动校准，不按内容猜测时间格式。
- 正则文本格式需为每种日志手工确认一次解析规则；复杂多行堆栈只按单行处理。
- 长 base64 规则保守过遮（安全优先，宁可多遮），32 位纯十六进制串可能被误遮。
- 不做全文检索、不提供交互式浏览、不联网、不修改原日志。
- 真实样本无 JSON Lines / epoch / 真实凭据：相关能力由合成样本验证，不声称真实证据。
- 工具名 `log-timeline`，命令名 `logline`（沿用 `PROMPT.md` 契约）。

## 9. 路线图

| 阶段 | 范围 | 状态 |
| --- | --- | --- |
| M0 | JSON Lines + ISO + md | 完成 |
| M1 | 纯文本正则 + epoch + 时区 + csv | 完成 |
| M2 | 流式逐行读取 + trace 过滤/分组 + `--redact` + 性能证据 | 完成 |
| M3+ | 插件化、多厂商扩展 | 未做（非目标，需真实需求证据） |
