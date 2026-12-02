# envfp — 开发环境指纹工具

> 项目状态：M0 主体完成（Wave 1–3）。`capture` 可用，全量测试 **7/7** 通过；`diff`、`--anonymous` 与 M1–M3 尚未实现。
> 规格来源：`PROMPT.md`（任务书）/ `TECH.md`（技术设计）。本 README 只描述当前已落地能力，不宣称未实现的功能。

## 一句话目标

一条命令采集 `node` / `npm` / `git` / `docker` 的版本与可执行路径，以及 OS、arch、PATH 顺序，生成可本地保存的 JSON 快照，用来定位「我机器上能跑」的环境差异。

## 为什么自造

商业团队常把环境基线脚本放在内部，开源方案多绑定 CI 或容器。本工具本地运行、零账号、零上传，只做只读采集与本地快照，适合两台机器之间手工对照。

## 使用方式

```bash
node bin/envfp.js capture --out fp.json
# 等价写法：node bin/envfp.js capture --out=fp.json

npm test                   # 7/7
npm run check              # 全部源文件语法检查
```

`--out` 必填。目标文件已存在时直接拒绝覆盖，不会修改原文件；请换一个新路径，或自行移走旧文件后重试。

成功时 stdout 只输出结构化摘要，警告与错误走 stderr：

```json
{"ok":true,"file":"fp.json","count":4}
```

| 退出码 | 含义 |
| --- | --- |
| 0 | 采集完成，快照已写入；个别工具 `missing` / `timeout` 不影响成功 |
| 2 | 输入或环境错误：缺 `--out`、未知参数、目标文件已存在、写入失败、采集层异常 |

M0 不产生退出码 1；差异判定属于尚未实现的 `diff` 子命令。

## 快照字段

```json
{
  "host": "<主机名>",
  "os": "win32",
  "arch": "x64",
  "node": "v22.22.2",
  "tools": [],
  "path": [],
  "capturedAt": "2026-12-02T03:42:04.080Z"
}
```

| 字段 | 说明 |
| --- | --- |
| `host` | `os.hostname()`；匿名化属于 M1，当前未实现 |
| `os` | `os.platform()` |
| `arch` | `os.arch()` |
| `node` | 采集进程的 `process.version` |
| `tools` | `ToolEntry[]`，顺序与注册表一致 |
| `path` | 规范化后的 PATH 数组：去空项、展开 `~`、去重、保持首次顺序 |
| `capturedAt` | ISO 8601 UTC 时间字符串 |

`ToolEntry` 字段：

| 字段 | 说明 |
| --- | --- |
| `name` | 注册表工具名 |
| `version` | 版本命令输出首行原文；缺失或超时为空字符串 |
| `path` | 解析到的可执行文件绝对路径；缺失或超时为空字符串 |
| `status` | `ok` / `missing` / `timeout` / `error` |

| status | 触发条件 |
| --- | --- |
| `ok` | 可执行文件路径解析成功，版本命令正常返回 |
| `missing` | `where` / `which` 找不到，或子进程返回 `ENOENT` |
| `timeout` | 版本命令超过 3000ms，或被超时终止 |
| `error` | 其他子进程异常；快照不保存错误原文 |

当前采集范围为 `node`、`npm`、`git`、`docker`。Windows 下 `npm` 通过 `npm.cmd` 以 shell 模式执行，调用方无需特殊处理。

## 安全边界

- 工具自身只把 `PATH` 作为白名单字段写入快照；不遍历、不序列化其他环境变量。
- `--out` 必须显式提供且写入新文件；`existsSync` 与写入 `flag: 'wx'` 双重拒绝覆盖。
- 快照不保存 `stderr`、错误原文或注入的环境变量值；stdout 摘要只包含 `ok` / `file` / `count`。
- 不上传、不回传遥测；不自动安装、修复或修改用户已有文件。
- 单工具失败只落到 `ToolEntry.status`，不中断其余工具采集。

## 已知限制

- 版本命令输出格式因工具而异，新工具需手工登记规整规则。
- 只反映「装了什么版本」，不反映配置内容差异。
- 不做自动安装或修复，避免不可逆操作。
- M0 仅采集 `node` / `npm` / `git` / `docker`；`TECH.md` §2.1 中的 terraform / aws / gcloud / kubectl 未纳入本阶段。
- `timeout` 状态已由真实挂起子进程补测验证（无限挂起 + 短超时、有限时长命令 + 短/长超时对照），超时后子进程被终止；冻结测试中的注入 runner 仍作为回归门禁。
- `diff` 子命令、`--anonymous` 参数与匿名化均未实现；M1 / M2 / M3 需 M0 有真实使用证据后另立任务。

## 目录结构

```text
env-fingerprint/
├── bin/envfp.js                CLI 入口
├── src/
│   ├── registry.js             工具注册表与命令定义（Windows npm.cmd/shell 适配）
│   ├── normalize.js            PATH 与版本字符串规范化
│   ├── collect.js              路径解析、并行探测、3s 超时与 status 映射
│   └── cli.js                  capture 参数、快照组装、拒绝覆盖与退出码
├── test/
│   ├── env-fingerprint.red.test.js  7 条冻结测试
│   └── fixtures/               PATH 与注册表预期样本
├── PROMPT.md                   规格（未改）
├── TECH.md                     规格（未改）
├── package.json
└── README.md
```

## 实测证据（2026-12-02）

- `npm run check` → 退出码 0。
- `npm test` → `7 pass / 0 fail`。
- 真实 CLI：`FAKE_SECRET=... node bin/envfp.js capture --out <tmp>.json` → 退出码 0，耗时 563ms；7 个字段齐全；node/npm/git 为 `ok` 且路径非空，docker 为 `missing`；注入值在快照中零命中。
- 同一 `--out` 再次采集 → 退出码 2，stdout 为空，原文件 SHA-256 前后一致。

## 下一步

Wave 4 剩余：全量验证、SELF-AUDIT 与交接归档。此前阶段提交为 `71e983c`；M1 / M2 / M3 不在本轮范围。
