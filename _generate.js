// 生成 11 个工具的提示词文档与技术文档；改 _data.js 后重跑本脚本即可。
// 运行：node tool-ideas/_generate.js

const fs = require('fs');
const path = require('path');
const { COMMON, TOOLS } = require('./_data');

const ROOT = __dirname;

function bullets(items, prefix = '- ') {
  return items.map((x) => `${prefix}${x}`).join('\n');
}

function table(headers, rows) {
  const head = `| ${headers.join(' | ')} |`;
  const sep = `| ${headers.map(() => '---').join(' | ')} |`;
  const body = rows.map((r) => `| ${r.map((c) => String(c).replace(/\|/g, '\\|')).join(' | ')} |`);
  return [head, sep, ...body].join('\n');
}

function tagLine(tool) {
  return `> 定位：${tool.tier} · ${COMMON.tierDesc[tool.tier]}`;
}

function promptDoc(tool) {
  return `# 提示词：${tool.name}

${tagLine(tool)}
> 用法：把本文件全文复制给 AI 编码代理（Claude Code / Copilot / WorkBuddy 等）作为首条指令。
> 配套技术设计见 \`tool-ideas/${tool.id}/TECH.md\`；本文件是可直接执行的任务书，不是概念介绍。

## 1. 角色与目标

你是资深 Node.js 工具链开发者。请按本任务书从零实现一个名为 \`${tool.id}\` 的本地小工具。

一句话目标：${tool.goal}

## 2. 背景与痛点

${bullets(tool.problem)}

## 3. 为什么值得自造

${tool.gap}

## 4. 任务范围

### 4.1 必须实现（MVP）

${bullets(tool.mvp, '1. ')}

### 4.2 明确不做

${bullets(tool.out)}

## 5. 技术栈与硬约束

${bullets(COMMON.stack, '1. ')}

## 6. 数据契约

${table(['结构', '职责', '字段'], tool.data.map((d) => [d.name, d.desc, d.fields]))}

## 7. 接口契约

\`\`\`text
${tool.api.join('\n')}
\`\`\`

## 8. 核心算法

${bullets(tool.algorithm, '1. ')}

## 9. 失败模式与处置

每一条失败必须落到明确档位：拒绝（阻断并报错）、放行 + 标记（产出中显著标注）、汇总上报（统一报告列出）。

${table(['失败场景', '处置动作'], tool.errors.map((e) => [e.case, e.action]))}

## 10. 安全边界

${bullets(tool.security)}

## 11. 测试与验收

### 11.1 必须覆盖的用例

${table(['用例', '预期'], tool.tests.map((t) => [t.case, t.expect]))}

### 11.2 验收标准

${bullets(tool.acceptance, '1. ')}

### 11.3 验证方式

- 单元测试：Node 内置 \`node --test\`，与 FormatHub 的 \`test/*.test.js\` 同构。
- 真实样本：至少一条基于真实输入（真实 \`.env\` / plan JSON / 日志等）的端到端用例；禁止只用自造的最小样本。
- 静态检查：\`node --check\` 全部源文件；新增依赖须 \`npm audit\` 无高危。
- 无证据不算完成：交付时给出命令 + 退出码 + 输出摘要。

## 12. 交付物清单

${bullets(tool.modules.map((m) => `\`${m.name}\` — ${m.role}`))}
- \`test/${tool.id}.test.js\` — 覆盖第 11.1 节全部用例
- \`README.md\` — 安装、命令示例、退出码、已知限制
- \`TECH.md\` 中"已知限制"逐条与本实现核对，不得宣称未实现的能力

## 13. 禁止事项

${bullets(COMMON.forbidden)}

## 14. 资料来源

${bullets(COMMON.sources)}

## 15. 开始执行

1. 先按第 6、7 节冻结数据契约与接口，再写代码。
2. 按第 11.1 节先写失败用例（红灯），再实现（绿灯）。
3. 实现完成后按第 11.2 节逐条自检，并把命令与输出写进交付说明。
4. 若第 4.2 节"明确不做"中出现实现冲动，停下来向人类确认，不要自行扩大范围。
`;
}

function techDoc(tool) {
  return `# 技术设计：${tool.name}

${tagLine(tool)}
> 文档类型：技术设计文档 · 读者：开发者与维护者 · 语言：中文
> 提示词版本见 \`tool-ideas/${tool.id}/PROMPT.md\`。本文描述"怎么设计与验证"，提示词描述"让 AI 怎么实现"。

## 1. 概述

### 1.1 一句话目标

${tool.goal}

### 1.2 痛点

${bullets(tool.problem)}

### 1.3 差异化来源

${tool.gap}

## 2. 需求边界

### 2.1 必须实现（MVP）

${bullets(tool.mvp, '1. ')}

### 2.2 非目标（明确不做）

${bullets(tool.out)}

边界判定原则：任何写操作、联网上传、自动安装、自动执行生成物，都不在 MVP 内；需要时另立任务并先过安全确认。

## 3. 架构与模块

${table(['模块', '职责'], tool.modules.map((m) => [m.name, m.role]))}

架构约束：与 FormatHub 同构（Node.js 18+ / CommonJS / 单命令单任务）；模块之间只通过第 4 节的数据结构传递，不共享隐式全局状态。

## 4. 数据模型

${table(['结构', '职责', '字段'], tool.data.map((d) => [d.name, d.desc, d.fields]))}

字段约定：
- 时间统一用 ISO 8601 字符串，带时区偏移；内部计算用 UTC。
- 路径统一用绝对路径字符串，由 \`path.resolve\` 生成，禁止拼接硬编码盘符。
- 任何可能含敏感值的字段都标记为 sensitive，渲染层负责遮蔽（见第 8 节）。

## 5. 接口设计

\`\`\`text
${tool.api.join('\n')}
\`\`\`

接口纪律：
- 退出码语义固定：0 成功、1 有命中/有违规、2 输入或环境错误。
- stdout 只输出结构化结果；警告、进度、人工审批提示一律走 stderr。
- 支持 \`--format json\` 的机器可读输出，字段与第 4 节一致。

## 6. 关键算法

${bullets(tool.algorithm, '1. ')}

算法纪律：不臆测缺失信息；信息不足时返回 unknown 并在报告中标注，禁止用默认值静默填充后当作事实。

## 7. 失败模式与处置

${table(['失败场景', '处置档位与动作'], tool.errors.map((e) => [e.case, e.action]))}

档位定义：
- **拒绝**：阻断当前项并报错，不产出部分结果（用于语法错误、缺依赖、非法输入）。
- **放行 + 标记**：继续产出，但结果中显著标注，供下游消费（用于缺字段、超时、未知类型）。
- **汇总上报**：在报告末尾统一列出，不逐条中断流程（用于批量处理中的局部失败）。

禁止：整批因单条失败静默中止；全部降级为警告而无"拒绝"档。

## 8. 安全与隐私

${bullets(tool.security)}

威胁面小结：本工具处理的文件/日志/配置可能含凭据；主要风险是"输出侧泄露"与"越权写操作"。缓解手段是默认只读、默认掩码、写操作显式授权与二次确认。

## 9. 测试策略

### 9.1 必测用例

${table(['用例', '预期'], tool.tests.map((t) => [t.case, t.expect]))}

### 9.2 分层验证

1. 单元测试：纯函数（解析、归一、规则判定、渲染）用 \`node --test\` 覆盖正常态与异常态。
2. 集成测试：真实输入文件 → 命令执行 → 退出码与输出断言。
3. 边界/反例：至少一条"看起来像命中但不该命中"的反例，防止规则过宽。
4. 幂等：写回类命令重复执行结果一致；只读类命令重复执行输出一致。
5. 全量回归：与 FormatHub 同仓库时须跑 \`npm test\` 与 \`npm run check\`，确认无新增失败。

## 10. 路线图

${table(['阶段', '范围'], tool.roadmap.map((r) => [r.phase, r.items]))}

M0 是可验证最小闭环；后续阶段必须在前一阶段有真实使用证据后才启动。插件化、多厂商扩展等"未来可能"不得提前实现。

## 11. 已知限制

${bullets(tool.limits)}

限制必须在 README 中逐条披露，禁止在 UI 或输出中宣称未实现的能力。

## 12. 资料来源

${bullets(COMMON.sources)}

资料性质声明：行业调查与博客数据仅用于说明痛点方向与优先级，不作为本工具功能正确性的依据；本设计的所有功能判据以第 2、6、7、9 节为准。
`;
}

function indexDoc() {
  const rows = TOOLS.map((t, i) => {
    const no = String(i + 1).padStart(2, '0');
    return [
      no,
      `[${t.name}](./${t.id}/PROMPT.md)`,
      t.tier,
      t.goal,
      `[技术设计](./${t.id}/TECH.md)`
    ];
  });
  return `# 云计算方向自造小工具：文档索引

本目录收录 11 个"市面上没有或要付费、但很有价值"的本地小工具设计，每个工具两份文档：

- **PROMPT.md**：可直接投喂给 AI 编码代理的任务书，含范围、数据契约、接口、算法、失败模式、安全与验收标准。
- **TECH.md**：人类可读的技术设计文档，含架构、数据模型、失败处置、测试策略与路线图。

## 工具清单

${table(['#', '工具', '优先级', '一句话目标', '技术设计'], rows)}

## 优先级说明

${Object.keys(COMMON.tierDesc).map((k) => `- **${k}**：${COMMON.tierDesc[k]}`).join('\n')}

## 统一技术约定

${bullets(COMMON.stack)}

## 维护方式

1. 所有内容集中在 \`tool-ideas/_data.js\`，改完后运行 \`node tool-ideas/_generate.js\` 重新生成全部文档。
2. 不要在生成的 \`PROMPT.md\` / \`TECH.md\` 中手工修改后可复用的内容；需要改就改数据源再生成。
3. 新增工具：在 \`_data.js\` 的 \`TOOLS\` 数组追加一项，字段照现有条目填写，然后重新生成。
4. 每份文档末尾的"资料来源"指向本会话检索结论与 FormatHub 项目记忆；行业数据为方向参考，非权威统计。

## 与 FormatHub 的关系

这些工具是独立小项目，沿用 FormatHub 的四条工程约定：编排已有 CLI 而非重写引擎、本地优先零账号、检测可用必须实跑验证、单一痛点做到极致。它们不修改 FormatHub 现有代码。

## 资料来源

${bullets(COMMON.sources)}
`;
}

let count = 0;
for (const tool of TOOLS) {
  const dir = path.join(ROOT, tool.id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'PROMPT.md'), promptDoc(tool), 'utf8');
  fs.writeFileSync(path.join(dir, 'TECH.md'), techDoc(tool), 'utf8');
  count += 2;
  process.stdout.write(`[OK] ${tool.id}/PROMPT.md + TECH.md\n`);
}
fs.writeFileSync(path.join(ROOT, 'README.md'), indexDoc(), 'utf8');
process.stdout.write(`[OK] README.md\nGenerated ${count} docs + 1 index from ${TOOLS.length} tools.\n`);
