'use strict';

function notImplemented(name) {
  throw new Error(`[NOT_IMPLEMENTED] ${name}`);
}

function normalizePath(input, options = {}) {
  return notImplemented('normalizePath');
}

function normalizeVersion(raw) {
  return notImplemented('normalizeVersion');
}

module.exports = { normalizePath, normalizeVersion };
