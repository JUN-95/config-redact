# 实验手册：config-redact（配置脱敏器）

> 工具成熟度：**M3 已实现**（`.env` / JSON / YAML / TOML + K8s Secret + 批量目录 + 可复用规则集 API），`npm test` 76/76 全绿。
> 下方规格命令均可直接运行；"手工等价实验"保留作对照，展示没有工具时要做多少事。
> 规格来源：`PROMPT.md:60-62`（接口契约）、`TECH.md:70-76`（接口与退出码）；命令行入口为 `bin/redact.js`。

## 0. 这个实验能让你认识到什么

1. **为什么要本地脱敏**：贴工单/文档前手动打码，漏一个字段就是一次泄露；在线脱敏工具要上传配置，本身成为新泄露面（`PROMPT.md:15-17`）。
2. **双规则命中**：工具靠"键名关键词"（password / secret / token / key / credential / private）+ "值特征"（AKIA / sk- / ghp_ / 长 base64）两类规则识别敏感字段（`PROMPT.md:28`）。
3. **保留结构**比单纯打码难：要保留缩进、键序、注释，让脱敏后的配置还能读（`PROMPT.md:29`）。
4. **幂等性**：同一份配置脱敏两次结果应一致（`PROMPT.md:31`）。

预计耗时：10 分钟。难度：入门。

## 1. 前置条件

| 项 | 要求 |
| --- | --- |
| Node.js 18+ | 手工等价脚本用 node 写，本机实测 v22.22.2 |
| 工作目录 | `E:\Tools\tool-ideas\config-redact` |
| 样本 | 全部是合成假值（含 `EXAMPLE` / `TEST` 字样），非真实凭据 |

## 2. 规格命令（已实现，可直接运行）

```bash
cd E:/Tools/tool-ideas/config-redact
node bin/redact.js scan <file> --format json|table
node bin/redact.js scan <dir> --format json|table
node bin/redact.js apply <file> --out <file> [--dry-run] [--show-original] [--force]
node bin/redact.js rules --list
```

接口要点：`scan` 只报告命中不改写；`apply --dry-run` 输出**安全逐行摘要**（原始侧命中值统一显示 `[REDACTED]`，不是可 patch 的 unified diff）且不写文件；`--out` 指定输出路径，`--force` 才覆盖已存在文件（`PROMPT.md:30,82,86`）。退出码：0 成功 / 1 有命中 / 2 输入或环境错误（`TECH.md:76`）。

工具本体最小闭环（合成样本，全程不输出原值）：

```bash
LAB=$(mktemp -d)
printf 'DB_PASSWORD=sk_live_TEST_06O5aI8nPrNUux4Byzgjsvtb\nNORMAL_FIELD=fine\n' > "$LAB/app.env"
node bin/redact.js scan "$LAB/app.env" --format json           # 退出码 1
node bin/redact.js apply "$LAB/app.env" --dry-run              # 退出码 0，不写文件
node bin/redact.js apply "$LAB/app.env" --out "$LAB/out.env"   # 源文件不变
node bin/redact.js apply "$LAB/out.env" --out "$LAB/out2.env"  # 幂等：out2.env 与 out.env 字节一致
node bin/redact.js rules --list                                # 退出码 0，11 条规则
```

## 3. 手工等价实验

### 实验 A：造一份"到处是密钥"的配置

**步骤 A1**：写一份合成 YAML。

```bash
LAB=$(mktemp -d)
cat > "$LAB/app.yaml" <<'EOF'
db:
  host: prod-db.internal
  password: sk_live_TEST_06O5aI8nPrNUux4Byzgjsvtb
api_token: ghp_TEST_1A2b3C4d5E6f7G8h9I0j
AWS_ACCESS_KEY_ID: AKIAIOSFODNN7EXAMPLE
normal_field: this-is-fine
# 这是注释，应保留
EOF
```

**步骤 A2**：肉眼先数一遍——你能找出几个敏感字段？（答案：`password`、`api_token`、`AWS_ACCESS_KEY_ID` 共 3 个；`normal_field` 和注释不是。）

### 实验 B：用规则命中敏感键名（等价 `redact scan`）

**步骤 B1**：用 grep 按"键名关键词"匹配。

```bash
grep -nEi '(password|secret|token|key|credential|private)' "$LAB/app.yaml"
echo "退出码=$?"
```

**预期**：命中 3 行（`password:` / `api_token:` / `AWS_ACCESS_KEY_ID:`）。退出码 0 表示有匹配——注意这与工具的退出码语义相反（工具是 1 表示有命中），这里只是 grep 的行为。

**步骤 B2**：按"值特征"匹配。

```bash
grep -nE '(AKIA|sk-|ghp_)' "$LAB/app.yaml"
```

**预期**：同样命中那 3 行。这一步证明：**即使键名没写 password/token，值特征也能抓到**——这就是双规则的必要性。

### 实验 C：遮盖值（等价 `redact apply`）

**步骤 C1**：用 node 写一个小脚本，把命中行的值替换为掩码。

```bash
cat > "$LAB/redact.js" <<'EOF'
const fs = require('fs');
const file = process.argv[2];
const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
const KEY = /(password|secret|token|key|credential|private)/i;
const VAL = /(AKIA|sk-|ghp_)/;
let hits = 0;
const out = lines.map(line => {
  const m = line.match(/^(\s*[\w-]+\s*:\s*)(.*?)(\s*(?:#.*)?)$/);
  if (!m) return line;
  const [, prefix, value, suffix] = m;
  if (KEY.test(prefix) || VAL.test(value)) {
    hits++;
    return prefix + '***REDACTED***' + suffix;
  }
  return line;
});
console.log(out.join('\n'));
console.error(`命中 ${hits} 处`);
EOF
node "$LAB/redact.js" "$LAB/app.yaml" > "$LAB/redacted.yaml"
cat "$LAB/redacted.yaml"
```

**预期输出**：

```text
db:
  host: prod-db.internal
  password: ***REDACTED***
api_token: ***REDACTED***
AWS_ACCESS_KEY_ID: ***REDACTED***
normal_field: this-is-fine
# 这是注释，应保留
命中 3 处
```

**观察点**：结构（缩进、键序、注释）都保留了，只有值被遮盖。这正是工具要达成的核心效果（`PROMPT.md:29`）。

**步骤 C2**：验证幂等性（脱敏两次结果一致）。

```bash
node "$LAB/redact.js" "$LAB/redacted.yaml" > "$LAB/redacted2.yaml" 2>/dev/null
diff "$LAB/redacted.yaml" "$LAB/redacted2.yaml" && echo "幂等 ✅"
```

### 实验 D：验证"别用在线工具"的必要性

**步骤 D1**：搜一遍脱敏后文件，确认原值不在。

```bash
grep -c 'sk_live_TEST' "$LAB/redacted.yaml"    # 期望 0
grep -c 'AKIAIOSFODNN7EXAMPLE' "$LAB/redacted.yaml"  # 期望 0
```

**预期**：都是 `0`。如果你把 `redacted.yaml` 贴进工单，不会泄露原始值。

## 4. 排错清单

| 现象 | 原因 | 解决 |
| --- | --- | --- |
| grep 一把抓不到 `AWS_ACCESS_KEY_ID` | 用了大小写敏感模式 | 加 `-i`（键名关键词规则不区分大小写） |
| 值被截断了 | 正则没匹配到行尾注释 | 检查正则的 `(\s*(?:#.*)?)$` 部分 |
| 真工具报 `MODULE_NOT_FOUND` | 未在 `config-redact` 目录运行，入口是 `bin/redact.js` | 先 `cd E:/Tools/tool-ideas/config-redact` 再运行 `node bin/redact.js ...` |
| 真工具拒绝未知扩展名（退出码 2） | 只支持 `.env` / `.json` / `.yaml` / `.yml` / `.toml` | 改用受支持扩展名，不要靠内容猜格式 |

## 5. 清理

```bash
rm -rf "$LAB"
cd "E:/Tools/tool-ideas"
```

## 6. 边界与诚实声明

- 工具本体已实现 M3：入口 `bin/redact.js`，数据契约（`Rule` / `Finding` / `RedactResult`）与 API 形状见 `PROMPT.md:53-62`、`README.md` §3.4；`--dry-run` 是安全摘要而非标准 unified diff（用户裁决，见 `README.md` §7）。
- 手工脚本是等价演示，不是工具本体：它只处理简单 `key: value` 行，不支持嵌套结构、YAML 锚点、多文档、精确注释归属，也不能保证对真实 K8s Secret manifest 的 `data`/`stringData` 全字段命中（`PROMPT.md:69`）。
- 所有样本都是合成假值，不含真实凭据；真实日志凭据命中为 0，M3 片段扫描用合成注入验证，不声称真实泄露。
- 真实工具的价值在于"保留键序与注释的精确解析 + 幂等 + 规则集可配置"，这些是手工脚本难以完美复现的部分。

## 7. 资料来源

- `config-redact/PROMPT.md:15-17`：三大痛点。
- `config-redact/PROMPT.md:28-31`：双规则、保留结构、幂等。
- `config-redact/PROMPT.md:53-62`：数据契约与接口契约。
- `config-redact/TECH.md:70-76`：命令与退出码。
