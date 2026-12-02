# 实验手册：envdrift（环境变量漂移检测器）

> 工具成熟度：**已实现**（Wave 1–3 + M3 来源插件化，测试 62/62）。本实验的命令可真实运行。
> 规格来源：`PROMPT.md`（任务书）/ `TECH.md`（技术设计）；命令取自 `README.md:16-41`。

## 0. 这个实验能让你认识到什么

1. **漂移的三种形态**：同一个变量在 `.env`、CI 配置、云环境三处，可能缺失、多余或值不同。
2. **cloud 基准判定**：工具以云环境为准——云里没有但本地有是 `extra`，云里有本地没有是 `missing`，两边值不同是 `value-diff`，一致是 `ok`（来源：README.md:70-77）。
3. **零上传的密钥安全**：报告只输出键名和 SHA-256 前 8 位，即使 `--show-values` 也强制掩码敏感键。你会亲眼看到完整密码搜不到。
4. **CI 门禁用法**：`check` 子命令输出可直接贴 PR 的 markdown，有漂移时退出码 1，能直接当 CI 失败条件。
5. **来源插件化**：追加第 4 类 JSON 来源，表头会自动多一列，默认三方输出逐字不变。

预计耗时：10–15 分钟。难度：入门。

## 1. 前置条件

| 项 | 要求 | 本机实测 |
| --- | --- | --- |
| Node.js | 18+（实测 v22.22.2） | ✅ |
| 工作目录 | `E:\Tools\tool-ideas\env-drift` | 实验命令均在此目录执行 |
| 云 CLI | 不需要真实云账号，用一个输出 `KEY=VALUE` 的假命令代替 | ✅ 用 node 脚本模拟 |

**重要**：本文档所有临时文件放在系统临时目录，不污染项目。Windows 下用 here-doc（`cat > file <<'EOF'`）写多行文件；**不要用 `printf '...\n'`**——在 Git Bash 里 `\n` 会写成字面 `/n`，导致 YAML 缩进解析失败（这是本次编写文档时真实踩到的坑）。

## 2. 实验步骤

### 实验 A：造一份"故意漂移"的三方数据

**步骤 A1**：建临时目录并写入 `.env`（本地配置）。

```bash
LAB=$(mktemp -d)
cat > "$LAB/.env" <<'EOF'
DB_HOST=prod-db.internal
DB_PASSWORD=TEST_only_123
FEATURE_X=on
EOF
```

**步骤 A2**：写 CI 配置。注意 `DB_HOST` / `FEATURE_X` 在 `jobs.deploy.env` 下，`CI_STEP_KEY` 在 `steps[].env` 下，`command` 在 `steps[].with` 下——解析器只抽这三类块里的键名（来源：`src/sources/ci.js:46-61`）。

```bash
cat > "$LAB/ci.yml" <<'EOF'
name: deploy
jobs:
  deploy:
    runs-on: ubuntu-latest
    env:
      DB_HOST: prod-db.internal
      FEATURE_X: from-ci
    steps:
      - uses: actions/checkout@v4
      - name: Deploy
        with:
          command: deploy
        env:
          CI_STEP_KEY: step-value
EOF
```

**步骤 A3**：写一个假的云 CLI。它只往 stdout 打印 `KEY=VALUE`，模拟只读云命令。

```bash
cat > "$LAB/cloud.js" <<'EOF'
console.log("DB_HOST=prod-db.internal");
console.log("DB_PASSWORD=different_hash_value");
console.log("CLOUD_ONLY=1");
EOF
```

这份数据刻意制造了 4 类情况：
- `DB_HOST`：三处都在且值相同 → 应为 `ok`
- `DB_PASSWORD`：本地和云都有但值不同 → 应为 `value-diff`
- `FEATURE_X`：本地和 CI 有、云里没有 → 应为 `extra`
- `CLOUD_ONLY`：只有云里有 → 应为 `missing`
- `CI_STEP_KEY` / `command`：只有 CI 里有 → 应为 `extra`（CI 只提供键名，不提供值）

### 实验 B：跑 scan，读懂漂移表

**步骤 B1**：在 `env-drift` 目录执行表格报告。

```bash
cd "E:/Tools/tool-ideas/env-drift"
node bin/envdrift.js scan --local "$LAB/.env" --ci "$LAB/ci.yml" --cloud "node $LAB/cloud.js" --format table
echo "退出码=$?"
```

**预期输出**（本次实跑原文，2026-12-02）：

```text
STATUS      KEY                         ENV  CI   CLOUD  HASH
------------------------------------------------------------------------
extra       CI_STEP_KEY                 -    Y    -     
missing     CLOUD_ONLY                  -    -    Y     6b86b273
ok          DB_HOST                     Y    Y    Y     d2c9b270
value-diff  DB_PASSWORD                 Y    -    Y     a6a8bade
extra       FEATURE_X                   Y    Y    -     b8d31e85
extra       command                     -    Y    -     
------------------------------------------------------------------------
总计 6 项：extra=3 missing=1 ok=1 value-diff=1
退出码=1
```

**如何读这张表**：
- `ENV` / `CI` / `CLOUD` 三列是 presence 位图（`Y` 表示该来源有这个键名）。
- `HASH` 列是 SHA-256 前 8 位。只有 `DB_HOST` / `DB_PASSWORD` / `CLOUD_ONLY` 有值可哈希——CI 只给键名不给值，所以 CI-only 的键哈希为空。
- 退出码 1 = 存在漂移。这是设计契约，不是错误（README.md:43-49）。

**步骤 B2**：验证密钥没有泄露。

```bash
node bin/envdrift.js scan --local "$LAB/.env" --ci "$LAB/ci.yml" --cloud "node $LAB/cloud.js" --format json > "$LAB/out.json"
grep -c 'TEST_only_123' "$LAB/out.json"    # 期望 0
grep -c 'different_hash_value' "$LAB/out.json"  # 期望 0
```

**预期**：两个 `grep -c` 都输出 `0`。`.env` 里的密码和云命令里的密码都是明文输入，但报告里只有哈希前缀。

### 实验 C：CI 门禁模式 check

**步骤 C1**：输出 PR 评论 markdown。

```bash
node bin/envdrift.js check --local "$LAB/.env" --ci "$LAB/ci.yml" --cloud "node $LAB/cloud.js" --format markdown
echo "退出码=$?"
```

**预期输出**（本次实跑原文）：

```markdown
## envdrift 环境变量漂移检查

❌ 发现 5 项漂移。

统计：extra=3  missing=1  ok=1  value-diff=1

| 状态 | 变量 | env | ci | cloud | 哈希 |
| --- | --- | --- | --- | --- | --- |
| extra | CI_STEP_KEY | - | Y | - |  |
| missing | CLOUD_ONLY | - | - | Y | 6b86b273 |
| value-diff | DB_PASSWORD | Y | - | Y | a6a8bade |
| extra | FEATURE_X | Y | Y | - | b8d31e85 |
| extra | command | - | Y | - |  |

### 来源状态

- .env: ok
- ci.yml: ok
- cloud: ok

<!-- envdrift generated -->
退出码=1
```

**观察点**：markdown 只列非 `ok` 项（`DB_HOST` 不出现），且没有时间戳——同一份输入重复跑，输出逐字一致。这就是它能当 CI 门禁的原因。

**步骤 C2**：验证确定性（幂等）。

```bash
node bin/envdrift.js check --local "$LAB/.env" --ci "$LAB/ci.yml" --cloud "node $LAB/cloud.js" --format markdown > "$LAB/c1.md"
node bin/envdrift.js check --local "$LAB/.env" --ci "$LAB/ci.yml" --cloud "node $LAB/cloud.js" --format markdown > "$LAB/c2.md"
diff "$LAB/c1.md" "$LAB/c2.md" && echo "逐字一致 ✅"
```

### 实验 D：追加第 4 类来源（M3 插件化）

**步骤 D1**：写一份扁平 JSON（PaaS 常见的 env 导出格式）。

```bash
cat > "$LAB/config.json" <<'EOF'
{
  "DB_HOST": "prod-db.internal",
  "JSON_ONLY": "from-json"
}
EOF
```

**步骤 D2**：用 `--source json=...` 追加来源。

```bash
node bin/envdrift.js scan --local "$LAB/.env" --ci "$LAB/ci.yml" --cloud "node $LAB/cloud.js" --source json="$LAB/config.json" --format table
```

**预期**：表头从 `ENV CI CLOUD` 变为 `ENV CI CLOUD JSON`，新增 `JSON_ONLY`（`extra`）一行；`DB_HOST` 的 presence 多一个 `Y`。插件值不参与 value-diff 判定（来源：project_memory.md DEC-M3 系列）。

**步骤 D3**：验证未知来源类型被拒绝。

```bash
node bin/envdrift.js scan --local "$LAB/.env" --ci "$LAB/ci.yml" --cloud "node $LAB/cloud.js" --source bogus=x 2>&1
echo "退出码=$?"
```

**预期**：退出码 2，stderr 提示未知类型并列出可用类型（`env` / `ci` / `cloud` / `json`）。

## 3. 排错清单

| 现象 | 原因 | 解决 |
| --- | --- | --- |
| CI 列全是 `-`，键名一个都抽不到 | YAML 是用 `printf '\n'` 写的，换行成了字面 `/n`；或 env/with 块缩进不对 | 用 here-doc 重写；确认键名在 `env:` / `with:` 块下且比块头多缩进 |
| `--cloud` 报命令不存在 | 假云脚本路径含空格未加引号 | `--cloud "node \"$LAB/cloud.js\""` 整体加引号 |
| 退出码 1 以为是 bug | 1 = 有漂移，是正常契约 | 只看退出码 2 才是输入/环境错误 |
| 想看明文但看不到 | 敏感键强制掩码，即使 `--show-values` | 这是安全设计，不是故障（README.md:150-155） |

## 4. 清理

```bash
rm -rf "$LAB"
cd "E:/Tools/tool-ideas"
git status --short    # 应为空——实验没有改动项目文件
```

## 5. 边界与诚实声明

- 云 CLI 是本地 node 假命令，**没有连接任何真实云账号**，也没有网络请求。
- CI 解析器是极简缩进解析（`src/sources/ci.js:15-16` 的 `@decision`），不是通用 YAML 解析器；只抽 `env` / `with` 块的键名，不读值、不支持复杂表达式。
- CI 平台托管的密钥值无法读取，只能比对变量名是否存在（README.md:157-161）。
- 哈希前 8 位只用于快速比对，不是安全摘要的完整形式。

## 6. 资料来源

- `env-drift/README.md:16-49`：命令、退出码、status 判定表。
- `env-drift/src/sources/ci.js:46-61`：CI 键名抽取规则（env/with 块 + 缩进）。
- `env-drift/README.md:70-95`：cloud 基准 status、来源插件化。
- `env-drift/PROMPT.md`、`env-drift/TECH.md`：规格源。
- 本次实跑：2026-12-02，Node v22.22.2，输出原文见步骤 B1 / C1。
