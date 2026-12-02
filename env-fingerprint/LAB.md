# 实验手册：envfp（开发环境指纹工具）

> 工具成熟度：**已实现 M0**（4/4 Wave，测试 7/7，真实 timeout 已补测）。`capture` 命令可真实运行。
> 规格来源：`PROMPT.md` / `TECH.md`；命令取自 `README.md:16-37`。

## 0. 这个实验能让你认识到什么

1. **环境指纹是什么**：一条命令采集 node/npm/git/docker 的版本与路径、OS/arch/PATH 顺序，生成可保存的 JSON 快照（README.md:6-8）。
2. **"我机器上能跑"的可证据化**：两台机器各拍一份快照，手工 diff 就能定位版本或 PATH 差异。注意 M0 只有 `capture`，`diff` 子命令属于尚未实现的 M1。
3. **拒绝覆盖的安全设计**：`--out` 目标已存在时直接拒绝，不会覆盖你已有的文件（README.md:24）。
4. **缺工具不中断采集**：本机没装 docker，快照里 docker 标 `missing`，其余照常采集，整体仍退出码 0。
5. **零泄露**：只把 `PATH` 作为白名单字段写入，不序列化其他环境变量值。

预计耗时：8–12 分钟。难度：入门。

## 1. 前置条件

| 项 | 要求 | 本机实测 |
| --- | --- | --- |
| Node.js | 18+（实测 v22.22.2） | ✅ |
| 工作目录 | `E:\Tools\tool-ideas\env-fingerprint` | 实验命令在此执行 |
| git | 可选，装了会采集到版本 | ✅ 2.55.0 |
| docker | 可选，没装也能跑（标 missing） | 本机未安装 |

**注意**：`envfp` 没有子命令帮助。`node bin/envfp.js capture --help` 会返回「未知参数: --help」——这是真实行为，不是文档遗漏（本次实测确认）。全局入口 `node bin/envfp.js` 无参数会打印用法。

## 2. 实验步骤

### 实验 A：拍一份环境快照

**步骤 A1**：采集到临时文件。

```bash
LAB=$(mktemp -d)
cd "E:/Tools/tool-ideas/env-fingerprint"
node bin/envfp.js capture --out "$LAB/fp.json"
echo "退出码=$?"
```

**预期输出**（本次实跑原文，2026-12-02）：

```json
{"ok":true,"file":"<临时目录>/fp.json","count":4}
退出码=0
```

stdout 只有这三个字段：`ok` / `file` / `count`。警告与错误走 stderr。

**步骤 A2**：查看快照结构。

```bash
node -e "const j=require(process.argv[1]);console.log(JSON.stringify({keys:Object.keys(j),os:j.os,arch:j.arch,node:j.node,tools:j.tools.map(t=>({name:t.name,status:t.status})),pathCount:j.path.length},null,2))" "$LAB/fp.json"
```

**预期输出**（本机实测）：

```json
{
  "keys": ["host", "os", "arch", "node", "tools", "path", "capturedAt"],
  "os": "win32",
  "arch": "x64",
  "node": "v22.22.2",
  "tools": [
    {"name": "node", "status": "ok"},
    {"name": "npm", "status": "ok"},
    {"name": "git", "status": "ok"},
    {"name": "docker", "status": "missing"}
  ],
  "pathCount": 56
}
```

七个字段齐全。docker 未安装 → `missing`，但不中断整体采集，退出码仍是 0。

### 实验 B：验证拒绝覆盖

**步骤 B1**：对同一路径再拍一次。

```bash
node bin/envfp.js capture --out "$LAB/fp.json" 2>&1
echo "退出码=$?"
```

**预期**：

```text
目标文件已存在: <临时目录>/fp.json
退出码=2
```

**步骤 B2**：确认原文件没被改动。

```bash
BEFORE=$(sha256sum "$LAB/fp.json" | cut -d' ' -f1)
node bin/envfp.js capture --out "$LAB/fp.json" >/dev/null 2>&1
AFTER=$(sha256sum "$LAB/fp.json" | cut -d' ' -f1)
[ "$BEFORE" = "$AFTER" ] && echo "原文件未变 ✅"
```

这是 `existsSync` + 写入 `flag:'wx'` 双重保护的结果（README.md:24）。

### 实验 C：验证零环境变量泄露

**步骤 C1**：注入一个假密钥再采集，搜快照文件。

```bash
FAKE_SECRET='TOP_SECRET_LAB_EXAMPLE_123' node bin/envfp.js capture --out "$LAB/fp2.json" >/dev/null 2>&1
grep -c 'TOP_SECRET_LAB_EXAMPLE_123' "$LAB/fp2.json"    # 期望 0
```

**预期**：`0`。工具只从环境读取 `PATH` 白名单字段，不序列化其他环境变量值（README.md:85-87）。

### 实验 D：用两份快照手工做 diff（理解 M1 的雏形）

**步骤 D1**：修改 PATH 后拍第二份快照。

```bash
PATH="/custom/lab/bin:$PATH" node bin/envfp.js capture --out "$LAB/fp3.json" >/dev/null 2>&1
node -e "const fs=require('fs'),a=JSON.parse(fs.readFileSync(process.argv[1])),b=JSON.parse(fs.readFileSync(process.argv[2]));console.log(JSON.stringify({aPathCount:a.path.length,bPathCount:b.path.length,added:b.path.filter(x=>!a.path.includes(x))},null,2))" "$LAB/fp.json" "$LAB/fp3.json"
```

**预期**：`bPathCount` 比 `aPathCount` 多 1，`added` 包含 `/custom/lab/bin`。这就是 `diff` 子命令要做的事——但当前 M0 未实现 diff，只能手工比对。

### 实验 E：认识 timeout（可选进阶）

**步骤 E1**：工具采集单个版本命令的超时上限是 3000ms（README.md:76）。超时会标 `status=timeout`，不中断其他工具。本次项目已用真实挂起子进程补测验证：700ms 阈值下无限挂起命令标 `timeout`，同一命令 3000ms 阈值下标 `ok`，且超时后子进程被终止、无孤儿残留。

这里不做破坏性实验（不会真的挂起你的机器）。理解要点即可：`ok` / `missing` / `timeout` / `error` 四态中，只有 `ok` 有版本字符串，其余三态版本为空（README.md:63-77）。

## 3. 排错清单

| 现象 | 原因 | 解决 |
| --- | --- | --- |
| `capture --help` 报未知参数 | 该工具无子命令 help | 直接运行 `node bin/envfp.js` 看用法 |
| docker 是 missing | 本机没装 docker | 正常，不影响退出码；装了再采集会变 ok |
| 第二次 capture 退出码 2 | 目标文件已存在 | 换新路径，或自行移走旧文件 |
| 快照里 PATH 很长 | 采集了完整 PATH 并做了规范化（去空项、展开 ~、去重保序） | 正常，见 README.md:60 |

## 4. 清理

```bash
rm -rf "$LAB"
cd "E:/Tools/tool-ideas"
git status --short    # 应为空——实验未改动项目文件
```

## 5. 边界与诚实声明

- M0 只实现 `capture`；`diff` 子命令、`--anonymous` 参数、M1–M3 均未实现（README.md:89-96）。实验 D 是手工 diff，不是工具功能。
- 快照不含配置内容差异，只反映"装了什么版本"（TECH.md §11）。
- `host` 字段是主机名，匿名化属于 M1，当前会原样写入——分享快照前留意。
- 不做自动安装或修复，避免不可逆操作。

## 6. 资料来源

- `env-fingerprint/README.md:16-37`：命令、退出码、七字段快照。
- `env-fingerprint/README.md:63-85`：ToolEntry 四 status 与安全边界。
- `env-fingerprint/README.md:89-96`：已知限制（未实现项）。
- `env-fingerprint/PROMPT.md`、`env-fingerprint/TECH.md`：规格源。
- 本次实跑：2026-12-02，Node v22.22.2，输出原文见步骤 A1 / A2 / B1。
