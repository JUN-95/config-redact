'use strict';

function notImplemented(name) {
  throw new Error(`[NOT_IMPLEMENTED] ${name}`);
}

function unifiedDiff() { notImplemented('diff.unifiedDiff'); }

module.exports = { unifiedDiff };
