'use strict';

/**
 * 来源注册表（M3 插件化唯一扩展点）。
 *
 * 契约（Plan 4 验收口径 1/2）:
 * - registerSource(type, adapter): 注册来源；adapter.read(input, options) -> EnvSource
 * - getSource(type) / listSources(): 查询与列举
 * - readSource(type, input, options): 调用适配器；未知类型抛错并列出可用类型
 * - 内置 env/ci/cloud 迁入注册表，但原模块导出签名不变（既有测试零改动）
 *
 * @decision DEC-M3-1 仅内置可插拔（用户 2026-12-02 裁决）：
 *   新增来源只在本注册表加一处，不改 compare/cli 分支；不加载外部代码，零新增安全面。
 * @decision DEC-M3-2 禁止重复注册静默覆盖：同类型二次注册直接抛错，避免行为被悄悄改写。
 */

const adapters = new Map();

function registerSource(type, adapter) {
  const name = String(type || '').trim();
  if (!name) throw new Error('来源类型不能为空');
  if (adapters.has(name)) throw new Error(`来源类型 ${name} 已注册，禁止重复注册`);
  if (!adapter || typeof adapter.read !== 'function') {
    throw new Error(`来源 ${name} 缺少 read(input, options) 方法`);
  }
  adapters.set(name, { type: name, read: adapter.read });
}

function getSource(type) {
  return adapters.get(String(type || ''));
}

function listSources() {
  return [...adapters.keys()];
}

function readSource(type, input, options = {}) {
  const adapter = getSource(type);
  if (!adapter) {
    throw new Error(`未知来源类型: ${type}；可用类型: ${listSources().join(', ')}`);
  }
  return adapter.read(input, options);
}

// 内置来源：包装原模块函数，保持导出签名不变
const { readEnvFile } = require('./env-file');
const { readCiFile } = require('./ci');
const { readCloudEnv } = require('./cloud');
const { readJsonFile } = require('./json');

registerSource('env', { type: 'env', read: (input, options) => readEnvFile(input, options) });
registerSource('ci', { type: 'ci', read: (input, options) => readCiFile(input, options) });
registerSource('cloud', { type: 'cloud', read: (input, options) => readCloudEnv(input, options) });
registerSource('json', { type: 'json', read: (input, options) => readJsonFile(input, options) });

module.exports = { registerSource, getSource, listSources, readSource };
