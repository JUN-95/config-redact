# 实验手册：agentsbx（AI Agent 云沙箱策略生成器）

> 工具成熟度：**未实现**。本目录目前只有 `PROMPT.md` / `TECH.md` 规格，没有可执行代码。
> 下方"规格命令"区块的命令**仅作设计展示，不可运行**；真正能跑的是"手工等价实验"。
> 规格来源：`PROMPT.md:59-63`（接口契约）、`TECH.md:69-73`（退出码）。

## 0. 这个实验能让你认识到什么

1. **给 Agent 云权限的两难**：太紧 Agent 卡住，太松等于 broad access；Agent 重试循环还可能在测试环境反复建资源产生意外账单（`PROMPT.md:15-17`）。
2. **三件套 + 审计清单**：工具产出 policy + assume-role 脚本 + run 脚本 + audit checklist，把"给权限"从口头约定变成可审查产物（`PROMPT.md:54`）。
3. **两道机械守卫**：策略无通配符 `*`、无长期密钥特征（AKIA / sk-）、duration 有上限（`PROMPT.md:68,83,87`）。
4. **短期凭证的价值**：`--duration 1h` 生成短期角色，而非长期 AKIA 密钥（`PROMPT.md:61`）。

预计耗时：10 分钟。难度：入门。

## 1. 前置条件

| 项 | 要求 | 本机实测 |
| --- | --- | --- |
| Node.js 18+ | 手工等价脚本用 node 写 | ✅ v22.22.2 |
| 云账号 | **不需要**——只做静态守卫检查，不调 AWS | ✅ |

**注意**：工具名 `agent-sandbox`，CLI 命令名 `agentsbx`（`PROMPT.md:60`）。本实验不生成真实云凭证，只演示策略与守卫逻辑。

## 2. 规格命令（设计展示，尚未实现，不可运行）

```bash
# 来自 PROMPT.md:60-61，当前没有实现
agentsbx templates --list
agentsbx generate --task read-s3 --duration 1h --out ./sandbox
```

退出码：`0` = 生成成功；`1` = 参数违规；`2` = 输出目录冲突或写入失败（`PROMPT.md:62`）。内置模板：读 S3 / 写日志 / 只读 K8s / 部署到测试环境（`PROMPT.md:27`）。`--no-audit` 明确不允许（`PROMPT.md:90`）。

## 3. 手工等价实验

### 实验 A：理解 TaskTemplate 与生成的策略

**步骤 A1**：看一个"读 S3"模板长什么样（手工构造）。

```bash
LAB=$(mktemp -d)
cat > "$LAB/template.json" <<'EOF'
{
  "name": "read-s3",
  "actions": ["s3:GetObject", "s3:ListBucket"],
  "resources": ["arn:aws:s3:::qa-reports", "arn:aws:s3:::qa-reports/*"],
  "defaultDuration": "1h"
}
EOF
cat "$LAB/template.json"
```

**观察点**：actions 只有两个具体权限，resources 精确到某个 bucket——这就是"读 S3 但不给写"的最小权限意图。

### 实验 B：复现守卫 1——策略里不能有通配符

**步骤 B1**：造一份故意放开的策略，用 grep 检查。

```bash
cat > "$LAB/policy-bad.json" <<'EOF'
{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":"*","Resource":"*"}]}
EOF
grep -c '\*' "$LAB/policy-bad.json"; echo "命中通配符=$?"
```

**预期**：`grep -c` 输出大于等于 1（命中 `*`）。真实工具的守卫是 `grep -F '*'` 的等价逻辑（`PROMPT.md:83`），命中就拒绝生成。

**步骤 B2**：用 node 复现完整守卫（含三个判断）。

```bash
cat > "$LAB/guard.js" <<'EOF'
const fs = require('fs');
const policy = fs.readFileSync(process.argv[2], 'utf8');
const duration = process.argv[3] || '1h';
const checks = [];
// 守卫 1：无通配符
checks.push({name: '无 Action/Resource 通配符', ok: !/"(Action|Resource)"\s*:\s*"\*"/.test(policy)});
// 守卫 2：无长期密钥特征
checks.push({name: '无长期密钥特征(AKIA/sk-)', ok: !/AKIA|sk-/.test(policy)});
// 守卫 3：duration 为正整数且 <= 12h
const m = duration.match(/^(\d+)(h|m)$/);
let durationOk = false;
if (m) { const n = Number(m[1]); const hours = m[2] === 'h' ? n : n / 60; durationOk = hours > 0 && hours <= 12; }
checks.push({name: `duration=${duration} 在 1m~12h 内`, ok: durationOk});
console.log('## 沙箱生成守卫\n');
for (const c of checks) console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}`);
const allOk = checks.every(c => c.ok);
console.log(`\n${allOk ? '守卫全部通过，可生成沙箱三件套' : '守卫未通过，拒绝生成'}`);
process.exit(allOk ? 0 : 1);
EOF
cat > "$LAB/policy-good.json" <<'EOF'
{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":["s3:GetObject","s3:ListBucket"],"Resource":["arn:aws:s3:::qa-reports/*"]}]}
EOF
node "$LAB/guard.js" "$LAB/policy-good.json" 1h; echo "退出码=$?"
```

**预期输出**：

```text
## 沙箱生成守卫

PASS  无 Action/Resource 通配符
PASS  无长期密钥特征(AKIA/sk-)
PASS  duration=1h 在 1m~12h 内

守卫全部通过，可生成沙箱三件套
退出码=0
```

### 实验 C：复现违规拒绝路径

**步骤 C1**：用坏策略 + 超长 duration。

```bash
node "$LAB/guard.js" "$LAB/policy-bad.json" 25h; echo "退出码=$?"
```

**预期**：

```text
## 沙箱生成守卫

FAIL  无 Action/Resource 通配符
PASS  无长期密钥特征(AKIA/sk-)
FAIL  duration=25h 在 1m~12h 内

守卫未通过，拒绝生成
退出码=1
```

**观察点**：25h 被拒（`PROMPT.md:99` 的规格用例就是 25h → 退出码 1）；通配符策略被拒。退出码 1 对应工具"参数违规"契约。

### 实验 D：理解审计清单不可关闭

**步骤 D1**：规格明确 `--no-audit` 不允许（`PROMPT.md:90`）。想想为什么：审计清单是"可审查产物"的核心，如果能关掉，工具就退化为"随便生成个策略"，失去价值。这是设计上的**有意约束**，不是遗漏。

## 4. 排错清单

| 现象 | 原因 | 解决 |
| --- | --- | --- |
| `agentsbx` 命令不存在 | 工具未实现 | 用手工守卫脚本；等实现后再跑规格命令 |
| 本实验没生成 AWS 凭证 | 设计如此 | 只做静态守卫；真实 assume-role 脚本需 `aws` CLI 与账号 |
| duration 单位混淆 | 规格用 `1h` / `25h` 形式 | 手工脚本支持 `h`/`m`，上限 12h（真实工具上限以 PROMPT 为准） |

## 5. 清理

```bash
rm -rf "$LAB"
cd "E:/Tools/tool-ideas"
```

## 6. 边界与诚实声明

- `agentsbx` 命令、`TaskTemplate` / `Guard` / `SandboxBundle` 数据契约全部来自规格，**当前没有实现**（`PROMPT.md:53-62`）。
- 手工脚本只复现三条机械守卫，不生成真实 IAM policy / assume-role 脚本 / run 脚本，也不调用 `iam-analyze` 自检（`PROMPT.md:69,106`）。
- 上限 12h 是手工脚本的演示值；真实工具的 `maxDuration` 以规格实现为准（`PROMPT.md:54`）。
- 样本是合成策略，不含真实账号或密钥。

## 7. 资料来源

- `agent-sandbox/PROMPT.md:15-17`：给 Agent 权限的两难与账单风险。
- `agent-sandbox/PROMPT.md:53-62`：数据契约与接口契约。
- `agent-sandbox/PROMPT.md:68,83,87,99`：duration / 通配符 / 长期密钥守卫与 25h 用例。
- `agent-sandbox/PROMPT.md:90`：`--no-audit` 不允许。
- `agent-sandbox/TECH.md:69-73`：退出码。
