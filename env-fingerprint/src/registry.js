'use strict';

// M0 工具注册表：只描述“探测什么”，不读取 process.env，也不执行命令。
// Windows 下 npm 以 .cmd 提供，需要 shell 模式；其余工具为 .exe，可直接执行。
const IS_WINDOWS = process.platform === 'win32';

function defineTool(tool) {
  return Object.freeze({
    name: tool.name,
    command: tool.command,
    args: Object.freeze(tool.args.slice()),
    windowsCommand: tool.windowsCommand || tool.command,
    // 供 collect.js 解析可执行文件路径；顺序即优先级，不含任何本机绝对路径。
    resolveNames: Object.freeze(tool.resolveNames.slice()),
    shellOnWindows: tool.shellOnWindows === true
  });
}

const TOOLS = Object.freeze([
  defineTool({
    name: 'node',
    command: 'node',
    args: ['--version'],
    resolveNames: IS_WINDOWS ? ['node.exe', 'node'] : ['node']
  }),
  defineTool({
    name: 'npm',
    command: 'npm',
    args: ['--version'],
    windowsCommand: 'npm.cmd',
    resolveNames: IS_WINDOWS ? ['npm.cmd', 'npm.bat', 'npm'] : ['npm'],
    shellOnWindows: true
  }),
  defineTool({
    name: 'git',
    command: 'git',
    args: ['--version'],
    resolveNames: IS_WINDOWS ? ['git.exe', 'git'] : ['git']
  }),
  defineTool({
    name: 'docker',
    command: 'docker',
    args: ['--version'],
    resolveNames: IS_WINDOWS ? ['docker.exe', 'docker'] : ['docker']
  })
]);

function listTools() {
  return TOOLS.slice();
}

function getTool(name) {
  return TOOLS.find((tool) => tool.name === name) || null;
}

// 返回可直接交给子进程层的命令与参数；不在这里执行，也不展开环境变量值。
function resolveCommand(tool) {
  if (!tool || typeof tool !== 'object') {
    throw new TypeError('resolveCommand: tool is required');
  }
  return {
    command: IS_WINDOWS ? tool.windowsCommand : tool.command,
    args: tool.args.slice(),
    shell: IS_WINDOWS && tool.shellOnWindows === true
  };
}

module.exports = { TOOLS, listTools, getTool, resolveCommand };
