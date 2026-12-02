# 实验手册：k8scheck（K8s YAML 离线校验器）

> 工具成熟度：**未实现**。本目录目前只有 `PROMPT.md` / `TECH.md` 规格，没有可执行代码。
> 下方"规格命令"区块的命令**仅作设计展示，不可运行**；真正能跑的是"手工等价实验"。
> 规格来源：`PROMPT.md:60-62`（接口契约）、`TECH.md:69-71`（退出码）。

## 0. 这个实验能让你认识到什么

1. **没有集群校验的代价**：手写 manifest 的错误要到部署时才暴露（`PROMPT.md:15`）。
2. **团队规范 ≠ schema**：kubeval 类工具偏 schema，但"禁 latest / 需 resources / 需探针"是团队规范，要另配策略（`PROMPT.md:16`）。
3. **离线可校验的部分**：必填字段、image tag、resources、探针、labels 都是文本规则，不需要连集群（`PROMPT.md:68-70`）。
4. **行号定位**：多文档 YAML 里要精确定位出错行号（`PROMPT.md:17,71`）。

预计耗时：12 分钟。难度：入门。

## 1. 前置条件

| 项 | 要求 | 本机实测 |
| --- | --- | --- |
| Node.js 18+ | 手工等价脚本用 node 写 | ✅ v22.22.2 |
| Kubernetes 集群 | **不需要**——纯离线文本校验 | ✅ |

**注意**：工具名 `k8s-validate`，CLI 命令名 `k8scheck`（`PROMPT.md:60`）。规格明确"不连集群、不做完整 OpenAPI schema 校验、不联网拉 CRD"（`PROMPT.md:35-37`）——它只是团队规范检查器，不保证 manifest 能被集群接受（`TECH.md:145`）。

## 2. 规格命令（设计展示，尚未实现，不可运行）

```bash
# 来自 PROMPT.md:60-62，当前没有实现
k8scheck <file|dir> [--rules rules.json] --format md|json
k8scheck rules --print-default
```

退出码：`0` = 通过；`1` = 有违规；`2` = YAML 解析错误（`PROMPT.md:62`）。

## 3. 手工等价实验

### 实验 A：造一份"问题很多"的 Deployment

**步骤 A1**：写样本。

```bash
LAB=$(mktemp -d)
cat > "$LAB/web.yaml" <<'EOF'
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  replicas: 2
  selector:
    matchLabels:
      app: web
  template:
    metadata:
      labels:
        app: web
    spec:
      containers:
        - name: web
          image: nginx:latest
          ports:
            - containerPort: 80
EOF
```

这份 manifest 故意有两个问题：`image: nginx:latest`（禁 latest）、缺 `resources` 段（需 resources）。

### 实验 B：按行号查出违规（等价 `k8scheck --format json`）

**步骤 B1**：用 grep 带行号扫描。

```bash
echo "=== 规则1: image latest ==="; grep -n 'image:.*:latest' "$LAB/web.yaml"
echo "=== 规则2: resources 是否存在 ==="; grep -c 'resources:' "$LAB/web.yaml"
echo "=== 规则3: 探针是否存在 ==="; grep -c 'readinessProbe\|livenessProbe' "$LAB/web.yaml"
```

**预期输出**：

```text
=== 规则1: image latest ===
17:          image: nginx:latest
=== 规则2: resources 是否存在 ===
0
=== 规则3: 探针是否存在 ===
0
```

**观察点**：`grep -n` 直接给出了行号 17——这正是工具 finding 里 `line` 字段的来源（`PROMPT.md:54`）。`resources` 和探针计数为 0，对应两条违规。

### 实验 C：写一个多规则校验脚本（等价完整工具）

**步骤 C1**：用 node 逐行跑规则，输出结构化 finding。

```bash
cat > "$LAB/validate.js" <<'EOF'
const fs = require('fs');
const file = process.argv[2];
const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
const findings = [];
const text = lines.join('\n');
lines.forEach((line, i) => {
  if (/image:\s*\S+:latest\b/.test(line))
    findings.push({line: i+1, severity: 'high', rule: 'no-latest-tag', message: '镜像使用 latest tag'});
});
if (!/^\s*resources:/m.test(text))
  findings.push({line: 1, severity: 'medium', rule: 'require-resources', message: '容器未声明 resources'});
if (!/(readinessProbe|livenessProbe)/.test(text))
  findings.push({line: 1, severity: 'medium', rule: 'require-probe', message: '容器未声明探针'});
if (!/^\s*apiVersion:/m.test(text))
  findings.push({line: 1, severity: 'high', rule: 'require-apiversion', message: '缺 apiVersion'});
if (!/^\s*kind:/m.test(text))
  findings.push({line: 1, severity: 'high', rule: 'require-kind', message: '缺 kind'});
console.log(`## ${file} 校验结果\n`);
const order = {high:0, medium:1, low:2};
findings.sort((a,b)=>order[a.severity]-order[b.severity] || a.line-b.line);
for (const f of findings) console.log(`- [${f.severity}] L${f.line} ${f.rule}: ${f.message}`);
console.log(`\n共 ${findings.length} 条违规。`);
process.exit(findings.length ? 1 : 0);
EOF
node "$LAB/validate.js" "$LAB/web.yaml"; echo "退出码=$?"
```

**预期输出**：

```text
## <临时目录>/web.yaml 校验结果

- [high] L17 no-latest-tag: 镜像使用 latest tag
- [medium] L1 require-resources: 容器未声明 resources
- [medium] L1 require-probe: 容器未声明探针

共 3 条违规。
退出码=1
```

**观察点**：finding 按 severity 排序（high 在前），且带行号（`PROMPT.md:30,71`）。退出码 1 = 有违规。

### 实验 D：验证"通过"路径

**步骤 D1**：修掉问题再校验。

```bash
cat > "$LAB/web-fixed.yaml" <<'EOF'
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  template:
    spec:
      containers:
        - name: web
          image: nginx:1.25
          resources:
            requests:
              cpu: 100m
          readinessProbe:
            httpGet:
              path: /health
              port: 80
EOF
node "$LAB/validate.js" "$LAB/web-fixed.yaml"; echo "退出码=$?"
```

**预期**：`共 0 条违规。退出码=0`。这一步覆盖了"通过"路径——工具的退出码 0 契约。

### 实验 E：多文档 YAML 与行号（进阶）

**步骤 E1**：用 `---` 分隔两个文档，观察行号累加。

```bash
cat > "$LAB/multi.yaml" <<'EOF'
apiVersion: v1
kind: ConfigMap
metadata:
  name: cm
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: bad
spec:
  template:
    spec:
      containers:
        - name: x
          image: x:latest
EOF
grep -n 'image:.*:latest' "$LAB/multi.yaml"
```

**预期**：`13:          image: x:latest`。真实工具会记录 `docIndex=1` 和 `startLine`（`PROMPT.md:53`），手工 grep 只给绝对行号。

## 4. 排错清单

| 现象 | 原因 | 解决 |
| --- | --- | --- |
| `k8scheck` 命令不存在 | 工具未实现 | 用手工脚本；等实现后再跑规格命令 |
| 只想看 schema 错误 | 本工具不做完整 schema 校验 | 用 `kubectl --dry-run` 或 kubeval（需联网/集群） |
| 行号对不上 | 手工脚本按行扫描，含注释空行 | 真实工具有 docIndex + startLine 精确定位（`PROMPT.md:53`） |
| 退出码 1 以为出错 | 1 = 有违规，是设计契约 | 见 `PROMPT.md:62` |

## 5. 清理

```bash
rm -rf "$LAB"
cd "E:/Tools/tool-ideas"
```

## 6. 边界与诚实声明

- `k8scheck` 命令、`Manifest` / `Finding` / `ValidateReport` 数据契约全部来自规格，**当前没有实现**（`PROMPT.md:53-62`）。
- 手工脚本只实现 5 条示例规则；真实工具的规则集可通过 `--rules rules.json` 配置（`PROMPT.md:60,88`），且规则文件禁止脚本字段（`PROMPT.md:88`）。
- 明确不是完整 schema 校验器，**不保证 manifest 能被集群接受**（`TECH.md:145`）；不连集群、不拉 CRD。
- 样本是合成 manifest，不含真实集群信息。

## 7. 资料来源

- `k8s-validate/PROMPT.md:15-17`：三大痛点。
- `k8s-validate/PROMPT.md:35-37`：不连集群/不做完整 schema 的边界。
- `k8s-validate/PROMPT.md:53-62`：数据契约、接口契约、退出码。
- `k8s-validate/PROMPT.md:68-71,80`：必填字段、latest、resources、探针、unknown-kind。
- `k8s-validate/TECH.md:69-71,145`：退出码与非 schema 校验声明。
