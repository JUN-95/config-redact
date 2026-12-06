# config-redact · 配置脱敏器

本地识别配置文件中的敏感字段并遮盖，保留结构供贴工单、写文档、发截图。不上传、不联网、不自动修改用户文件。

> 当前实现为 **M3**：五种格式（`.env` / `.json` / `.yaml` / `.yml` / `.toml`）、键名 + 值特征规则、K8s Secret 特化、批量目录模式，以及可复用的规则集 API（长文本片段扫描，供 `log-timeline` 等工具调用）。`--dry-run` 的安全摘要是最终形态，不输出可 patch 的标准 unified diff。详见「已知限制」。

## 1. 环境与安装

- Node.js 18+（已在 Node 22 验证）。
- 零运行时依赖，无需 `npm install`。
- 在本目录直接运行：

```bash
node bin/redact.js <command> [options]
```

## 2. 当前范围（M3）

### 2.1 格式

- `.env`、`.json`、`.yaml`、`.yml`、`.toml`，按扩展名选择解析器，未知扩展名直接拒绝。
- YAML/TOML 为零依赖结构遍历：保留常见缩进、键序、行内注释、引号与 TOML 表头；锚点、别名、合并键、块标量等复杂语法原样保留并在 `warnings` 记 `comment-dropped`，不做结构转换。
- YAML 空值行（`key: ""` / `key:` 且无子块）与无冒号的文档标记 `---` / `...` 放行：前者记 `empty-value` warning，后者不记 `no-colon`，与 `.env` 口径一致。

### 2.2 规则

- 键名关键词（M0）：`password` / `secret` / `token` / `key` / `credential` / `private`，大小写不敏感，按分隔符与 camelCase 分词后做完整段匹配（`monkey`、`keyring_label` 不误报）。
- 值特征（M1）：AWS `AKIA` 访问键、`sk-` 密钥、`ghp_` token、长 base64、**URI 连接串 userinfo 口令**。
- `matchBy` 取 `key` / `value` / `both`；键名与值规则同时命中时按键名整值遮盖优先。
- URI 口令只遮口令片段，保留 scheme、user、host、端口与路径。
- **K8s Secret（M2）**：仅 YAML/JSON manifest 的顶层 `kind: Secret` 触发，其 `data` / `stringData` 段下**所有字段强制整值遮盖**，键名不敏感也遮（`matchBy='secret'`）；`data` 的 base64 值不解码、整值遮盖。`ConfigMap` 等其他 kind 的 `data` 继续按键名/值规则判断，不误遮普通配置。多文档 YAML 按文档粒度识别，仅 Secret 文档强制。
- 空值行不遮盖：真实模板中 `K8S_API_TOKEN: ""`（in-cluster 留空）原样保留并记 `empty-value` warning。

### 2.3 掩码与幂等

- 固定 8 个星号 `********`，保持字符串类型；`.env` 保留注释、缩进、引号风格与行尾空白，JSON 保留键序与缩进。
- 对已脱敏文件再运行一次，五种格式均输出字节一致。

### 2.4 可复用规则集（M3）

- `src/rulekit.js` 提供长文本片段扫描与遮盖 API，供 `log-timeline --redact` 等工具调用；规则定义以 `src/rules.js` 为单一来源。命令示例见 §3.4。

## 3. 命令

### 3.1 只读扫描

```bash
node bin/redact.js scan <file> --format json
node bin/redact.js scan <file> --format table
node bin/redact.js scan <file> --format json --show-original
```

- `json` 输出：`{ file, format, findings: [{ path, line, key, matchBy }], count, warnings }`。
- `table` 输出：人读表，含 `PATH / LINE / KEY / MATCH`。
- 默认**不输出原值**；`findings` 内部的 `value` 与 `span` 均为非枚举属性，不会进入 JSON 序列化。
- `--show-original` **仅 scan 可用**，启用时 stderr 会打印敏感警告；请勿把输出重定向到日志或共享位置。

有命中时退出码为 `1`，无命中为 `0`。

### 3.1.1 目录批量扫描（M2）

```bash
# 扫描目录下所有支持扩展名的文件（不递归子目录）
node bin/redact.js scan <dir> --format json
node bin/redact.js scan <dir> --format table
```

- `json` 输出：`{ dir, files: [{ file, format, findings, count, warnings }], failures: [{ file, reason }], summary: { total, withFindings, failed } }`。
- 只枚举顶层已知扩展名的普通文件；未知扩展名与子目录跳过，不递归。
- 单文件格式错误记入 `failures`（`reason` 仅错误码，不含文件片段），**不整批中止**，其余文件继续处理。
- 有命中退出 `1`；无命中但有失败退出 `2`；全干净退出 `0`。

### 3.2 生成脱敏结果

```bash
# 只输出差异摘要，不写任何文件
node bin/redact.js apply <file> --dry-run

# 写到新路径；目标已存在时拒绝覆盖
node bin/redact.js apply <file> --out <redacted-file>

# 显式允许覆盖已存在的目标
node bin/redact.js apply <file> --out <redacted-file> --force
```

- `--dry-run` 输出逐行 `-/+` 摘要；原始侧命中值统一显示为 `[REDACTED]`，因此**差异中不会出现原值**。
- `--out` 写目标文件；原文件始终不变。
- 必须显式给 `--out` 或 `--dry-run`，否则拒绝（禁止默认写回原文件）。
- `apply` 传 `--show-original` 会被拒绝（退出码 2）。

成功写入或 dry-run 成功时退出码为 `0`。

### 3.2.1 目录批量应用（M2）

```bash
# 逐文件渲染到输出目录的同名文件；源文件保持不变
node bin/redact.js apply <dir> --out <redacted-dir>

# 只输出逐文件安全摘要，不写任何文件
node bin/redact.js apply <dir> --dry-run

# 目标文件已存在时显式覆盖
node bin/redact.js apply <dir> --out <redacted-dir> --force
```

- 目录模式必须显式 `--out <目录>` 或 `--dry-run`；无 `--out` 时拒绝（退出码 2），且**不创建输出目录**。
- `--out` 不能等于源目录，防止写回源文件。
- 目标同名文件已存在且无 `--force` 时，该文件记入 `failures`（`output-exists`），**不覆盖**，其余文件继续。
- `--dry-run` 输出逐文件安全摘要与汇总，不创建输出目录；findings 原值仍不进入 stdout。
- 输出结构：`{ dir, out, dryRun, files: [{ file, format, count, warnings }], failures, summary: { total, withFindings, failed, written } }`。
- 退出码：有命中 `1`；无命中有失败 `2`；全干净或 dry-run 成功 `0`。

### 3.3 查看规则集

```bash
node bin/redact.js rules --list
```

输出键名规则 + 值规则的全集 `{ rules: [{ type, pattern, flags, severity, note }], count }`（当前 11 条），退出码 `0`。

### 3.4 可复用规则集 API（M3，供 log-timeline 等工具调用）

```js
const rulekit = require('./src/rulekit');

rulekit.listRuleMeta();          // 规则元数据，与 rules.listAllRules() 一致
rulekit.scanText(longLine);      // { matched, hits: [{ type, pattern, severity, span }] }
rulekit.maskText(longLine);      // { text, hits }：只遮命中片段，保留上下文
```

- `scanText` 在长文本（如日志行）中做**片段扫描**：命中片段的 `span: { start, end }` 是原文绝对偏移；`span` 为非枚举属性，不进入 JSON 序列化，不输出原值。
- `maskText` 按 `span` 用固定 8 星遮盖命中片段，片段外的原文（时间戳、trace id、缩进等）保留；幂等。
- 规则定义以 `src/rules.js` 为**单一来源**；`rulekit` 不复制规则、不加载远程规则、不外泄 matcher。
- 整值规则在片段扫描时会去掉首尾锚点以适配长文本；URI 口令仍只遮口令片段，保留 scheme/user/host。
- 已知限制：长 base64 规则保守过遮（见「已知限制」）；该 API 是**程序接口**，不是 CLI 子命令。

## 4. 退出码

| 码 | 含义 |
| --- | --- |
| `0` | 成功（apply / rules、dry-run，或 scan 无命中） |
| `1` | 有命中（只读结果或批量已处理，非错误） |
| `2` | 输入或环境错误（未知扩展名、解析失败、缺参、拒绝覆盖、批量无命中但有失败等） |

目录批量在有命中时优先返回 `1`（命中即需人工处理）；无命中但有失败返回 `2`。警告与错误一律走 stderr；stdout 只输出结构化结果或 diff 摘要。

## 5. 失败处置

| 场景 | 处置 |
| --- | --- |
| 未知扩展名 / 二进制 | 拒绝，提示支持 `.env` / `.json` / `.yaml` / `.yml` / `.toml` |
| JSON 解析失败 | 整文件拒绝，不产出部分脱敏结果 |
| YAML/TOML 复杂语法（锚点/别名/合并键/块标量） | 原样保留，在 `warnings` 标记 `comment-dropped` |
| `--out` 目标已存在且无 `--force` | 拒绝覆盖，目标内容不变 |
| apply 缺 `--out` 且非 `--dry-run` | 拒绝，提示必须显式指定 |
| apply 传 `--show-original` | 拒绝，提示仅 scan 可用 |
| `.env` 空值行 / 无 `=` 行 | 放行并在 `warnings` 标记 `empty-value` / `no-equals` |
| YAML 空值行 / `---` 文档标记 | 空值放行并记 `empty-value`；`---` / `...` 结构标记不记 `no-colon` |
| 目录批量单文件格式错误 | 记入 `failures`，继续处理其余文件，汇总上报 |
| 目录 apply 目标同名文件已存在且无 `--force` | 该文件记 `output-exists` 失败，不覆盖，其余继续 |
| 目录 apply 无 `--out` 或 `--out` 等于源目录 | 拒绝（退出码 2），不创建输出目录、不写回源文件 |

## 6. 安全边界

- 默认不输出原值；`--show-original` 仅 scan 且带 stderr 警告。
- 本地处理，不上传、不调用外部 API、不加载远程规则。
- 不自动修改用户文件；写操作必须显式 `--out`，且默认拒绝覆盖。
- 目录批量失败原因只写错误码，不回显文件内容或原值；输出目录必须是独立目录。
- 用 stdout 重定向保存结果可能被日志采集，建议使用 `--out`。
- 掩码只表示"已遮盖"，不代表值无效；工具不判断密钥真伪。

## 7. 已知限制

- YAML/TOML 是零依赖结构遍历而非完整规范解析；只覆盖常见缩进映射、序列与 TOML 表头。复杂语法原样保留并标记，不转换、不脱敏其中的键。
- K8s Secret 识别依赖顶层 `kind: Secret` 的常见写法；`data` 的 base64 值**不解码**、整值遮盖。本地未找到 `data:` base64 真实样本，该分支仅由合成样本验证（见 `LAB.md`），不声称真实证据。
- 目录批量只枚举顶层已知扩展名普通文件，不递归子目录；`.txt` 等未知文件跳过。
- 长 base64 规则按字符集与长度判定，32 位纯十六进制串（如 MD5）会被**保守过遮**；安全优先，宁可多遮。
- 键名按完整分词匹配，复数段不视为命中：`api_key` 会命中，`api_keys` / `tokens` 不会（值特征规则仍可命中其值）。
- URI 口令规则按 `scheme://user:password@host` 识别；口令含 `@` 或空白的写法不支持，会按整值规则处理或跳过。
- `--dry-run` 的逐行 `-/+` 摘要是**最终形态**，不是标准 unified diff，不可直接作为 patch 应用；原始侧命中值统一显示 `[REDACTED]`。
- `.env` 输出会把行尾统一为 LF；JSON 会按检测到的缩进重新序列化，键序保留，极端混用缩进可能被规范化。
- 无法识别所有可能的密钥，也无法判断一个看起来像密钥的值是否真的有效。
- 不处理二进制文件与压缩包内的配置。
- M3 片段扫描 API 的证据边界：本机真实日志 122 文件 / 321015 行的凭据形态命中为 **0**，M3 的启动依据是设计需求（`log-timeline/TECH.md` §8）与技术缺口（整值匹配无法扫描长文本片段），**不是真实凭据命中证据**；端到端验证以真实日志为宿主、注入明显占位串（合成样本，非真实泄露）。未实现 `log-timeline` 本体或其 `--redact` CLI。

## 8. 验证

```bash
npm run check        # 全部源文件语法检查
npm test             # node --test，76 条断言（M0 25 + M1 18 + M2 18 + M3 15）全绿
```

分享测试日志时建议过滤用例名（部分用例名含示例密钥串），只保留计数与结论。

## 9. 路线图

| 阶段 | 范围 |
| --- | --- |
| M0 | `.env` + JSON，键名规则 |
| M1 | YAML / TOML + 值特征规则（含 URI 口令片段遮盖）；安全摘要定为终态 |
| M2 | K8s Secret 特化规则 + 批量目录模式 + YAML 空值/`---` 缺口修复 |
| M3（当前） | 可复用规则集 API（长文本片段扫描）；不实现 `log-timeline` 本体 |

后续阶段必须在前一阶段有真实使用证据后才启动。M3 的真实日志凭据命中为 0，按用户裁决以「合成注入 + 真实存量」补证据，详见 `Plan/12`。
