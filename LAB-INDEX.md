# 工具实验手册 · 总索引

> 这 11 份实验手册把工具设计"拆小做一遍"，让你亲手看到每个工具解决的具体问题。
> 命令与预期输出都来自真实实跑或逐条核对的规格，**未实现的工具不会假装能用**。

## 成熟度矩阵（关键：先看这个）

| # | 工具 | CLI 命令 | 成熟度 | 实验方式 | 实验手册 |
| --- | --- | --- | --- | --- | --- |
| 01 | env-drift | `node bin/envdrift.js scan\|check` | ✅ 已实现 62/62 | **真机可跑** | [LAB](./env-drift/LAB.md) |
| 02 | env-fingerprint | `node bin/envfp.js capture` | ✅ 已实现 M0 7/7 | **真机可跑** | [LAB](./env-fingerprint/LAB.md) |
| 03 | config-redact | `redact` | ⚙️ 未实现 | 痛点复现 + 手工等价 | [LAB](./config-redact/LAB.md) |
| 04 | plan-explain | `planx` | ⚙️ 未实现 | 痛点复现 + 手工等价 | [LAB](./plan-explain/LAB.md) |
| 05 | iam-analyze | `iamaudit` | ⚙️ 未实现 | 痛点复现 + 手工等价 | [LAB](./iam-analyze/LAB.md) |
| 06 | agent-sandbox | `agentsbx` | ⚙️ 未实现 | 痛点复现 + 手工等价 | [LAB](./agent-sandbox/LAB.md) |
| 07 | cost-diff | `costx` | ⚙️ 未实现 | 痛点复现 + 手工等价 | [LAB](./cost-diff/LAB.md) |
| 08 | port-scan | `portx` | ⚙️ 未实现 | 痛点复现 + 手工等价 | [LAB](./port-scan/LAB.md) |
| 09 | config-unify | `cfguni` | ⚙️ 未实现 | 痛点复现 + 手工等价 | [LAB](./config-unify/LAB.md) |
| 10 | k8s-validate | `k8scheck` | ✅ 已实现 35/35 | **真机可跑** | [LAB](./k8s-validate/LAB.md) |
| 11 | log-timeline | `logline` | ⚙️ 未实现 | 痛点复现 + 手工等价 | [LAB](./log-timeline/LAB.md) |

**⚙️ 未实现的含义**：该工具只有 `PROMPT.md` / `TECH.md` 设计文档，没有可执行代码。手册里的"规格命令"区块展示设计接口（**不可运行**），真正能跑的是"手工等价实验"——用 `node` / shell 复现工具的核心判断，让你理解它为什么值得做。

## 推荐学习顺序

**第一阶段 — 先跑真的（建立直觉）**
1. [env-drift](./env-drift/LAB.md)：三方环境变量漂移，10 分钟看到 `missing/extra/value-diff/ok` 四种状态与密钥脱敏。
2. [env-fingerprint](./env-fingerprint/LAB.md)：拍一张环境快照，理解"我机器上能跑"如何变成可对比的证据。

**第二阶段 — 理解设计意图（痛点复现）**
3. [config-redact](./config-redact/LAB.md)：双规则识别敏感字段，手工遮盖并验证幂等。
4. [plan-explain](./plan-explain/LAB.md)：从 plan JSON 里揪出删库和 0.0.0.0/0。
5. [iam-analyze](./iam-analyze/LAB.md)：揪出 `Action:"*"` / `Resource:"*"` 并给出收紧建议。

**第三阶段 — 进阶场景**
6. [cost-diff](./cost-diff/LAB.md)：`价格 × 730` 估月成本，理解 unpriced 与"估算非账单"。
7. [k8s-validate](./k8s-validate/LAB.md)：离线查 latest 镜像、缺 resources、缺探针。
8. [config-unify](./config-unify/LAB.md)：YAML/JSON 对账，体会注释与键序保留的难点。
9. [log-timeline](./log-timeline/LAB.md)：UTC / epoch / `+08:00` 归一排序，trace 分组。
10. [agent-sandbox](./agent-sandbox/LAB.md)：短期凭证 + 三道守卫。
11. [port-scan](./port-scan/LAB.md)：netstat/tasklist 封装 + 保护名单 + 二次确认（只演示判断，不真 kill）。

## 命令速查（设计接口，未实现的不可运行）

| 工具 | 命令 | 退出码要点 |
| --- | --- | --- |
| env-drift | `node bin/envdrift.js scan --local .env --ci ci.yml --cloud "<cmd>" --format table\|json` | 0 无漂移 / 1 有漂移 / 2 输入错误 |
| env-drift | `node bin/envdrift.js check ... --format markdown` | 1 有漂移，可作 CI 门禁 |
| env-fingerprint | `node bin/envfp.js capture --out <file>` | 0 成功 / 2 输入错误；拒绝覆盖 |
| config-redact ⚙️ | `redact scan <file> --format json\|table` | 0 成功 / 1 有命中 / 2 输入错误 |
| plan-explain ⚙️ | `planx <plan.json> --format md\|json` | 0 无高危 / 1 有高危 / 2 损坏 |
| iam-analyze ⚙️ | `iamaudit <policy.json\|dir> --fail-on high` | 0 低于阈值 / 1 达阈值 / 2 输入错误 |
| agent-sandbox ⚙️ | `agentsbx generate --task read-s3 --duration 1h --out ./sandbox` | 0 成功 / 1 参数违规 / 2 冲突 |
| cost-diff ⚙️ | `costx <plan.json> --prices prices.json --region ap-east-1` | 0 完成 / 1 价格表错误 / 2 plan 错误 |
| port-scan ⚙️ | `portx list [--port 4173] [--json]` / `portx kill <port> [--yes]` | 0 成功 / 1 不存在或受保护 / 2 平台不可用 |
| config-unify ⚙️ | `cfguni convert <file> --to yaml\|json\|toml [--out <file>]` | 0 成功 / 1 需转换 / 2 解析错误 |
| k8s-validate | `k8scheck <file\|dir> [--rules rules.json] --format md\|json` / `rules --print-default` | 0 通过 / 1 有违规 / 2 YAML 或规则错误 |
| log-timeline ⚙️ | `logline a.log b.log --trace abc123 --format md` | 0 成功 / 1 全失败 / 2 文件不存在 |

## 通用实验约定

- **临时目录**：所有实验用 `LAB=$(mktemp -d)`，每份手册末尾都有 `rm -rf "$LAB"` 清理步骤，不污染项目。
- **写多行文件用 here-doc**：`cat > file <<'EOF' ... EOF`。Git Bash 下 `printf '...\n'` 会把 `\n` 写成字面 `/n`（实测踩坑），导致 YAML 解析失败。
- **epoch 时间用 `date -u -d '...' +%s` 计算**，不要手算（手算极易错一年）。
- **样本全是合成假值**（含 `EXAMPLE` / `TEST` 字样），不含真实凭据。
- **退出码语义**：工具普遍用 0 = 成功/通过、1 = 有发现/有违规、2 = 输入或环境错误。1 通常**不是**程序故障。

## 统一技术约定

这些工具沿用工作区的四条工程纪律：本地优先零上传、编排已有 CLI 而非重写引擎、检测可用必须实跑验证、单一痛点做到极致。详见 [README.md](./README.md)。

## 资料来源

- 各工具 `PROMPT.md`（任务书）/ `TECH.md`（技术设计）的接口契约节。
- 已实现工具的 `README.md` 与真实 CLI 实跑（2026-12-02，Node v22.22.2）。
- 未实现工具的手工等价命令均已逐条实跑核对输出，详见 `Plan/6. 工具实验手册_plan.md`。
