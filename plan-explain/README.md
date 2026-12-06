# plan-explain：Terraform plan 人话翻译器

把 `terraform show -json` 的输出转成人类可读的风险摘要：一眼看出会不会删生产库、有没有开放 `0.0.0.0/0`、有没有 IAM 通配符。

- 零依赖、零常驻服务、单条命令完成一个任务（Node.js 18+ / CommonJS）。
- 全程只读：不执行 `apply`、不联网、不计算成本、不修改 plan 文件。
- 默认不输出资源属性值；敏感字段只标键名。

## 安装与命令

```bash
cd plan-explain
npm test           # node --test
npm run check      # 全部源文件语法检查

# 直接读 terraform show -json 的 JSON 输出
node bin/planx.js plan.json --format md
node bin/planx.js plan.json --format json

# 从标准输入读（不依赖 terraform）
terraform show -json tfplan | node bin/planx.js --stdin --format md

# 直接读二进制 plan 文件（需 terraform 在 PATH，或设 PLANX_TERRAFORM）
node bin/planx.js tfplan --format md
```

`--format` 省略时默认 `md`；仅支持 `md|json`。

## 输出与退出码

| 码 | 含义 |
| --- | --- |
| `0` | 无高危（含无变更 plan） |
| `1` | 有高危命中（只读结果，非错误） |
| `2` | 输入或环境错误（JSON 损坏、缺字段、terraform 缺失、参数非法） |

stdout 只输出结构化结果（md/json）；错误与警告一律走 stderr。

## 风险规则（M1）

| 规则 | 命中条件 | 等级 |
| --- | --- | --- |
| `R-DB-DELETE` | 数据库/存储类资源的 actions 含 `delete`（含 `delete+create` 的 replace） | high |
| `R-CIDR-OPEN` | 安全组 **ingress** 的 `cidr_blocks`/`ipv6_cidr_blocks` 含 `0.0.0.0/0` 或 `::/0` | high |
| `R-IAM-WILDCARD` | IAM 策略 `Action` 或 `Resource` 为 `*` 或 `:*` 结尾（支持内联 JSON 字符串） | high |

反例（不会误报）：egress 的 `0.0.0.0/0`、普通 tag 值为 `0.0.0.0/0` 字符串、数据库 `update` tag。

变更分类：`create` / `update` / `delete` / `replace`（`delete+create`）/ `noop`（`no-op`）；未知组合标 `unknown`，不臆测。

## 数据约定

真实 terraform 1.13.3（`format_version=1.2`）把 `actions`/`before`/`after` 放在 `resource_changes[].change` 子对象内。工具在读取层映射到内部扁平 `Change`，输出字段固定为：

- `counts`：`create/update/delete/replace/noop/total`
- `risks`：`level/reason/address/rule`
- `changes`：`address/type/name/actions/mode/providerName/afterUnknownKeys/afterSensitiveKeys`
- `source`：绝对路径（或 `(stdin)`）
- `warnings`：如 `version-unknown`

`before`/`after` 是非枚举内部属性，只参与规则判定，不会进入 JSON 输出；`after_unknown`/`after_sensitive` 只输出键名不输出值。

## 失败处置

| 场景 | 档位 |
| --- | --- |
| JSON 损坏 / 缺 `resource_changes` / `--stdin` 空输入 | 拒绝，退出 2，stderr 汇总缺失字段 |
| terraform 缺失（二进制 plan 模式） | 拒绝，退出 2，提示安装或设 `PLANX_TERRAFORM`；`--stdin` / `.json` 不受影响 |
| `terraform_version` 缺失 | 放行+标记 `version-unknown` |

## 验证状态

- `node --test`：**30 tests / 30 pass / 0 fail**（M0 11 + M1 19）。
- `npm run check`：退出 0。
- 真实端到端：terraform v1.13.3 内置 `terraform_data` 生成的真实 plan.json → md/json 退出 0、按真实 `change.actions` 解析、零原值、绝对路径、幂等、源文件未改。
- 二进制 plan 模式：CLI 真实调用 `terraform show -json` 成功；清空 PATH 后正确拒绝且 stdout 为空。
- 合成注入：在真实 plan 宿主上注入 delete RDS / `0.0.0.0/0` ingress / IAM `*`，退出 1 且规则命中、零原值；egress 反例不误报。

## 已知限制

- 只理解 terraform `show -json` 的稳定字段，不保证覆盖所有 provider 私有字段。
- 风险规则是启发式，不能替代完整策略引擎；不判断资源是否真在生产环境。
- 不比较 plan 与远端实际状态（不做 drift 检测）。
- 不计算成本（由 `cost-diff` 负责）。
- 本机没有真实业务 plan / provider / 高危 IaC 样本：高危规则用**合成注入**在真实 plan 结构上验证，未宣称在真实业务变更上验证。
- 二进制 plan 模式依赖本机 terraform（不在 PATH 时设 `PLANX_TERRAFORM`），不自动下载、不联网。

详细证据见 `../Plan/16. plan-explain_真实使用证据.md`，方案与自审见 `../Plan/17. plan-explain_方案.md`。
