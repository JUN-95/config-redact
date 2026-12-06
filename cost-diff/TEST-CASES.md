# cost-diff 测试与用例清单

> 适用范围：cost-diff M0/M1/M2（2026-12-06 交付，含当日第二轮缺陷排查与回归）。
> 证据口径：28 条单测为可复现的自动化断言；端到端用例中「真实」部分仅指 terraform CLI 与真实 plan JSON 结构，云资源/价格场景均为合成注入并已标注，详见 `../Plan/20. cost-diff_真实使用证据.md`。
> 本文只整理测试与用例，不重复命令手册；命令参数见 `README.md`。

## 1. 测试结构

| 文件 | 数量 | 覆盖阶段 | 说明 |
| --- | --- | --- | --- |
| `test/cost-diff.m0.red.test.js` | 11 | M0 | 价格表、动作分类、小时资源、md/json 契约、`prices --validate` |
| `test/cost-diff.m1.red.test.js` | 12 | M1 | 存储/请求用量、delete/update/replace、estimated/unpriced、失败档位、幂等 |
| `test/cost-diff.m2.red.test.js` | 5 | M2 | `--with-risk` 双报告、stdin 共用输入、plan-explain 契约回归、组合幂等 |
| `test/cost-diff.regression.test.js` | 5 | 缺陷回归 | null 变更项拒绝、Markdown 竖线转义、极小负增量显示 |
| `helper.js` | — | 夹具 | `makeChange` / `makePlan` / `withTempPlan` / `withTempJson` / `captureIo` |

运行方式：

```bash
npm --prefix cost-diff test -- --test-reporter=tap   # 33 tests / 33 pass / 0 fail
npm --prefix cost-diff run check                     # 退出 0
npm --prefix plan-explain test -- --test-reporter=tap # 回归：30/30
```

夹具的防泄露设计：`makeChange()` 用 `Object.defineProperty` 把 `before`/`after` 设为**不可枚举**属性。若实现直接序列化原始变更对象，M0-10 / M1-12 / M2-01 等断言会失败，因此「报告不含配置原值」是被测试强制保证的，而非约定。

## 2. M0 单元测试（11 条）

| ID | 用例 | 关键输入 | 预期结果 |
| --- | --- | --- | --- |
| M0-01 | 默认价格表合法且列出两个 region | `prices/default.json` | `validatePrices().ok=true`；`listRegions()` 含 `ap-east-1`、`us-east-1` |
| M0-02 | 价格项缺少 `price` 被拒绝 | 缺 `price` 的价格项 | `ok=false`，错误信息含 `price` |
| M0-03 | 显式指定的价格文件不存在 | `does-not-exist.json` | `loadPrices()` 抛出，错误含「不存在」或 `ENOENT` |
| M0-04 | 精确 sku 与通配 sku 匹配 | `aws_instance/t3.micro`、`aws_s3_bucket/any`、`m5.large` | 精确命中 `0.0104`；通配命中 `unit=gb`；`m5.large` 返回 `null` |
| M0-05 | 动作分类 | `['create']`、`['delete']`、`['no-op']` | 分别得到 `create` / `delete` / `noop` |
| M0-06 | 新建小时实例月增量 | `aws_instance.web` create，`t3.micro`，`after` 含 `password` | `priced=true`；`monthly=0.0104×730`；合计 `7.59`；`unpriced=[]` |
| M0-07 | no-op 被过滤 | `aws_instance.idle` `['no-op']` | `items=[]`，合计 `0` |
| M0-08 | 未知资源类型进 unpriced | `aws_foo_bar.mystery` create | `unpriced=['aws_foo_bar.mystery']`，合计 `0`，无 `priced` 项 |
| M0-09 | Markdown 报告 | M0-06 的输入 | 含「估算，非账单」、资源地址、`7.59`、「假设」 |
| M0-10 | JSON 契约与零泄露 | `after` 含 `password: SHOULD_NOT_LEAK` | 字段 `region/items/totalMonthly/unpriced/assumptions` 齐备；文本不含敏感值及 `"before"`/`"after"` |
| M0-11 | `prices --validate` 合法表 | `DEFAULT_PRICES_PATH` | 退出 `0`；JSON `ok=true`、`items=12`（默认表 12 条） |

## 3. M1 单元测试（12 条）

| ID | 用例 | 关键输入 | 预期结果 |
| --- | --- | --- | --- |
| M1-01 | 删除 S3 桶产生负增量 | `aws_s3_bucket.old` delete，`size_gb=100` | `action=delete`；`monthly=-100×0.023=-2.3`；合计 `-2.30` |
| M1-02 | 更新实例规格按单价差 | `t3.micro → t3.small` | `monthly=(0.0208−0.0104)×730=7.592`；合计 `7.59` |
| M1-03 | 更新存储容量按 GB 差 | `size_gb 100 → 200` | `monthly=(200−100)×0.023=2.3` |
| M1-04 | replace 按新建资源估算 | `aws_db_instance.main` `['delete','create']`，`db.t3.micro` | `action=replace`；`monthly=0.0162×730`；`note` 含 `replace` |
| M1-05 | 缺失容量字段标 estimated | S3 create，`after={}` | `priced=true`、`estimated=true`、`monthly=0`；`note` 含 `estimated` 与 `0 GB` |
| M1-06 | 请求类资源按 request 单价 | Lambda create，`requests_per_month=2,000,000` | `monthly=0.4`；`estimated=false` |
| M1-07 | 请求次数缺失用保守默认值 | Lambda create，`after={}` | `estimated=true`；`monthly=1,000,000×0.0000002=0.2` |
| M1-08 | 不存在的 region 拒绝 | `--region eu-west-1` | 退出 `1`；stderr 含 `eu-west-1` 与 `ap-east-1`；stdout 为空 |
| M1-09 | 显式缺失价格表拒绝 | `--prices <不存在>` | 退出 `1`；stderr 提示 `prices --validate` |
| M1-10 | 损坏 plan 拒绝 | 缺 `resource_changes` 的 JSON | 退出 `2`；stderr 含 `resource_changes`；stdout 为空 |
| M1-11 | 幂等 | 同一 plan（含 1 条 unpriced）执行两次 | 两次退出 `0`、stdout 字节一致；`unpriced` 与合计 `7.59` 稳定 |
| M1-12 | JSON 不输出配置细节 | `after` 含 `db_password` | 文本不含 `SHOULD_NOT_LEAK` 或 `db_password` |

## 4. M2 单元测试（5 条）

组合夹具 `riskyChanges()`：RDS delete（含 `db_password`）+ Security Group create（`ingress.cidr_blocks=["0.0.0.0/0"]`，含 `db_password`）。两者分别触发 `R-DB-DELETE` 与 `R-CIDR-OPEN`。

| ID | 用例 | 关键输入 | 预期结果 |
| --- | --- | --- | --- |
| M2-01 | `--with-risk` JSON 双报告 | 组合夹具，`--format json` | 退出 `0`；`result.cost.items.length=2`；`unpriced=['aws_security_group.api']`；两条风险规则命中；零敏感值 |
| M2-02 | `--with-risk` Markdown 双标题 | 组合夹具，`--format md` | 退出 `0`；含「## PR 云成本快评（估算，非账单）」与「# Terraform Plan 风险摘要」；含两条规则 ID；零敏感值 |
| M2-03 | stdin 与 `--with-risk` 共用输入 | `--stdin` 输入 `makePlan(riskyChanges())` | 退出 `0`；`risk.source='(stdin)'`；`cost.region='ap-east-1'`；不依赖 terraform |
| M2-04 | plan-explain 契约不变 | 同一 plan 传给 `planx --format json` | 退出 `1`（高危）；`counts.total=2`、`changes.length=2`；零敏感值 |
| M2-05 | 组合输出幂等、退出码语义不变 | 同一组合参数执行两次 | 两次退出 `0`、stdout 字节一致；风险命中不改变成本退出码 |

## 5. 端到端用例

以下命令来自已归档的验证记录（`../Plan/20`、`../Plan/21` §5）；临时探针目录 `.cd-probe/` 与 e2e 脚本在交付后已清理，因此本节是**历史实测证据**，不是仓库内可直接重跑的脚本。

| 编号 | 场景 | 操作要点 | 实测结果 |
| --- | --- | --- | --- |
| E2E-01 | 真实 plan JSON | terraform v1.13.3 `init → plan → show -json` 生成 1129 字节 `plan.json`，再走 `costx ... --format json` | 四条 terraform/costx 命令均退出 `0`；真实 `terraform_data.demo` create 进入 `unpriced`；合计 `0`；`source` 为绝对路径；源 plan 未改；重复输出一致 |
| E2E-02 | 二进制 plan | 直接传入 `tfplan` 并指定 `--terraform <terraform.exe>` | 退出 `0`；costx 真实调用 `terraform show -json` 并解析出同一变更 |
| E2E-03 | 合成注入：EC2 create + RDS delete + SG `0.0.0.0/0` | 在真实 plan 宿主上注入三条占位变更，`--with-risk --format json` | 退出 `0`；3 条成本项；SG 进 `unpriced`；手算合计 `-4.234 USD`；`R-DB-DELETE`/`R-CIDR-OPEN` 命中；零敏感值；幂等 |
| E2E-04 | 价格表合法/非法 | `prices --validate ./prices/default.json`；另用非法价格表走估算 | 合法退出 `0` 且 `ok:true`；非法退出 `1`，stderr 提示 `prices --validate`，stdout 为空 |
| E2E-05 | region 不存在 | `--region eu-west-1` | 退出 `1`；stderr 列出 `ap-east-1/us-east-1`；stdout 为空 |
| E2E-06 | 全量端到端布尔校验 | `.cd-probe/e2e.js` | `checks=23 passed=23 failed=0` |

## 6. 第二轮缺陷排查与回归（2026-12-06 20:56）

在 28 条冻结断言之外，用对抗性夹具探查参数解析、价格表、plan 结构、用量字段与报告渲染，共执行 34 项探针。其中 6 项为探针自身写法问题（文件名含 Windows 非法字符、测试输入写错），确认 **3 个工具缺陷**，并新增 5 条回归断言：

| 缺陷 | 触发条件 | 修复前表现 | 修复 | 回归用例 |
| --- | --- | --- | --- | --- |
| `run()` 异常传播 | `resource_changes` 含 `null` | `normalizePlan` 抛 TypeError，`run()` reject；CLI 靠外层兜底退出 2，错误信息是原始 JS 堆栈 | `cli.js` 在 plan 校验阶段拒绝非对象变更项，返回退出 2 且 stderr 给出明确原因 | R-01、R-02 |
| Markdown 转义不全 | 资源地址或来源路径含 `|` | 表格单元格已转义，但 unpriced 清单与来源行原样输出，可破坏 Markdown 表格/列表 | `report.js` 的这两处也走 `cell()` 转义 | R-03、R-05 |
| 负零显示 | 月增量绝对值小于 0.005 | `toFixed(2)` 输出 `-0.00 USD` | `money()` 把 `-0.00` 归一为 `0.00` | R-04 |

修复前：33 tests / 28 pass / 5 fail（5 条回归全红）；修复后：33/33，plan-explain 30/30 不变，`npm run check` 0，`git diff --check` 0。探查脚本为临时夹具，已在交付前清理。

## 7. 覆盖矩阵

| 需求/风险点 | 覆盖用例 |
| --- | --- |
| TECH §9 手算三类资源（小时/GB/request） | M0-06、M1-01、M1-03、M1-06 |
| create/delete/update/replace | M0-06、M1-01、M1-02、M1-03、M1-04 |
| `no-op` 过滤 | M0-07 |
| unpriced 不静默按 0、不计入合计 | M0-08、M1-11、M2-01、E2E-01 |
| estimated 保守默认值与假设披露 | M1-05、M1-07；M0-09 校验报告含「假设」 |
| 价格表校验与显式缺失 | M0-01、M0-02、M0-03、M0-11、E2E-04 |
| region 校验与失败档位 1 | M1-08、E2E-05 |
| plan 损坏与失败档位 2 | M1-10 |
| md/json 数据契约与污染防护 | M0-09、M0-10、M1-12、M2-02 |
| 幂等 | M1-11、M2-05、E2E-01、E2E-03 |
| 与 plan-explain 共用输入、契约不变 | M2-03、M2-04、E2E-02 |
| 真实证据 vs 合成证据分离 | E2E-01/E2E-02（真实 CLI/plan），E2E-03（合成注入）；`../Plan/20` |
| 非法变更项拒绝（run 契约） | R-01、R-02 |
| Markdown 输出转义 | R-03、R-05 |
| 金额舍入显示 | R-04 |

**未单测、仅有实现或历史端到端覆盖的边界**（后续如改动相关逻辑应补测）：

- 价格表重复 `(type,region,sku)`、非法 `unit`、非法 `defaultQuantity`：`validatePrices()` 已实现，仅 E2E-04 以「非法价格表退出 1」粗粒度覆盖。
- `--stdin` 空输入、非法 `--format`、参数过多、terraform 缺失：CLI 有退出 2 分支，未列入 28 条单测。
- 单条资源异常的 `warnings` 汇总上报、`us-east-1` 完整估算、`bucket_size_gb`/`size`/`quantity` 等替代用量字段：实现存在，未逐条断言。
- `update` 场景只验证单价上涨方向；下降方向由 delete 负增量用例间接覆盖。

## 8. 红灯溯源与缺陷回归

冻结测试先于实现写入。Wave 1 首跑：cost-diff `# tests 28 / # pass 1 / # fail 27`，27 条失败均因 `[NOT_IMPLEMENTED]`，唯一通过项是 M2-04（plan-explain 既有契约），同期 plan-explain 基线 `30/30` 全绿，排除假阳性。Wave 2–4 逐波实现后达到 `28/28`，plan-explain 仍为 `30/30`。第二轮缺陷排查再次先写回归断言：`# tests 33 / # pass 28 / # fail 5`，修复后 `33/33`。

相关文档：`README.md`（用户手册）、`../Plan/20. cost-diff_真实使用证据.md`（证据边界）、`../Plan/21. cost-diff_方案.md`（Wave 出口与 SELF-AUDIT）。
