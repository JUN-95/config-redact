'use strict';

const path = require('node:path');
const pkg = require(path.join(__dirname, '..', 'package.json'));
const { readEnvFile } = require('./sources/env-file');
const { readCiFile } = require('./sources/ci');
const { readCloudEnv } = require('./sources/cloud');
const registry = require('./sources/registry');
const { compareSources } = require('./compare');
const { render } = require('./report');

const HELP = `envdrift v${pkg.version} — 环境变量漂移检测器

用法:
  envdrift <command> [options]

命令:
  scan    对比 .env / CI / 云 CLI 三方环境变量，输出漂移报告
  check   CI 门禁模式：输出 PR 评论 markdown，有漂移时退出码 1

全局选项:
  -h, --help       显示帮助
  -v, --version    显示版本

退出码:
  0  三方一致，无漂移
  1  存在漂移
  2  输入或环境错误

安全说明:
  默认只输出键名与 SHA-256 前 8 位；明文需 --show-values 且会向 stderr 输出警告。
  本工具不上传任何文件内容，不修改任何远端配置。

规格: PROMPT.md（任务书） / TECH.md（技术设计）
`;

const SCAN_HELP = `envdrift scan — 三方环境变量漂移检测

用法:
  envdrift scan --local .env --ci .github/workflows/app.yml --cloud "<只读云CLI命令>" [--format table|json]

选项:
  --local <path>      本地 .env 文件路径
  --ci <path>         CI 配置文件路径
  --cloud "<cmd>"     用户指定的只读云 CLI 命令（工具不拼装写操作）
  --source <type>=<input>  追加来源，可重复（内置: env/ci/cloud/json）
  --format <fmt>      输出格式: table（默认） | json
  --ignore-case       键名比较忽略大小写
  --show-values       输出明文（敏感键仍强制掩码，警告写 stderr）
  -h, --help          显示本帮助

来源插件化(M3): 新增来源只需在 src/sources/registry.js 注册一处；
  当前内置 json 来源用法: --source json=config.json（仅扁平对象）
退出码: 0=无漂移 1=有漂移 2=输入或解析错误
`;

const CHECK_HELP = `envdrift check — CI 门禁模式（PR 评论格式）

用法:
  envdrift check --local .env --ci .github/workflows/app.yml --cloud "<只读云CLI命令>" [--format markdown|json|table]

选项:
  --local <path>      本地 .env 文件路径
  --ci <path>         CI 配置文件路径
  --cloud "<cmd>"     用户指定的只读云 CLI 命令
  --source <type>=<input>  追加来源，可重复（内置: env/ci/cloud/json）
  --format <fmt>      markdown（默认，PR 评论） | json | table
  --ignore-case       键名比较忽略大小写
  -h, --help          显示本帮助

安全: 本模式拒绝 --show-values；输出不含错误原文与时间戳，便于直接贴到 PR。
退出码: 0=无漂移且来源正常 1=有漂移或来源失败/超时 2=输入或解析错误
`;

function writeHelp(stream, text) {
  stream.write(text);
}

function parseScanArgs(rest, config = {}) {
  const formats = config.formats || ['table', 'json'];
  const opts = { format: config.defaultFormat || 'table', ignoreCase: false, showValues: false, sources: [] };

  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (arg === '--help' || arg === '-h') return { help: true, opts };

    if (arg === '--local' || arg === '--ci' || arg === '--cloud' || arg === '--format' || arg === '--source') {
      const value = rest[i + 1];
      if (value === undefined) throw new Error(`选项 ${arg} 缺少值`);
      i += 1;
      if (arg === '--format') {
        if (!formats.includes(value)) throw new Error(`不支持的 --format: ${value}`);
        opts.format = value;
      } else if (arg === '--source') {
        // @decision DEC-M3-6 --source 形如 <type>=<input>，按首个 = 切分；
        //   类型在解析阶段校验，未知类型退出码 2 且列出可用类型。
        const eq = value.indexOf('=');
        if (eq <= 0) throw new Error(`--source 格式应为 <type>=<input>: ${value}`);
        const type = value.slice(0, eq);
        const input = value.slice(eq + 1);
        if (!registry.getSource(type)) {
          throw new Error(`未知来源类型: ${type}；可用类型: ${registry.listSources().join(', ')}`);
        }
        opts.sources.push({ type, input });
      } else {
        opts[arg.slice(2)] = value;
      }
      continue;
    }

    if (arg === '--ignore-case') {
      opts.ignoreCase = true;
      continue;
    }
    if (arg === '--show-values') {
      if (config.rejectShowValues) throw new Error('--show-values 不允许用于 check：PR 评论不得包含明文');
      opts.showValues = true;
      continue;
    }
    throw new Error(`未知选项: ${arg}`);
  }

  for (const key of ['local', 'ci', 'cloud']) {
    if (!opts[key]) throw new Error(`缺少必需参数 --${key}`);
  }
  return { help: false, opts };
}

/**
 * 给来源标注 status，供 DriftReport.sources 与退出码使用。
 * 采样失败不静默：errors/timeout 必须转成可被调用方消费的状态。
 */
function annotateSource(source, okStatus = 'ok') {
  const item = { ...source };
  if (item.timeout) item.status = 'timeout';
  else if (Array.isArray(item.errors) && item.errors.length > 0) item.status = 'failed';
  else item.status = okStatus;
  return item;
}

/**
 * @decision DEC-CLI-1 stdout 只放结构化报告；警告、进度、错误一律走 stderr。
 *   --show-values 即使启用也只在 stderr 告警，敏感键由 mask 层强制掩码。
 */
function executeRun(opts, mode) {
  let envSource;
  let ciSource;
  try {
    envSource = annotateSource(readEnvFile(opts.local, { ignoreCase: opts.ignoreCase }));
  } catch (error) {
    process.stderr.write(`读取本地 .env 失败: ${error.message}\n`);
    return 2;
  }
  try {
    ciSource = annotateSource(readCiFile(opts.ci, { ignoreCase: opts.ignoreCase }));
  } catch (error) {
    process.stderr.write(`读取 CI 配置失败: ${error.message}\n`);
    return 2;
  }

  const cloudSource = annotateSource(readCloudEnv(opts.cloud, { timeoutMs: 10000 }));

  // @decision DEC-M3-7 插件来源经统一 registry 读取与 annotateSource 标注：
  //   读取失败按输入错误档位退出码 2（与内置来源一致），采集失败(带 errors/timeout)走报告标注。
  const pluginSources = [];
  for (const entry of opts.sources || []) {
    try {
      const source = annotateSource(registry.readSource(entry.type, entry.input, { ignoreCase: opts.ignoreCase }));
      pluginSources.push(source);
    } catch (error) {
      process.stderr.write(`读取插件来源 ${entry.type} 失败: ${error.message}\n`);
      return 2;
    }
  }

  const allSources = [envSource, ciSource, cloudSource, ...pluginSources];
  const report = compareSources(allSources, { ignoreCase: opts.ignoreCase });
  const output = render(report, {
    format: opts.format,
    showValues: opts.showValues,
    safeErrors: mode === 'check',
    deterministic: mode === 'check',
  });
  process.stdout.write(output.endsWith('\n') ? output : `${output}\n`);

  const hasDrift = report.items.some((item) => item.status !== 'ok') ||
    allSources.some((source) => source.status !== 'ok');
  return hasDrift ? 1 : 0;
}

/**
 * @decision DEC-CLI-2 check 拒绝 --show-values 且默认 markdown：
 *   PR 评论不得含明文；与 scan 共享采集层但输出契约分离。
 */
function runScan(rest) {
  let parsed;
  try {
    parsed = parseScanArgs(rest);
  } catch (error) {
    process.stderr.write(`输入错误: ${error.message}\n`);
    return 2;
  }
  if (parsed.help) {
    writeHelp(process.stdout, SCAN_HELP);
    return 0;
  }

  const opts = parsed.opts;
  if (opts.showValues) {
    process.stderr.write('警告：--show-values 已启用；疑似密钥仍强制掩码，请确认终端输出不被录制。\n');
  }
  return executeRun(opts, 'scan');
}

function runCheck(rest) {
  let parsed;
  try {
    parsed = parseScanArgs(rest, {
      defaultFormat: 'markdown',
      formats: ['markdown', 'json', 'table'],
      rejectShowValues: true,
    });
  } catch (error) {
    process.stderr.write(`输入错误: ${error.message}\n`);
    return 2;
  }
  if (parsed.help) {
    writeHelp(process.stdout, CHECK_HELP);
    return 0;
  }
  return executeRun(parsed.opts, 'check');
}

/**
 * CLI 入口：分派帮助/版本与 scan 子命令。
 */
function run(argv) {
  const args = Array.isArray(argv) ? argv : [];
  const first = args[0];

  if (!first || first === 'help' || first === '--help' || first === '-h') {
    writeHelp(process.stdout, HELP);
    return 0;
  }
  if (first === 'version' || first === '--version' || first === '-v') {
    writeHelp(process.stdout, `${pkg.version}\n`);
    return 0;
  }

  const [command, ...rest] = args;
  if (command !== 'scan' && command !== 'check') {
    process.stderr.write(`未知命令: ${command}\n运行 'envdrift --help' 查看可用命令。\n`);
    return 2;
  }
  if (rest.includes('--help') || rest.includes('-h')) {
    writeHelp(process.stdout, command === 'check' ? CHECK_HELP : SCAN_HELP);
    return 0;
  }

  return command === 'check' ? runCheck(rest) : runScan(rest);
}

module.exports = { run, HELP, SCAN_HELP, CHECK_HELP };
