# 实验手册：iamanalyze（IAM 策略最小权限分析器）

> 工具成熟度：**未实现**。本目录目前只有 `PROMPT.md` / `TECH.md` 规格，没有可执行代码。
> 下方"规格命令"区块的命令**仅作设计展示，不可运行**；真正能跑的是"手工等价实验"。
> 规格来源：`PROMPT.md:60-62`（接口契约）、`TECH.md:69-71`（退出码）。

## 0. 这个实验能让你认识到什么

1. **AI 生成 IaC 的权限隐患**：AI 写策略优先"能跑通"，`Action:"*"` / `Resource:"*"` 频出，评审里不显眼，合入后带到生产（`PROMPT.md:15-17`）。
2. **过宽权限的具体形态**：全通配符 `"*"`、服务级通配符 `s3:*`、缺 Condition、`Principal:"*"`、NotAction/NotResource 组合（`PROMPT.md:28`）。
3. **为什么需要本地分析**：云厂商 Access Analyzer 要账号、要授权，本地开发阶段用不上；本工具纯本地不上传（`PROMPT.md:35-37,87`）。
4. **收紧建议是可执行的**：不只说"太宽"，还给出 `arn:aws:s3:::BUCKET_NAME/*` 这类占位符（`PROMPT.md:71`）。

预计耗时：12 分钟。难度：入门。

## 1. 前置条件

| 项 | 要求 | 本机实测 |
| --- | --- | --- |
| Node.js 18+ | 手工等价脚本用 node 写 | ✅ v22.22.2 |
| 云账号 | **不需要**，纯静态 JSON 分析 | ✅ |

**注意**：工具名叫 `iam-analyze`，但 CLI 命令名是 `iamaudit`（`PROMPT.md:60`）——实现目标名与命令名不一致，这是这批工具的普遍现象。

## 2. 规格命令（设计展示，尚未实现，不可运行）

```bash
# 来自 PROMPT.md:60-62，当前没有实现
iamaudit <policy.json|dir> --format md|json --fail-on high|medium|low
iamaudit rules --list
```

退出码由 `--fail-on` 阈值控制：`0` = 低于阈值；`1` = 达到或超过阈值；`2` = 输入错误（`PROMPT.md:62`）。`--mask-account` 账号 ID 掩码默认开启（`PROMPT.md:88`）。

## 3. 手工等价实验

### 实验 A：造一份"权限全开"的策略

**步骤 A1**：写样本。

```bash
LAB=$(mktemp -d)
cat > "$LAB/policy.json" <<'EOF'
{
  "Version": "2012-10-17",
  "Statement": [
    {"Sid": "WideOpen", "Effect": "Allow", "Action": "*", "Resource": "*"},
    {"Sid": "S3All", "Effect": "Allow", "Action": "s3:*", "Resource": "*"},
    {"Sid": "ReadOne", "Effect": "Allow", "Action": "s3:GetObject", "Resource": "arn:aws:s3:::qa-reports/*", "Condition": {"StringEquals": {"aws:PrincipalTag/team": "qa"}}}
  ]
}
EOF
```

三条 Statement 分别是：全开（应高危）、服务级通配符（应中危）、最小权限示例（应无 finding）。

### 实验 B：手工识别过宽权限（等价 `iamaudit --format md`）

**步骤 B1**：用 node 逐条 Statement 跑规则。

```bash
cat > "$LAB/audit.js" <<'EOF'
const doc = require(process.argv[2]);
const stmts = doc.Statement || [];
const findings = [];
const asArray = v => Array.isArray(v) ? v : [v];
stmts.forEach((s, i) => {
  const actions = asArray(s.Action || []);
  const resources = asArray(s.Resource || []);
  if (actions.includes('*')) findings.push({stmt: i, sev: 'high', rule: 'Action 全通配符', sug: '改为具体 action 列表'});
  if (resources.includes('*')) findings.push({stmt: i, sev: 'high', rule: 'Resource 全通配符', sug: '改为具体 ARN'});
  if (actions.some(a => /^[a-z0-9-]+\:\*$/.test(a))) findings.push({stmt: i, sev: 'medium', rule: '服务级通配符', sug: 'arn:aws:s3:::BUCKET_NAME/* 之类具体资源'});
  if (s.Effect === 'Allow' && !s.Condition) findings.push({stmt: i, sev: 'low', rule: '缺 Condition', sug: '加 aws:PrincipalTag 等条件'});
});
console.log('## IAM 权限审计\n');
for (const f of findings) console.log(`- [${f.sev}] Statement[${f.stmt}] ${f.rule} — 建议：${f.sug}`);
console.log(`\n共 ${findings.length} 条 finding。`);
const hasHigh = findings.some(f => f.sev === 'high');
process.exit(hasHigh ? 1 : 0);
EOF
node "$LAB/audit.js" "$LAB/policy.json"; echo "退出码=$?"
```

**预期输出**（要点）：

```text
## IAM 权限审计

- [high] Statement[0] Action 全通配符 — 建议：改为具体 action 列表
- [high] Statement[0] Resource 全通配符 — 建议：改为具体 ARN
- [low] Statement[0] 缺 Condition — 建议：加 aws:PrincipalTag 等条件
- [high] Statement[1] Resource 全通配符 — 建议：改为具体 ARN
- [medium] Statement[1] 服务级通配符 — 建议：arn:aws:s3:::BUCKET_NAME/* 之类具体资源
- [low] Statement[1] 缺 Condition — 建议：加 aws:PrincipalTag 等条件

共 6 条 finding。
退出码=1
```

**观察点**：
- `Statement[1]` 的 `Resource:"*"` 也命中了全通配符规则（它和 `S3All` 的名字暗示的"只是服务级通配符"不同——样本里它资源也是 `*`），所以它同时有 high 和 medium 两条。这正是逐 Statement 多规则叠加的效果。
- `Statement[2]`（最小权限示例）没有任何 finding——它有具体 action、具体 ARN、还有 Condition。这就是"最小权限"的正面样板。
- 退出码 1 对应 `--fail-on high` 被触发。

### 实验 C：理解 `--fail-on` 阈值

**步骤 C1**：造一份只有 low 的策略，看阈值差异。

```bash
cat > "$LAB/low-only.json" <<'EOF'
{
  "Version": "2012-10-17",
  "Statement": [
    {"Effect": "Allow", "Action": "s3:GetObject", "Resource": "arn:aws:s3:::qa/*"}
  ]
}
EOF
node "$LAB/audit.js" "$LAB/low-only.json"; echo "退出码=$?"
```

**预期**：只有一条 `[low] 缺 Condition`，退出码 **0**（因为没有 high）。这演示了 `--fail-on high` 与 `--fail-on low` 的区别——真实工具用 `--fail-on` 参数控制（`PROMPT.md:60`）。

### 实验 D：批量目录扫描的概念

```bash
mkdir -p "$LAB/policies"
cp "$LAB/policy.json" "$LAB/policies/a.json"
cp "$LAB/low-only.json" "$LAB/policies/b.json"
for f in "$LAB"/policies/*.json; do echo "=== $f ==="; node "$LAB/audit.js" "$f" >/dev/null 2>&1; echo "退出码=$?"; done
```

**预期**：a.json 退出码 1，b.json 退出码 0。工具的 `<policy.json|dir>` 参数做的就是这种批量遍历（`PROMPT.md:60`）。

## 4. 排错清单

| 现象 | 原因 | 解决 |
| --- | --- | --- |
| `iamaudit` 命令不存在 | 工具未实现 | 用手工脚本；等实现后再跑规格命令 |
| Statement 是对象不是数组 | IAM 允许单对象形式 | 手工脚本用 `asArray` 兼容；规格也要求兼容（`PROMPT.md:67`） |
| 退出码 1 以为出错 | 1 = 达到阈值，是设计契约 | 见 `PROMPT.md:62` |

## 5. 清理

```bash
rm -rf "$LAB"
cd "E:/Tools/tool-ideas"
```

## 6. 边界与诚实声明

- `iamaudit` 命令、数据契约（`Statement` / `Finding` / `AuditReport`）全部来自规格，**当前没有实现**（`PROMPT.md:53-62`）。
- 手工脚本是等价演示：只实现四条示例规则，不做账号级可达性分析、不调用 AWS API（`PROMPT.md:35-37`），也不做 --mask-account 的账号 ID 掩码。
- 规则基于静态字符串/正则匹配，无语义推理；真实工具的规则集更完整（`PROMPT.md:68-71`）。
- 样本是合成策略，不含真实账号 ID。

## 7. 资料来源

- `iam-analyze/PROMPT.md:15-17`：痛点。
- `iam-analyze/PROMPT.md:28-31`：规则、分级、建议、退出码。
- `iam-analyze/PROMPT.md:53-62`：数据契约与接口契约。
- `iam-analyze/TECH.md:69-71`：退出码。
- `iam-analyze/PROMPT.md:88`：账号掩码默认开启。
