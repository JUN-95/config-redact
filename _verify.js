// 校验生成文档的完整性；运行：node tool-ideas/_verify.js
const fs = require('fs');
const path = require('path');
const { TOOLS, COMMON } = require('./_data');

const ROOT = __dirname;
const fails = [];
const ok = [];

function check(cond, msg) {
  if (cond) ok.push(msg);
  else fails.push(msg);
}

const PROMPT_SECTIONS = ['## 1. 角色与目标', '## 2. 背景与痛点', '## 3. 为什么值得自造', '## 4. 任务范围', '## 5. 技术栈与硬约束', '## 6. 数据契约', '## 7. 接口契约', '## 8. 核心算法', '## 9. 失败模式与处置', '## 10. 安全边界', '## 11. 测试与验收', '## 12. 交付物清单', '## 13. 禁止事项', '## 14. 资料来源', '## 15. 开始执行'];
const TECH_SECTIONS = ['## 1. 概述', '## 2. 需求边界', '## 3. 架构与模块', '## 4. 数据模型', '## 5. 接口设计', '## 6. 关键算法', '## 7. 失败模式与处置', '## 8. 安全与隐私', '## 9. 测试策略', '## 10. 路线图', '## 11. 已知限制', '## 12. 资料来源'];
const PLACEHOLDERS = [/TODO/i, /待补充/, /待确认/, /\{未定义\}/, /\[占位\]/, /FIXME/i];

check(TOOLS.length === 11, `工具数量为 11（实际 ${TOOLS.length}）`);
check(new Set(TOOLS.map((t) => t.id)).size === TOOLS.length, '工具 id 无重复');

for (const tool of TOOLS) {
  const dir = path.join(ROOT, tool.id);
  check(fs.existsSync(dir), `目录存在: ${tool.id}`);
  for (const file of ['PROMPT.md', 'TECH.md']) {
    const fp = path.join(dir, file);
    check(fs.existsSync(fp), `文件存在: ${tool.id}/${file}`);
    if (!fs.existsSync(fp)) continue;
    const text = fs.readFileSync(fp, 'utf8');
    const sections = file === 'PROMPT.md' ? PROMPT_SECTIONS : TECH_SECTIONS;
    const missing = sections.filter((s) => !text.includes(s));
    check(missing.length === 0, `${tool.id}/${file} 章节完整（缺 ${missing.join(', ') || '无'}）`);
    check(text.includes(tool.name), `${tool.id}/${file} 含工具名`);
    const bad = PLACEHOLDERS.filter((p) => p.test(text));
    check(bad.length === 0, `${tool.id}/${file} 无占位符（命中 ${bad.map(String).join(', ') || '无'}）`);
    check(text.length > 1500, `${tool.id}/${file} 内容充实（${text.length} 字符）`);
  }
  check(tool.mvp.length > 0 && tool.out.length > 0 && tool.errors.length > 0 && tool.tests.length > 0 && tool.acceptance.length > 0 && tool.roadmap.length > 0 && tool.limits.length > 0, `${tool.id} 数据源字段齐全`);
  check(tool.api.length > 0 && tool.data.length > 0 && tool.modules.length > 0 && tool.security.length > 0, `${tool.id} 接口/数据/模块/安全字段齐全`);
}

const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
const links = [...readme.matchAll(/\]\(\.\/([^)]+)\)/g)].map((m) => m[1]);
check(links.length >= TOOLS.length * 2, `README 交叉链接数量 ${links.length} ≥ ${TOOLS.length * 2}`);
const broken = links.filter((rel) => !fs.existsSync(path.join(ROOT, rel)));
check(broken.length === 0, `README 无断链（断链 ${broken.join(', ') || '无'}）`);
for (const tool of TOOLS) {
  check(readme.includes(tool.name), `README 收录 ${tool.name}`);
  check(readme.includes(COMMON.tierDesc[tool.tier]), `README 含优先级说明: ${tool.tier}`);
}

const files = fs.readdirSync(ROOT, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
check(files.length === TOOLS.length, `目录数量 ${files.length} == ${TOOLS.length}`);

process.stdout.write(`通过 ${ok.length} 项，失败 ${fails.length} 项\n`);
if (fails.length) {
  fails.forEach((f) => process.stdout.write(`[FAIL] ${f}\n`));
  process.exit(1);
}
process.stdout.write('ALL CHECKS PASSED\n');
