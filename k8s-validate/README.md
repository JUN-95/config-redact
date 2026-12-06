# k8s-validate：K8s YAML 离线校验器

本地离线校验 K8s manifest 的结构与团队规范，在部署前发现缺 resources、latest 镜像、缺探针等问题。

- 零依赖、零常驻服务、单条命令完成一个任务（Node.js 18+ / CommonJS）。
- 全程只读：不连接集群、不做 OpenAPI schema 校验、不联网拉 CRD、不执行 manifest 中的命令或模板。
- 报告只输出规则、严重度、文档序号与物理行号，不输出镜像名、资源名或配置值。

## 安装与命令

```bash
cd k8s-validate
npm test           # node --test
npm run check      # 全部源文件语法检查

# 单文件（md / json）
node bin/k8scheck.js deploy.yaml --format md
node bin/k8scheck.js deploy.yaml --format json

# 目录批量（只枚举顶层 .yaml / .yml）
node bin/k8scheck.js ./deploy --format json

# 自定义规则：先打印默认规则集，改 enabled 数组后传入
node bin/k8scheck.js rules --print-default
node bin/k8scheck.js deploy.yaml --rules rules.json --format md
```

`--format` 省略时默认 `md`。`rules.json` 只接受 `{ "enabled": ["规则ID", ...] }`，任何脚本/执行字段一律拒绝。

## 校验规则

**基础校验**：`apiVersion` / `metadata.name` 缺失 → high；工作负载缺 `spec` → high。未知 kind（含 CRD）放行 + 标记 `unknown-kind`，只跑通用规则。

**规范规则**（默认全开，可按 ID 增删）：

| 规则 ID | 条件 | 严重度 |
| --- | --- | --- |
| `NO_LATEST_IMAGE` | 容器镜像 tag 为 `latest` 或缺 tag | high |
| `REQUIRE_RESOURCES` | 容器缺 `resources.requests` 或 `limits` | medium |
| `REQUIRE_PROBES` | 工作负载缺 `readinessProbe` 或 `livenessProbe` | medium |
| `REQUIRE_LABELS` | metadata 缺标准 labels（app） | low |

反例（不误报）：非 K8s YAML（无顶层 `kind`）跳过；ConfigMap / Secret / RBAC 不跑容器规则；`nginx:1.25` 不命中 latest。

## 数据约定

报告字段：`file`、`findings[]`（`severity/rule/docIndex/line/message`）、`counts`、`warnings`。目录模式额外输出 `files[]` 与 `summary`。

- 行号按**源文件物理行**映射，多文档 `---` 后继续累计，不从 1 重来。
- 判定 K8s 文档以**顶层 `kind:`** 为准；只有 `apiVersion` 无 `kind` 的片段不记 finding（避免把 Ansible YAML 等误报为缺 kind）。

## 失败处置

| 场景 | 档位 |
| --- | --- |
| 单文档语法错误 | 拒绝该文档，其余继续，末尾 `warnings` 汇总上报行号 |
| 缺 `apiVersion` / `metadata.name` / 工作负载缺 `spec` | 记 high finding，继续产出 |
| 未知 kind / CRD | 放行 + 标记 `unknown-kind` |
| 规则文件格式错误 / 含脚本字段 | 拒绝运行，退出 2，提示 `rules --print-default` |
| 目录内单文件失败 | 汇总上报，不整批中止 |

## 退出码

| 码 | 含义 |
| --- | --- |
| `0` | 通过（无违规） |
| `1` | 有违规（只读结果，非错误） |
| `2` | YAML 解析错误 / 规则文件错误 / 路径不存在 / 参数非法 |

stdout 只输出结构化结果；错误与警告走 stderr。

## 验证状态

- `node --test`：**43 tests / 43 pass / 0 fail**（M0 12 + M1 23 + BUG 回归 8）。
- `npm run check`：退出 0。
- 真实单文件：教学环境真实 `nginx2-deployment.yml`（24 行），行号全部落在源文件范围内、零原值、源文件 mtime 未变、幂等。
- 真实目录：KubePilot `deploy/` 5 个真实 manifest 批量，汇总一致、零原值。
- 真实反例：Ansible playbook 退出 0、零 finding（非 K8s YAML 不误报）。
- 合成注入：多文档语法错误局部拒绝、CRD 未知 kind、自定义规则禁用 labels——明确标注非真实业务样本。

## BUG 修复记录（2026-12-06）

依据 `../Plan/24` 探测报告，修复 8 个真实缺陷，全部由 `test/k8s-validate.bugfix.red.test.js` 的 8 条断言冻结：

| # | 缺陷 | 修复 |
| --- | --- | --- |
| 1 | metadata 硬编码 2 空格缩进 → 4 空格误报 | metadata 子字段改为缩进宽度无关（`parse.js`） |
| 2 | resources 硬编码 ≥8 空格 → Pod 紧凑写法误报 | resources/requests/limits 改为缩进无关（`policy.js`） |
| 3 | 引号包裹 latest 镜像漏报 | 镜像值先剥离成对引号再判 tag（`policy.js`） |
| 4 | 注释掉的探针被当真 | 所有行先剥离行尾注释再匹配（`parse.js` 的 `stripComment`） |
| 5 | `metadata: # inline` 连锁误报 | 顶层字段统一走注释剥离（`parse.js`） |
| 6 | `--- # comment` 分隔符不识别 | 分隔符正则允许尾随注释（`parse.js`） |
| 7 | labels 有但无 app 键漏报 | 记录 `hasAppLabel`，`REQUIRE_LABELS` 按 app 键判断（`parse.js` / `policy.js`） |
| 8 | 语法错误退出码 0 且报"未发现问题" | `parse-error` 参与退出码：无 finding 时退出 2（`cli.js`） |

回归：`npm run check` 0；`node --test` 43/43；真实 KubePilot deploy 16/16（含 4 空格缩进合规样本、零原值、幂等、非 K8s YAML 不误报、源文件未改）。

## 已知限制

- 不是完整 schema 校验器，不保证 manifest 能被集群接受。
- CRD 资源只能跑通用规则（按 `unknown-kind` 标记）。
- 不做跨文档引用一致性检查。
- 零依赖逐行解析，只覆盖常见缩进与结构；复杂 YAML 语法（锚点、别名、块标量）可能与完整 YAML 解析器行为不同。
- 行号基于物理行与缩进推断，极端混用 tab/空格时可能偏移。

详细证据见 `../Plan/18. k8s-validate_真实使用证据.md`，方案与自审见 `../Plan/19. k8s-validate_方案.md`。
