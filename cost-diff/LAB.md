# 实验手册：costx（PR 云成本快评）

> 工具成熟度：**未实现**。本目录目前只有 `PROMPT.md` / `TECH.md` 规格，没有可执行代码。
> 下方"规格命令"区块的命令**仅作设计展示，不可运行**；真正能跑的是"手工等价实验"。
> 规格来源：`PROMPT.md:59-63`（接口契约）、`TECH.md:68-72`（退出码）。

## 0. 这个实验能让你认识到什么

1. **成本问题暴露得太晚**：等月度账单出来，变更早已合入；本地快评能把这个发现点前移到 PR 评审（`PROMPT.md:15-17`）。
2. **估算的核心算法**：解析 plan JSON → 过滤 no-op → 按 type+region 查价格表 → 用量 × 730（小时/月）→ 正负增量汇总（`PROMPT.md:67-71`）。
3. **"估算，非账单"的诚实**：必须显式列出假设和 unpriced 项，不假装精确（`PROMPT.md:71,106`）。
4. **完全离线**：不调云 API、不联网拉价格，价格表是本地 JSON（`PROMPT.md:35,38`）。

预计耗时：12 分钟。难度：入门。

## 1. 前置条件

| 项 | 要求 | 本机实测 |
| --- | --- | --- |
| Node.js 18+ | 手工等价脚本用 node 写 | ✅ v22.22.2 |
| terraform | 本实验**不需要**——直接造 plan JSON | 本机未安装 |

**注意**：工具名 `cost-diff`，CLI 命令名 `costx`（`PROMPT.md:60`）。730 是每月小时数的行业近似值（365×24÷12），来自 `PROMPT.md:69`。

## 2. 规格命令（设计展示，尚未实现，不可运行）

```bash
# 来自 PROMPT.md:60-61，当前没有实现
costx <plan.json> --prices prices.json --region ap-east-1 --format md|json
costx prices --validate <file>
```

退出码：`0` = 估算完成；`1` = 价格表缺失或非法；`2` = plan 输入错误（`PROMPT.md:62`）。region 不存在 → 退出码 1 并列出可用 region（`PROMPT.md:100`）。

## 3. 手工等价实验

### 实验 A：造 plan JSON 和价格表

**步骤 A1**：写一份"新建一台 EC2"的 plan。

```bash
LAB=$(mktemp -d)
cat > "$LAB/plan.json" <<'EOF'
{
  "terraform_version": "1.6.0",
  "resource_changes": [
    {
      "address": "aws_instance.web",
      "type": "aws_instance",
      "change": {
        "actions": ["create"],
        "before": null,
        "after": {"instance_type": "t3.micro"}
      }
    },
    {
      "address": "aws_foo_bar.mystery",
      "type": "aws_foo_bar",
      "change": {
        "actions": ["create"],
        "before": null,
        "after": {"name": "no-price"}
      }
    }
  ]
}
EOF
```

第二条是故意的"无价格"资源，用来演示 unpriced 处理。

**步骤 A2**：写价格表（`PriceItem` 字段来自 `PROMPT.md:53`）。

```bash
cat > "$LAB/prices.json" <<'EOF'
[
  {"type": "aws_instance", "region": "ap-east-1", "unit": "hour", "price": 0.0104, "note": "t3.micro 近似价"},
  {"type": "aws_instance", "region": "us-east-1", "unit": "hour", "price": 0.0104, "note": "美东同型"}
]
EOF
```

### 实验 B：手工算月度增量（等价 `costx --format md`）

**步骤 B1**：跑估算脚本。

```bash
cat > "$LAB/estimate.js" <<'EOF'
const plan = require(process.argv[2]);
const prices = require(process.argv[3]);
const region = process.argv[4];
const HOURS_PER_MONTH = 730;
const rows = [];
const unpriced = [];
for (const rc of plan.resource_changes || []) {
  const actions = rc.change ? rc.change.actions : rc.actions || [];
  if (actions.includes('no-op')) continue;
  const item = prices.find(p => p.type === rc.type && p.region === region);
  if (!item) { unpriced.push(rc.address); continue; }
  const sign = actions.includes('delete') ? -1 : 1;
  const monthly = sign * item.price * HOURS_PER_MONTH;
  rows.push({address: rc.address, action: actions.join(','), monthly: monthly.toFixed(2), note: item.note});
}
console.log('## 云成本快评（估算，非账单）\n');
console.log('| 资源 | 动作 | 月增量(USD) | 说明 |');
console.log('| --- | --- | --- | --- |');
for (const r of rows) console.log(`| ${r.address} | ${r.action} | ${r.monthly} | ${r.note} |`);
const total = rows.reduce((s, r) => s + Number(r.monthly), 0);
console.log(`\n**合计月增量：${total.toFixed(2)} USD**`);
console.log(`\n假设：每月 ${HOURS_PER_MONTH} 小时；价格来自本地价格表 region=${region}。`);
if (unpriced.length) console.log(`\n未定价（未计入合计）：${unpriced.join(', ')}`);
process.exit(0);
EOF
node "$LAB/estimate.js" "$LAB/plan.json" "$LAB/prices.json" ap-east-1; echo "退出码=$?"
```

**预期输出**：

```text
## 云成本快评（估算，非账单）

| 资源 | 动作 | 月增量(USD) | 说明 |
| --- | --- | --- | --- |
| aws_instance.web | create | 7.59 | t3.micro 近似价 |

**合计月增量：7.59 USD**

假设：每月 730 小时；价格来自本地价格表 region=ap-east-1。

未定价（未计入合计）：aws_foo_bar.mystery
```

**观察点**：`0.0104 × 730 ≈ 7.59`，这是算术核对点。`aws_foo_bar.mystery` 进了 unpriced，**不计入合计**——这就是"估算，非账单"的诚实处理（`PROMPT.md:30,80`）。

### 实验 C：验证 region 不存在与 delete 负值

**步骤 C1**：换一个没价格的 region。

```bash
node "$LAB/estimate.js" "$LAB/plan.json" "$LAB/prices.json" eu-west-1 | head -6
```

**预期**：表格为空、合计 0.00、两个资源都进 unpriced。真实工具对不存在 region 是退出码 1 并列出可用 region（`PROMPT.md:100`）——手工脚本用 unpriced 表达同样信息。

**步骤 C2**：把 create 改成 delete，看负值。

```bash
cat > "$LAB/delete.json" <<'EOF'
{"resource_changes":[{"address":"aws_instance.old","type":"aws_instance","change":{"actions":["delete"],"before":{"instance_type":"t3.micro"},"after":null}}]}
EOF
node "$LAB/estimate.js" "$LAB/delete.json" "$LAB/prices.json" ap-east-1 | grep '合计'
```

**预期**：`合计月增量：-7.59 USD`（delete 贡献负值）。这演示"这个 PR 每月省多少钱"的另一面。

## 4. 排错清单

| 现象 | 原因 | 解决 |
| --- | --- | --- |
| `costx` 命令不存在 | 工具未实现 | 用手工脚本；等实现后再跑规格命令 |
| 价格表校验失败 | 字段不符合 `PriceItem` | 对照 `PROMPT.md:53` 确认 type/region/unit/price/note |
| 合计不含某资源 | 该资源进了 unpriced | 在价格表补 type+region 对应项 |
| 数字对不上 | 忘了 730 小时系数 | `PROMPT.md:69` 定义每月 730 小时 |

## 5. 清理

```bash
rm -rf "$LAB"
cd "E:/Tools/tool-ideas"
```

## 6. 边界与诚实声明

- `costx` 命令、数据契约（`Estimate` / `CostReport` / `PriceItem`）全部来自规格，**当前没有实现**（`PROMPT.md:53-62`）。
- 手工脚本是等价演示：单价取 type 维度，不区分 instance_type 等细分属性；真实工具的价格匹配更细（`PROMPT.md:28`）。
- 价格是合成假值，不是真实云价格；输出明确标注"估算，非账单"。
- 若输入是 terraform 二进制 plan，仍需 `terraform show -json` 生成 JSON——工具本身消费已生成的 JSON（`PROMPT.md:27`）。

## 7. 资料来源

- `cost-diff/PROMPT.md:15-17`：成本暴露太晚的痛点。
- `cost-diff/PROMPT.md:28,30`：价格表、unpriced 处理。
- `cost-diff/PROMPT.md:53-62`：`PriceItem` / `Estimate` / `CostReport` 契约与接口。
- `cost-diff/PROMPT.md:67-71`：算法与 730 小时。
- `cost-diff/TECH.md:68-72`：退出码。
