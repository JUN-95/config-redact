# 实验手册：plan-explain（Terraform plan 人话翻译器）

> 工具成熟度：**未实现**。本目录目前只有 `PROMPT.md` / `TECH.md` 规格，没有可执行代码。
> 下方"规格命令"区块的命令**仅作设计展示，不可运行**；真正能跑的是"手工等价实验"。
> 规格来源：`PROMPT.md:60-62`（接口契约）、`TECH.md:69-71`（退出码）。

## 0. 这个实验能让你认识到什么

1. **plan 评审的盲区**：terraform plan 几百行，删库（delete）和改 tag 视觉权重一样，评审容易漏掉关键变更（`PROMPT.md:15-17`）。
2. **高危规则的具体形态**：数据库/存储被 `delete`、安全组开放 `0.0.0.0/0`、IAM 通配符 `*`——这三类是要一眼抓出来的（`PROMPT.md:70` / `TECH.md:84`）。
3. **AI 生成 IaC 的风险**：变更量上涨，人工审查跟不上，才需要把 plan 翻成风险摘要（`PROMPT.md:16`）。
4. **不依赖 terraform 也能分析**：规格支持直接读 plan JSON 或 `--stdin`，判断逻辑是纯 JSON 字段匹配（`PROMPT.md:79` / `TECH.md:93`）。

预计耗时：12 分钟。难度：入门。

## 1. 前置条件

| 项 | 要求 | 本机实测 |
| --- | --- | --- |
| Node.js 18+ | 手工等价脚本用 node 写 | ✅ v22.22.2 |
| terraform | 本实验**不需要**——直接造 plan JSON | 本机未安装 |

**关键**：本机没有 terraform，但这不影响实验——工具规格明确支持直接读 JSON（`PROMPT.md:27,67`），我们就用手写的 plan JSON 做样本。这也是它"编排而非依赖"的设计价值。

## 2. 规格命令（设计展示，尚未实现，不可运行）

```bash
# 来自 PROMPT.md:60-62，当前没有实现
planx <plan-file> --format md|json
planx --stdin < plan.json
```

退出码：`0` = 无高危；`1` = 有高危；`2` = plan 文件损坏或 terraform 缺失（`PROMPT.md:31,62`）。

## 3. 手工等价实验

### 实验 A：造一份"藏着高危变更"的 plan JSON

**步骤 A1**：写样本。

```bash
LAB=$(mktemp -d)
cat > "$LAB/plan.json" <<'EOF'
{
  "terraform_version": "1.6.0",
  "resource_changes": [
    {
      "address": "aws_db_instance.prod",
      "type": "aws_db_instance",
      "name": "prod",
      "actions": ["delete"],
      "before": {"identifier": "prod-db"},
      "after": null
    },
    {
      "address": "aws_security_group.web",
      "type": "aws_security_group",
      "name": "web",
      "actions": ["update"],
      "before": {"ingress": []},
      "after": {"ingress": [{"cidr_blocks": ["0.0.0.0/0"]}]}
    },
    {
      "address": "aws_instance.web",
      "type": "aws_instance",
      "name": "web",
      "actions": ["create"],
      "before": null,
      "after": {"instance_type": "t3.micro", "tags": {"env": "prod"}}
    }
  ]
}
EOF
```

这里藏了两条高危：删生产数据库、对全世界开放安全组；外加一条无害的创建实例。

### 实验 B：用 jq/node 复现"高危识别"（等价 `planx --format md`）

**步骤 B1**：先看全部变更的 actions（这是 plan 审查的第一步）。

```bash
node -e "const p=require(process.argv[1]);p.resource_changes.forEach(c=>console.log(c.address, c.actions.join(',')))" "$LAB/plan.json"
```

**预期输出**：

```text
aws_db_instance.prod delete
aws_security_group.web update
aws_instance.web create
```

**步骤 B2**：跑一个高风险扫描脚本（复现三条核心规则）。

```bash
cat > "$LAB/scan.js" <<'EOF'
const plan = require(process.argv[2]);
const risks = [];
for (const c of plan.resource_changes || []) {
  const acts = c.actions || [];
  const after = c.after || {};
  // 规则 1：数据库或存储被删除 → high
  if (acts.includes('delete') && /db|database|storage|s3/i.test(c.type)) {
    risks.push({level: 'high', address: c.address, reason: '数据库/存储资源被删除'});
  }
  // 规则 2：安全组 ingress 开放 0.0.0.0/0 → high
  const ingress = after.ingress || [];
  for (const rule of ingress) {
    if ((rule.cidr_blocks || []).includes('0.0.0.0/0')) {
      risks.push({level: 'high', address: c.address, reason: '安全组开放 0.0.0.0/0'});
    }
  }
  // 规则 3：IAM 里出现通配符 → high
  const actions = after.Action || after.action || [];
  if (Array.isArray(actions) && actions.includes('*')) {
    risks.push({level: 'high', address: c.address, reason: 'IAM Action 通配符'});
  }
}
console.log('## 风险摘要\n');
if (!risks.length) console.log('未发现高危变更。');
for (const r of risks) console.log(`- [${r.level}] ${r.address} — ${r.reason}`);
console.log(`\n共 ${risks.length} 条高危。`);
process.exit(risks.length ? 1 : 0);
EOF
node "$LAB/scan.js" "$LAB/plan.json"; echo "退出码=$?"
```

**预期输出**：

```text
## 风险摘要

- [high] aws_db_instance.prod — 数据库/存储资源被删除
- [high] aws_security_group.web — 安全组开放 0.0.0.0/0

共 2 条高危。
退出码=1
```

**观察点**：那条 `create t3.micro` 完全没出现在摘要里——这就是"人话翻译"的价值：过滤掉普通变更，只暴露高危。退出码 1 对应工具的"有高危"契约。

### 实验 C：验证"无高危"路径

**步骤 C1**：把 plan 里的 delete 和 0.0.0.0/0 改掉，再扫一次。

```bash
cat > "$LAB/clean.json" <<'EOF'
{
  "terraform_version": "1.6.0",
  "resource_changes": [
    {"address": "aws_instance.web", "type": "aws_instance", "actions": ["create"], "after": {"instance_type": "t3.micro"}}
  ]
}
EOF
node "$LAB/scan.js" "$LAB/clean.json"; echo "退出码=$?"
```

**预期**：`未发现高危变更。共 0 条高危。退出码=0`。这一步覆盖了"拒绝/通过"另一态——工具的退出码 0 路径。

### 实验 D：理解 `--stdin` 的价值

```bash
cat "$LAB/plan.json" | node -e "
let s='';process.stdin.on('data',d=>s+=d);process.stdin.on('end',()=>{
  const p=JSON.parse(s);console.log('从 stdin 读到',p.resource_changes.length,'条变更');
});"
```

**预期**：`从 stdin 读到 3 条变更`。这说明 plan 可以管道传入，CI 里不必落盘。

## 4. 排错清单

| 现象 | 原因 | 解决 |
| --- | --- | --- |
| `planx` 命令不存在 | 工具未实现 | 用手工脚本；等实现后再跑规格命令 |
| 没有 terraform 怎么办 | 本实验不需要 terraform | 手写 plan JSON；真实场景用 `terraform show -json <plan>` 生成 |
| 高危规则没命中 | 样本字段路径与规则不匹配 | 对照 `PROMPT.md:69-70` 确认 actions / after.ingress 的字段名 |
| 退出码 1 以为出错 | 1 = 有高危，是设计契约 | 见 `PROMPT.md:62` |

## 5. 清理

```bash
rm -rf "$LAB"
cd "E:/Tools/tool-ideas"
```

## 6. 边界与诚实声明

- `planx` 命令、数据契约（`Change` / `Risk` / `PlanSummary`）全部来自规格，**当前没有实现**（`PROMPT.md:53-62`）。
- 手工脚本只实现了三条示例规则，是等价演示而非工具本体；真实工具的规则集、分级排序、before/after diff 更完整（`PROMPT.md:28-30`）。
- 高危规则基于字段名和值的字符串匹配，不做语义推理；未知 change 类型标 `version-unknown`（`PROMPT.md:81`）。
- 样本是合成数据，不含真实基础设施信息。

## 7. 资料来源

- `plan-explain/PROMPT.md:15-17`：三大痛点。
- `plan-explain/PROMPT.md:27-31`：输入、处理、输出、退出码。
- `plan-explain/PROMPT.md:53-62`：数据契约与接口契约。
- `plan-explain/TECH.md:69-71`：退出码。
- `plan-explain/PROMPT.md:70` / `TECH.md:84`：高危规则（delete / 0.0.0.0/0 / IAM 通配符）。
