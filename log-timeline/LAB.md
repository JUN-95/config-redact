# 实验手册：logline（多服务日志时间线对齐）

> 工具成熟度：**未实现**。本目录目前只有 `PROMPT.md` / `TECH.md` 规格，没有可执行代码。
> 下方"规格命令"区块的命令**仅作设计展示，不可运行**；真正能跑的是"手工等价实验"。
> 规格来源：`PROMPT.md:59-61`（接口契约）、`TECH.md:69-71`（退出码）。

## 0. 这个实验能让你认识到什么

1. **跨服务排查的认知负担**：要在多个日志文件间来回对照时间戳，还要手工对齐不同格式与时区（`PROMPT.md:15-16`）。
2. **时间归一是核心**：ISO 8601 与 epoch、UTC 与 `+08:00` 混排，必须归一到同一时区再排序（`PROMPT.md:28`）。
3. **trace id 分组**：同一请求的日志散落在不同服务，按 trace id 过滤能串成一条链（`PROMPT.md:59`）。
4. **坏行不丢弃**：无法解析时间戳的行单独列出，标 `tsStatus=unknown`（`PROMPT.md:31,78`）。

预计耗时：12 分钟。难度：入门。

## 1. 前置条件

| 项 | 要求 | 本机实测 |
| --- | --- | --- |
| Node.js 18+ | 手工等价脚本用 node 写 | ✅ v22.22.2 |
| 大文件 | 规格支持流式读取与总大小上限（`PROMPT.md:87`） | 样本是小文件 |

**注意**：工具名 `log-timeline`，CLI 命令名 `logline`（`PROMPT.md:59`）。规格明确"不提供交互式浏览，只产出静态文件"（`TECH.md:147`）。

## 2. 规格命令（设计展示，尚未实现，不可运行）

```bash
# 来自 PROMPT.md:59-61，当前没有实现
logline svc-a.log svc-b.log --from 2026-12-01T10:00:00Z --to 2026-12-01T11:00:00Z --format md
logline api.log worker.log --trace abc123 --timezone +08:00 --format csv
```

退出码：`0` = 成功；`1` = 全部行无法解析；`2` = 文件不存在（`PROMPT.md:61`）。注意退出码 1 是"全部失败"才触发，部分坏行仍退出 0。

## 3. 手工等价实验

### 实验 A：造两份"时间对不上"的日志

**步骤 A1**：写一份 JSON Lines（UTC 与 `+08:00` 混排）。

```bash
LAB=$(mktemp -d)
cat > "$LAB/svc-a.log" <<'EOF'
{"ts":"2026-12-01T10:00:05Z","service":"api","level":"INFO","traceId":"abc123","message":"recv request"}
{"ts":"2026-12-01T10:00:07+08:00","service":"api","level":"WARN","traceId":"abc123","message":"slow query"}
{"ts":"2026-12-01T10:00:09Z","service":"api","level":"INFO","traceId":"xyz999","message":"other trace"}
EOF
```

**步骤 A2**：写一份纯文本日志（epoch 秒）+ 一行坏行。

```bash
cat > "$LAB/svc-b.log" <<'EOF'
1796119206 worker INFO traceId=abc123 message=job started
this is a bad line with no timestamp
1796119210 worker ERROR traceId=abc123 message=job failed
EOF
```

（epoch 值用 `date -u -d '2026-12-01T10:00:06Z' +%s` 得到 `1796119206`；不要手算——手算极易写成 2025 年。本次编写时就踩过这个坑：`1764583206` 实为 2025-12-01。）

**观察点**：`+08:00` 那条实际是 UTC 的 02:00:07，比 `10:00:05Z` 早 8 小时——如果不归一时区直接按字符串排序，顺序会完全错乱。这就是工具的核心价值。

### 实验 B：时间归一 + 排序（等价 `logline --format md`）

**步骤 B1**：跑合并脚本。

```bash
cat > "$LAB/timeline.js" <<'EOF'
const fs = require('fs');
const entries = [];
const bad = [];
for (const file of process.argv.slice(2)) {
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  lines.forEach((line, i) => {
    if (!line.trim()) return;
    let ts = null, service = '', level = '', traceId = '', message = '';
    if (line.trim().startsWith('{')) {
      try {
        const o = JSON.parse(line);
        ts = Date.parse(o.ts); service = o.service; level = o.level; traceId = o.traceId; message = o.message;
      } catch { bad.push({file, line: i+1, raw: line}); return; }
    } else {
      const m = line.match(/^(\d{10})\s+(\S+)\s+(\S+)\s+traceId=(\S+)\s+message=(.*)$/);
      if (m) { ts = Number(m[1])*1000; service = m[2]; level = m[3]; traceId = m[4]; message = m[5]; }
      else { bad.push({file, line: i+1, raw: line}); return; }
    }
    if (!Number.isFinite(ts)) { bad.push({file, line: i+1, raw: line}); return; }
    entries.push({ts: new Date(ts).toISOString(), service, level, traceId, message, source: file, line: i+1});
  });
}
entries.sort((a,b)=>Date.parse(a.ts)-Date.parse(b.ts));
console.log('| 时间(UTC) | 服务 | 级别 | trace | 消息 |');
console.log('| --- | --- | --- | --- | --- |');
for (const e of entries) console.log(`| ${e.ts} | ${e.service} | ${e.level} | ${e.traceId} | ${e.message} |`);
if (bad.length) {
  console.log('\n## 无法解析时间戳的行（tsStatus=unknown）\n');
  for (const b of bad) console.log(`- ${b.file}:${b.line} ${b.raw}`);
}
process.exit(entries.length ? 0 : 1);
EOF
node "$LAB/timeline.js" "$LAB/svc-a.log" "$LAB/svc-b.log"; echo "退出码=$?"
```

**预期输出**（要点）：

```text
| 时间(UTC) | 服务 | 级别 | trace | 消息 |
| --- | --- | --- | --- | --- |
| 2026-12-01T02:00:07.000Z | api | WARN | abc123 | slow query |
| 2026-12-01T10:00:05.000Z | api | INFO | abc123 | recv request |
| 2026-12-01T10:00:06.000Z | worker | INFO | abc123 | job started |
| 2026-12-01T10:00:09.000Z | api | INFO | xyz999 | other trace |
| 2026-12-01T10:00:10.000Z | worker | ERROR | abc123 | job failed |

## 无法解析时间戳的行（tsStatus=unknown）

- <临时目录>/svc-b.log:2 this is a bad line with no timestamp
退出码=0
```

**观察点**：
- `+08:00` 那条排在最前面（02:00:07Z），证明时区归一生效。
- 坏行没有丢弃，单独列在 unknown 区，且部分坏行不影响退出码 0（`PROMPT.md:61,78`）。

### 实验 C：按 trace id 过滤（等价 `--trace abc123`）

**步骤 C1**：加一个 trace 过滤参数。

```bash
node "$LAB/timeline.js" "$LAB/svc-a.log" "$LAB/svc-b.log" | grep 'abc123' | grep '^|'
```

**预期**：只输出 4 行 abc123 的记录，`xyz999` 那条被过滤掉。这就是 `--trace` 分组的效果。

### 实验 D：理解"全部失败"的退出码 1

**步骤 D1**：只喂一份全是坏行的日志。

```bash
printf 'bad line one\nbad line two\n' > "$LAB/all-bad.log"
node "$LAB/timeline.js" "$LAB/all-bad.log" | grep -E '无法解析|退出码'; echo "管道退出码=${PIPESTATUS[0]}"
```

**预期**：工具脚本 `process.exit(1)` 因为没有有效 entry。真实工具此时输出诊断清单而非空结果（`PROMPT.md:81`）。

## 4. 排错清单

| 现象 | 原因 | 解决 |
| --- | --- | --- |
| `logline` 命令不存在 | 工具未实现 | 用手工脚本；等实现后再跑规格命令 |
| 时间顺序看着不对 | 时区没归一 | 用 `Date.parse` / `toISOString` 统一到 UTC |
| epoch 时间解析成 1970 | 秒没乘 1000 | JS Date 用毫秒；脚本里已 `*1000` |
| 退出码 1 以为出错 | 1 = 全部行无法解析 | 见 `PROMPT.md:61`；部分坏行是退出 0 |

## 5. 清理

```bash
rm -rf "$LAB"
cd "E:/Tools/tool-ideas"
```

## 6. 边界与诚实声明

- `logline` 命令、`Entry` / `Timeline` 数据契约全部来自规格，**当前没有实现**（`PROMPT.md:53-62`）。
- 手工脚本是全量载入简单排序；真实工具用流式多路归并 + 小顶堆，支持"两个各 10 万行不爆内存"（`PROMPT.md:69,99`）。
- 纯文本正则需为每种日志手工配置——脚本内置了一种格式，真实工具也是"每种日志手工配置一次"（`TECH.md:145`）。
- 不做跨服务时钟偏移自动校准（`TECH.md:146`）；`--redact` 复用 config-redact 规则但规格未定义调用方式（`PROMPT.md:85`）。
- 样本是合成日志，不含真实业务数据。

## 7. 资料来源

- `log-timeline/PROMPT.md:15-17`：跨服务排查痛点。
- `log-timeline/PROMPT.md:27-31`：输入格式、归一、过滤、坏行处理。
- `log-timeline/PROMPT.md:53-62`：数据契约与接口契约。
- `log-timeline/PROMPT.md:69,78-81,99`：归并、unknown、全部失败退出码、大文件。
- `log-timeline/TECH.md:69-71,145-147`：退出码、正则配置、静态产出边界。
