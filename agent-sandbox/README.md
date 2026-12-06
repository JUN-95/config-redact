# agentsbx（agent-sandbox）

为 AI Agent 生成短期、最小权限、可审计的云访问**模板三件套**：IAM policy 草稿 + STS assume-role 脚本 + 隔离环境变量启动脚本，并附审计清单。纯本地生成，不创建云资源、不执行脚本、不上传任何内容。Node.js 18+ / CommonJS，零新增依赖。

## 安装与运行

```bash
node bin/agentsbx.js templates --list
node bin/agentsbx.js generate --task read-s3 --duration 1h --out ./sandbox
node bin/agentsbx.js generate --task deploy-test --duration 30m --out ./sandbox --format json
node bin/agentsbx.js generate --task read-k8s --duration 20h --max-duration 24h --out ./sandbox
node bin/agentsbx.js generate --task read-s3 --max-duration=6h --out ./sandbox   # 等号形式同样可用
```

任务模板：`read-s3`、`write-log`、`read-k8s`、`deploy-test`。默认时长 1h，默认上限 12h；`--max-duration` 可调，硬上限 24h。

## 生成产物

| 文件 | 用途 |
| --- | --- |
| `policy.json` | IAM policy 草稿；Action 精确到操作，Resource 为待填占位符 |
| `assume-role.sh` / `assume-role.ps1` | `aws sts assume-role` 命令模板，凭证只进当前会话环境变量，退出清理 |
| `run.sh` / `run.ps1` | 只注入本次会话所需环境变量，退出清理；不执行任何任务命令 |
| `audit.md` | 记录事件、90 天日志保留期、告警条件与人工审批清单 |

脚本首行为可执行的 shebang / `#Requires`，次行写明"需人工审批"；工具绝不自动执行生成物。

## 数据契约

| 结构 | 字段 |
| --- | --- |
| `TaskTemplate` | `name`、`actions[]`、`resources[]`、`defaultDuration`、`notes` |
| `SandboxBundle` | `policy`、`assumeRoleScript`、`runScript`、`auditChecklist`、`warnings[]` |
| `Guard` | `maxDuration`（默认 12h）、`forbidLongLivedKeys`、`requireApproval` |

## 退出码与失败档位

| 退出码 | 场景 |
| --- | --- |
| 0 | 生成成功 / 模板列表成功 |
| 1 | 参数违规：未知 task、duration 非法或超限、未知参数、策略守卫拒绝、缺少 `--out`/`--no-audit` |
| 2 | 输出目录非空、输出目录冲突或写入失败 |

- **拒绝**：以上所有失败档，均不产出部分文件（目录非空时原文件字节不变）。
- **放行 + 标记**：模板的注意事项进入 `warnings[]` 与 stderr，产物仍生成但要求人工审批。
- 审计清单是所有模板的固定产物，不接受 `--no-audit`。

## 守卫（本地静态自检）

1. duration 必须是正整数 + `h`/`m`，默认上限 12h，硬上限 24h；25h 被拒。
2. `Action` 不允许任何 `*`；`Resource` 不允许裸 `*`，只允许具体资源末尾的 `/*`（如 `arn:aws:s3:::BUCKET/*`）。
3. 全部产物扫描长期密钥特征串，命中即拒绝生成；产物中不写死任何密钥或真实账号。
4. 脚本 shebang / `#Requires` 必须在首行以保证可直接执行，人工审批提示紧随第二行。

`iam-analyze` 工具本体当前尚未实现，因此这里执行的是**等价本地静态自检**，不是调用 `iam-analyze` 本体；不宣称已验证云账号真实权限边界。

## 已知限制（对齐 TECH §11）

- 生成的是模板：角色 ARN、账号、区域、bucket/日志组/集群/服务名都需人工填入并审批。
- 不创建真实云资源、不调用 STS、不存储长期密钥、不执行生成的脚本。
- 不验证云账号实际权限边界；不替代运行时行为监控与告警。
- `read-k8s` 只覆盖 EKS 控制面只读描述，不授予 Kubernetes API 权限；K8s RBAC 需另行配置。
- `assume-role.sh` 使用 Node.js 解析凭证 JSON，`*.ps1` 需要 PowerShell 5.1+；脚本本身未经云账号实跑（本机无 aws CLI 与账号）。
- 产物字节级可重复（无时间戳），便于审查与 diff。

## 验证证据

| 命令 | 结果 |
| --- | --- |
| `npm run check` | 退出 0（8 个 JS 文件） |
| `npm test`（25 条） | 25 pass / 0 fail / exit 0 |
| `templates --list` | 退出 0，四个模板齐全 |
| `generate --task read-s3 --duration 1h --out <dir>` | 退出 0，6 个产物文件齐全 |
| 全产物长期密钥特征扫描 | 0 命中；正向对照能识别注入样本 |
| `duration 25h` / 未知 task / `--no-audit` | 分别退出 1，不创建目录 |
| 输出目录非空 | 退出 2，原文件字节不变 |
| 重复生成到两个目录 | 6 个产物字节完全一致 |
| 复查：`--max-duration=6h` | 退出 0（此前等号形式会错误解析为 `=6h`） |
| 复查：脚本 shebang | `*.sh` 首行 `#!/usr/bin/env bash`，`*.ps1` 首行 `#Requires -Version 5.1` |
| 复查：`--out` 指向文件 | 退出 2 且原文件字节不变 |

证据边界见 `../Plan/22. 三工具_真实使用证据.md`、`../Plan/23. 三工具_实现方案.md` 与 `../Plan/24. 三工具_复查缺陷与修复.md`。
