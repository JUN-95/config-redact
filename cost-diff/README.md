# cost-diff：PR 云成本快评

把 `terraform show -json` 的 `resource_changes` 用本地价格表折算成月成本增量，输出可直接贴 PR 的 Markdown；也可用 `--with-risk` 复用 plan-explain，一次输入同时产出风险摘要与成本快评。

- 零依赖、零常驻服务、单条命令完成一个任务（Node.js 18+ / CommonJS）。
- 全程只读：不执行 `apply`、不联网、不调用云 API、不修改 plan 文件。
- 报告只含资源地址/类型/动作/估算金额/假设，不输出 before/after 原值或敏感字段。
- **默认价格表是合成示例价，不是云厂商实时价格；结果是估算，非账单。**

## 安装与命令

```bash
cd cost-diff
npm test           # node --test，28/28
npm run check      # 全部源文件语法检查

# 直接读 terraform show -json 的 JSON 输出（默认读内置示例价格表）
node bin/costx.js plan.json --region ap-east-1 --format md

# 指定价格表与输出格式
node bin/costx.js plan.json --prices ./prices/default.json --region us-east-1 --format json

# 一次输入，成本 + 风险两份报告
node bin/costx.js plan.json --region ap-east-1 --with-risk --format md

# 从标准输入读 plan JSON（不依赖 terraform）
terraform show -json tfplan | node bin/costx.js --stdin --region ap-east-1 --format md

# 直接读二进制 plan 文件（需 terraform；不在 PATH 时传 --terraform 或设 PLANX_TERRAFORM）
node bin/costx.js tfplan --region ap-east-1 --terraform /path/to/terraform

# 校验自定义价格表
node bin/costx.js prices --validate ./prices/default.json
```

`--format` 省略时默认 `md`；仅支持 `md|json`。`--prices` 省略时使用内置 `prices/default.json`；显式指定但文件缺失/非法会拒绝运行。

## 输出与退出码

| 码 | 含义 |
| --- | --- |
| `0` | 估算完成（未定价资源也属完成，会显著标注） |
| `1` | 价格表缺失/非法，或 `--region` 不在价格表中 |
| `2` | plan 输入错误（JSON 损坏、缺 `resource_changes`、参数非法、terraform 缺失） |

`--with-risk` 只追加风险摘要，**不改变退出码语义**；如需按风险门禁请使用 `plan-explain` 的 `planx` 命令（高危返回 1）。stdout 只输出结构化结果，错误与警告一律走 stderr。

## 价格表

`prices/default.json` 是可编辑数组，每条 `PriceItem`：

```json
{
  "type": "aws_instance",
  "region": "ap-east-1",
  "sku": "t3.micro",
  "unit": "hour",
  "price": 0.0104,
  "note": "合成示例价，非真实云价格"
}
```

- 必填：`type`、`region`、`unit`（`hour|gb|request`）、`price`（≥0）、`note`。
- 可选扩展：`sku`（默认 `*` 通配，用于区分实例规格）、`defaultQuantity`（用量字段缺失时的保守默认值）。
- 重复 `(type, region, sku)` 会在 `prices --validate` 中报错。
- 示例单价（如 `0.0104 USD/小时`）来自实验手册，仅用于演示算法；**不得用于财务对账**，请按自己的采购价/折扣维护。

## 估算规则

| 动作 | 计算 |
| --- | --- |
| `create` | `price × quantity`，记正增量 |
| `delete` | `price × quantity`，记负增量 |
| `update` | `after 月成本 − before 月成本` |
| `replace`（delete+create） | 按新建 after 估算，旧资源不单独抵扣；说明中写明 |
| `no-op` / `noop` | 过滤，不进报告 |

用量来源：`hour` 固定按 730 小时/月；`gb` 取 `size_gb` / `bucket_size_gb` / `size`；`request` 取 `requests_per_month`。字段缺失且价格表有 `defaultQuantity` 时，按默认值估算并标 `estimated`；无默认值则标 `unpriced`，不计入合计。未定价资源不会静默按 0 处理。

报告数据契约：

- `Estimate`：`address, action, delta, monthly, priced, estimated, note`（`delta` 为带符号用量差，`monthly` 为带符号 USD）。
- `CostReport`：`region, items[], totalMonthly, unpriced[], assumptions[], warnings[], source`。
- 组合模式（`--with-risk --format json`）： `{ cost: CostReport, risk: PlanSummary }`。

## 与 plan-explain 共用输入

cost-diff 直接复用 `plan-explain/src/{plan,classify,risk,report}.js`，不复制解析逻辑、不修改其契约：

- `.json` 文件直接读取；二进制 plan 只调用 `terraform show -json`。
- 真实 terraform 1.13.3 的 `resource_changes[].change.actions` 嵌套结构由 plan-explain 读取层归一化，cost-diff 不按扁平字段误读。
- `before`/`after` 是非枚举内部属性，只参与估算与规则判定，不进任何输出。
- 同一个 plan 传给 `planx` 仍按原退出码工作（高危 1）；cost-diff 的 `--with-risk` 只做展示合并。

## 失败处置

| 场景 | 档位 |
| --- | --- |
| 价格表缺失/JSON 非法/字段缺失/重复键 | 拒绝，退出 1，提示 `prices --validate` |
| region 不存在 | 拒绝，退出 1，列出可用 region |
| plan 损坏/缺字段/`--stdin` 空输入/terraform 缺失 | 拒绝，退出 2 |
| 资源未定价或缺少可用用量 | 放行+标记 `unpriced`，不计入合计 |
| 用量字段缺失但有保守默认值 | 放行+标记 `estimated`，假设写入报告 |

## 验证状态

- `npm test`：**33 tests / 33 pass / 0 fail**（M0 11 + M1 12 + M2 5 + 缺陷回归 5）。
- `npm run check`：退出 0。
- 真实端到端：terraform v1.13.3 内置 `terraform_data` 生成真实 plan.json → costx md/json 退出 0、未定价资源正确进 `unpriced`、合计 0、源文件未改；二进制 plan 模式真实调用 `terraform show -json` 成功。
- 合成注入端到端：在真实 plan 宿主上注入 EC2 create / RDS delete / Security Group 开放 `0.0.0.0/0`，退出 0、手算合计 `-4.234 USD`、两条风险规则命中、零敏感值泄露、重复执行输出一致。
- 拒绝档位：非法价格表退出 1 且 stderr 提示 `prices --validate`；不存在 region 退出 1 并列出可用 region；stdout 均为空。
- 缺陷回归：`resource_changes` 含 null 时 `run()` 返回 2（不再抛 TypeError）；Markdown 的 unpriced 清单与来源路径竖线转义；极小负增量不再显示 `-0.00`（新增 5 条断言）。
- 测试用例与覆盖矩阵见 `TEST-CASES.md`（33 条单测 + 端到端用例 + 未覆盖边界）。
- 证据见 `../Plan/20. cost-diff_真实使用证据.md` 与 `../Plan/21. cost-diff_方案.md`。

## 已知限制

- 默认价格表是合成示例价，不保证与云厂商实时价格、折扣、预留实例、免费额度一致。
- 只覆盖 `aws_instance` / `aws_db_instance` / `aws_s3_bucket` / `aws_lambda_function` / `aws_ebs_volume` 五类用量规则；其他类型若有价格项，仅能从 `quantity` 字段取用量，通常标 `unpriced`。
- `replace` 按新建资源估算，不抵扣旧资源剩余价值。
- S3 bucket 的真实账单依赖实际存储量，plan 中通常没有该字段；默认按 0 GB 保守估算并标 `estimated`，可能低估。
- 估算结果不能用于财务对账；本机没有真实业务 plan、云价格表或账单样本，算法中的云资源场景用合成注入验证并已明确标注。
- 不做价格表版本管理（TECH M3 无真实需求证据，未实现）。

源码：`src/price.js`（价格表）、`src/estimate.js`（用量与月化）、`src/report.js`（md/json）、`src/cli.js`（命令与退出码）、`bin/costx.js`（入口）、`prices/default.json`（示例价）。
