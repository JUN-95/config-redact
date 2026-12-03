# config-redact · 配置脱敏器

本地识别配置文件中的敏感字段并遮盖，保留结构供贴工单、写文档、发截图。不上传、不联网、不自动修改用户文件。

> 当前实现为 **M0**：仅 `.env` + `.json`，仅键名关键词规则。YAML / TOML / K8s、值特征规则、标准 unified diff、批量目录均未在 M0 实现，详见「已知限制」。

## 1. 环境与安装

- Node.js 18+（已在 Node 22 验证）。
- 零运行时依赖，无需 `npm install`。
- 在本目录直接运行：

```bash
node bin/redact.js <command> [options]
```

## 2. 当前范围（M0）

- 格式：`.env`、`.json`（按扩展名选择解析器，未知扩展名直接拒绝）。
- 规则：键名关键词 `password` / `secret` / `token` / `key` / `credential` / `private`，大小写不敏感，按分隔符与 camelCase 分词后做完整段匹配（`monkey`、`keyring_label` 不误报）。
- 掩码：固定 8 个星号 `********`，保持字符串类型；`.env` 保留注释、缩进、引号风格与行尾空白，JSON 保留键序与缩进。
- 幂等：对已脱敏文件再运行一次，输出字节一致。

## 3. 命令

### 3.1 只读扫描

```bash
node bin/redact.js scan <file> --format json
node bin/redact.js scan <file> --format table
node bin/redact.js scan <file> --format json --show-original
```

- `json` 输出：`{ file, format, findings: [{ path, line, key, matchBy }], count, warnings }`。
- `table` 输出：人读表，含 `PATH / LINE / KEY / MATCH`。
- 默认**不输出原值**；`findings` 内部虽有 `value` 字段，渲染层已遮蔽。
- `--show-original` **仅 scan 可用**，启用时 stderr 会打印敏感警告；请勿把输出重定向到日志或共享位置。

有命中时退出码为 `1`，无命中为 `0`。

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

### 3.3 查看规则集

```bash
node bin/redact.js rules --list
```

输出 `{ rules: [{ type, pattern, flags, severity, note }], count }`，退出码 `0`。

## 4. 退出码

| 码 | 含义 |
| --- | --- |
| `0` | 成功（apply / rules，或 scan 无命中） |
| `1` | scan 有命中（只读结果，非错误） |
| `2` | 输入或环境错误（未知扩展名、解析失败、缺参、拒绝覆盖等） |

警告与错误一律走 stderr；stdout 只输出结构化结果或 diff 摘要。

## 5. 失败处置

| 场景 | 处置 |
| --- | --- |
| 未知扩展名 / 二进制 | 拒绝，提示 M0 仅支持 `.env` / `.json` |
| JSON 解析失败 | 整文件拒绝，不产出部分脱敏结果 |
| `--out` 目标已存在且无 `--force` | 拒绝覆盖，目标内容不变 |
| apply 缺 `--out` 且非 `--dry-run` | 拒绝，提示必须显式指定 |
| apply 传 `--show-original` | 拒绝，提示仅 scan 可用 |
| `.env` 空值行 / 无 `=` 行 | 放行并在 `warnings` 标记 `empty-value` / `no-equals` |

## 6. 安全边界

- 默认不输出原值；`--show-original` 仅 scan 且带 stderr 警告。
- 本地处理，不上传、不调用外部 API、不加载远程规则。
- 不自动修改用户文件；写操作必须显式 `--out`，且默认拒绝覆盖。
- 用 stdout 重定向保存结果可能被日志采集，建议使用 `--out`。
- 掩码只表示"已遮盖"，不代表值无效；工具不判断密钥真伪。

## 7. 已知限制

- M0 不支持 YAML / TOML / K8s Secret manifest；相关实验见 `LAB.md` 的手工等价命令。
- M0 不含值特征规则（`AKIA` / `sk-` / `ghp_` / 长 base64）；只有键名命中才遮盖。
- 键名按完整分词匹配，复数段不视为命中：`api_key` 会命中，`api_keys` / `tokens` 不会。
- M0 的 `--dry-run` 是逐行 `-/+` 摘要，不是标准 unified diff（M1 再升级）。
- 不支持批量目录模式，一次只处理一个文件。
- `.env` 输出会把行尾统一为 LF；JSON 会按检测到的缩进重新序列化，键序保留，极端混用缩进可能被规范化。
- 无法识别所有可能的密钥，也无法判断一个看起来像密钥的值是否真的有效。
- 不处理二进制文件与压缩包内的配置。

## 8. 验证

```bash
npm run check        # 全部源文件语法检查
npm test             # node --test，22 条冻结断言 + 3 条 Wave 4 回归断言（共 25）
```

分享测试日志时建议过滤用例名（部分用例名含示例密钥串），只保留计数与结论。

## 9. 路线图

| 阶段 | 范围 |
| --- | --- |
| M0（当前） | `.env` + JSON，键名规则 |
| M1 | YAML / TOML + 值特征规则 + 标准 unified diff |
| M2 | K8s Secret 特化规则 + 批量目录模式 |
| M3 | 与 log-timeline 共用规则集（仅在确实需要时抽取） |

后续阶段必须在前一阶段有真实使用证据后才启动。
